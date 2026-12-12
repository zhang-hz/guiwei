/**
 * 检索索引仓储：只写/查 search 模块自有 `item_search_index`（ADR-161 方案 B）。
 *
 * 职责：索引投影 upsert/删除（itemVersion 幂等守卫）、关键词候选查询（名称/检索文本 ILIKE +
 * trgm 相似度 + tsv）、建议词、游标编码；命中项补水由 items 投影读取器完成，本文件不 JOIN items 表。
 *
 * 权威文档：`data-and-api.md` §7.9；`search-and-ai.md`；ADR-161。
 */
import type { SqlExecutor } from '../../db/query.js';

/** 索引投影（来自 items `ItemSearchProjection`，字段与 §7.9 命中一致）。 */
export interface SearchIndexProjection {
  readonly itemId: string;
  readonly name: string;
  readonly categoryPath: string | null;
  readonly tags: readonly string[];
  readonly noteText: string;
  readonly locationPath: string;
  readonly itemVersion: number;
  readonly deletedAt: string | null;
}

/** 索引查询行（仅索引列；命中后另行补水）。 */
export interface IndexedSearchRow {
  readonly item_id: string;
  readonly name: string;
  readonly category_path: string | null;
  readonly tags: string[];
  readonly location_path: string;
  readonly item_version: number;
  readonly updated_at: Date;
  readonly score: number;
}

/** 组合检索文本（名称+分类+标签+备注+位置；小写便于 ILIKE）。 */
function buildSearchText(projection: SearchIndexProjection): string {
  return [projection.name, projection.categoryPath ?? '', projection.tags.join(' '), projection.noteText, projection.locationPath]
    .join(' ')
    .toLowerCase();
}

/**
 * 写入/更新索引项（幂等：同 itemVersion 覆盖；旧版本事件不回退新索引）。
 *
 * @returns 是否写入（版本更旧时返回 false）。
 */
export async function upsertIndexItem(
  executor: SqlExecutor,
  familyId: string,
  projection: SearchIndexProjection,
): Promise<void> {
  await executor.query(
    `INSERT INTO item_search_index
       (item_id, family_id, name, aliases, pinyin_full, pinyin_initials, category_path, tags,
        location_path, note_text, search_text, tsv, item_version, updated_at, deleted_at)
     VALUES ($1, $2, $3, '{}', '', '', $4, $5::text[], $6, $7, $8,
             to_tsvector('simple', $8), $9, now(), NULL)
     ON CONFLICT (item_id) DO UPDATE SET
       family_id = EXCLUDED.family_id,
       name = EXCLUDED.name,
       category_path = EXCLUDED.category_path,
       tags = EXCLUDED.tags,
       location_path = EXCLUDED.location_path,
       note_text = EXCLUDED.note_text,
       search_text = EXCLUDED.search_text,
       tsv = EXCLUDED.tsv,
       item_version = EXCLUDED.item_version,
       updated_at = now(),
       deleted_at = NULL
     WHERE item_search_index.item_version <= EXCLUDED.item_version`,
    [
      projection.itemId,
      familyId,
      projection.name,
      projection.categoryPath,
      projection.tags,
      projection.locationPath,
      projection.noteText,
      buildSearchText(projection),
      projection.itemVersion,
    ],
  );
}

/**
 * 移除索引项（软删/彻底删除；幂等）。
 *
 * @param executor 事务执行器。
 * @param familyId 家庭作用域。
 * @param itemId 物品 id。
 * @param itemVersion 触发删除的版本（幂等守卫）。
 */
export async function removeIndexItem(
  executor: SqlExecutor,
  familyId: string,
  itemId: string,
  itemVersion: number,
): Promise<void> {
  await executor.query(
    `UPDATE item_search_index SET deleted_at = now(), item_version = $3
      WHERE item_id = $1 AND family_id = $2 AND item_version <= $3 AND deleted_at IS NULL`,
    [itemId, familyId, itemVersion],
  );
}

/** 标记索引全部重算时间（重建骨架使用；保留行但更新 index_version）。 */
export async function touchIndexVersion(executor: SqlExecutor, familyId: string, indexVersion: number): Promise<number> {
  const result = await executor.query(
    'UPDATE item_search_index SET index_version = $2 WHERE family_id = $1',
    [familyId, indexVersion],
  );
  return result.rowCount ?? 0;
}

/** 游标编码（不透明，键为偏移；limit ≤50 时偏移足够）。 */
export function encodeSearchCursor(offset: number): string {
  return Buffer.from(JSON.stringify({ o: offset }), 'utf8').toString('base64url');
}

/** 游标解码；非法返回 0。 */
export function decodeSearchCursor(cursor: string | undefined): number {
  if (cursor === undefined) return 0;
  try {
    const parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as { o?: unknown };
    return typeof parsed.o === 'number' && Number.isInteger(parsed.o) && parsed.o >= 0 ? parsed.o : 0;
  } catch {
    return 0;
  }
}

/**
 * 查询候选索引行（按相关度降序；含过滤后的分页前窗口）。
 *
 * @param executor 事务执行器。
 * @param familyId 家庭作用域。
 * @param q 关键词。
 * @param window 候选窗口大小（含游标偏移）。
 * @returns 索引行（截断到 window）。
 */
export async function selectIndexedRows(
  executor: SqlExecutor,
  familyId: string,
  q: string,
  window: number,
): Promise<readonly IndexedSearchRow[]> {
  const like = `%${q.toLowerCase()}%`;
  const result = await executor.query<IndexedSearchRow>(
    `SELECT item_id, name, category_path, tags, location_path, item_version, updated_at,
            (CASE
               WHEN lower(name) = lower($2) THEN 1.0
               WHEN lower(name) LIKE lower($2) || '%' THEN 0.9
               WHEN lower(name) LIKE $3 THEN 0.8
               WHEN lower(search_text) LIKE $3 THEN 0.6
               WHEN tsv @@ plainto_tsquery('simple', $2) THEN 0.5
               ELSE GREATEST(similarity(search_text, lower($2)), 0.1)
             END)::float8 AS score
       FROM item_search_index
      WHERE family_id = $1 AND deleted_at IS NULL
        AND (lower(name) LIKE $3 OR lower(search_text) LIKE $3 OR tsv @@ plainto_tsquery('simple', $2)
             OR similarity(search_text, lower($2)) > 0.2)
      ORDER BY score DESC, item_id ASC
      LIMIT $4`,
    [familyId, q, like, window],
  );
  return result.rows;
}

/** 建议条目（与共享 `SuggestResponse.suggestions` 同形）。 */
export interface SearchSuggestion {
  readonly text: string;
  readonly type: 'history' | 'alias' | 'item' | 'category';
}

/**
 * 建议词：物品名称（type=item）与分类路径（type=category）匹配，去重后按相关度/名称排序。
 *
 * @param executor 事务执行器。
 * @param familyId 家庭作用域。
 * @param q 输入前缀（空串返回空数组；最近搜索表尚未建）。
 * @param limit 条数（1–10）。
 * @returns 建议对象数组（共享 `SuggestResponse` 形状）。
 */
export async function selectSuggestions(
  executor: SqlExecutor,
  familyId: string,
  q: string,
  limit = 5,
): Promise<readonly SearchSuggestion[]> {
  if (q.trim().length === 0) {
    return [];
  }
  const result = await executor.query<{ text: string; type: 'item' | 'category' }>(
    `SELECT text, type FROM (
       SELECT DISTINCT name AS text, 'item'::text AS type, 1 AS rank
         FROM item_search_index
        WHERE family_id = $1 AND deleted_at IS NULL
          AND (lower(name) LIKE lower($2) || '%' OR lower(search_text) LIKE '%' || lower($2) || '%')
       UNION ALL
       SELECT DISTINCT category_path AS text, 'category'::text AS type, 2 AS rank
         FROM item_search_index
        WHERE family_id = $1 AND deleted_at IS NULL AND category_path IS NOT NULL
          AND lower(category_path) LIKE '%' || lower($2) || '%'
     ) s
     WHERE text IS NOT NULL AND text <> ''
     ORDER BY rank ASC, text ASC
     LIMIT $3`,
    [familyId, q, limit],
  );
  return result.rows.map((row) => ({ text: row.text, type: row.type }));
}

/**
 * 列出索引中已有条目的家庭与物品 id（定时对账/重建骨架；只读 `item_search_index`）。
 *
 * @remarks 从未进入索引的物品无法由此发现；完整枚举依赖 items 投影枚举端口（后续任务）。
 *
 * @param executor 事务/连接执行器。
 * @returns 按家庭分组的索引条目 id。
 */
export async function listIndexedItemIdsByFamily(
  executor: SqlExecutor,
): Promise<ReadonlyArray<{ readonly familyId: string; readonly itemIds: readonly string[] }>> {
  const result = await executor.query<{ family_id: string; item_ids: string[] }>(
    `SELECT family_id, array_agg(item_id ORDER BY item_id) AS item_ids
       FROM item_search_index
      GROUP BY family_id
      ORDER BY family_id`,
  );
  return result.rows.map((row) => ({ familyId: row.family_id, itemIds: row.item_ids }));
}