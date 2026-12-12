/**
 * 标签域的物品只读投影（items 模块实现 `LabelItemReadPort`）。
 *
 * 职责：为标签中心实体列表与扫码找物结果提供物品的只读投影：名称/位置短路径（房间 · 柜体 ·
 * 格位/收纳盒）/分类路径/主图/状态/件数，以及发码/转移前的实体行锁（`FOR KEY SHARE`）。
 *
 * 权威文档：`docs/progress/code-feature-design-final-v2.1.md` §5.7（锁序）、
 * §5.10（labels 对 items 只读且经导出的只读端口）、§7.3（LabelEntityView/CodeResolveItem）。
 *
 * 边界：只读；不写 items；不判断码/标签状态；软删物品仍返回（`deletedAt` 非空），由 labels 层
 * 决定 `target_deleted` 语义。位置短路径在此一次 JOIN 完成，避免 labels 侧 N+1。
 *
 * 关键不变量：
 * - 所有查询按 `family_id` 过滤，跨家庭返回 null/空；
 * - 列表按 `created_at DESC, id DESC` 排序（与实体列表分页口径一致）；
 * - `lock` 只加行锁（`FOR KEY SHARE`），不更新任何列。
 */
import type { SqlExecutor } from '../../db/query.js';
import type { LabelEntityListFilter, LabelItemReadPort, LabelEntityRow } from '../labels/entity-port.js';

/** 物品标签投影数据库行。 */
interface ItemLabelRow {
  readonly id: string;
  readonly name: string;
  readonly created_at: Date;
  readonly created_at_text: string;
  readonly deleted_at: Date | null;
  readonly cabinet_id: string | null;
  readonly cabinet_name: string | null;
  readonly room_id: string | null;
  readonly room_name: string | null;
  readonly cell_key: string | null;
  readonly container_id: string | null;
  readonly container_name: string | null;
  readonly category_path: string | null;
  readonly photo_file_id: string | null;
  readonly status: string;
  readonly quantity: string;
  readonly unit: string;
}

/** 投影 SELECT（位置/分类/主图一次 JOIN；标签域只读）。 */
const ITEM_SELECT = `SELECT i.id,
         i.name,
         i.created_at,
         to_char(i.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US') || 'Z' AS created_at_text,
         i.deleted_at,
         i.cabinet_id,
         b.name AS cabinet_name,
         b.room_id,
         r.name AS room_name,
         c.cell_key,
         i.container_id,
         ctn.name AS container_name,
         CASE WHEN cat.id IS NULL THEN NULL
              WHEN parent.id IS NULL THEN cat.name
              ELSE parent.name || ' / ' || cat.name END AS category_path,
         (SELECT p.file_id FROM item_photos p WHERE p.item_id = i.id ORDER BY p.sort_order, p.id LIMIT 1) AS photo_file_id,
         i.status,
         i.quantity::text AS quantity,
         i.unit
    FROM items i
    LEFT JOIN cabinets b ON b.id = i.cabinet_id
    LEFT JOIN rooms r ON r.id = b.room_id
    LEFT JOIN cells c ON c.id = i.cell_id
    LEFT JOIN containers ctn ON ctn.id = i.container_id
    LEFT JOIN categories cat ON cat.id = i.category_id
    LEFT JOIN categories parent ON parent.id = cat.parent_id`;

/** 行 → 标签实体投影。 */
function toEntityRow(row: ItemLabelRow): LabelEntityRow {
  return {
    entityType: 'item',
    entityId: row.id,
    name: row.name,
    createdAt: row.created_at,
    createdAtText: row.created_at_text,
    deletedAt: row.deleted_at,
    roomId: row.room_id,
    roomName: row.room_name,
    cabinetId: row.cabinet_id,
    cabinetName: row.cabinet_name,
    cellKey: row.cell_key,
    containerId: row.container_id,
    containerName: row.container_name,
    itemCount: null,
    categoryPath: row.category_path,
    photoFileId: row.photo_file_id,
    status: row.status,
    quantity: Number(row.quantity),
    unit: row.unit,
  };
}

/**
 * 创建物品只读端口。
 *
 * @param options 数据库执行器（池）。
 * @returns `LabelItemReadPort` 实现。
 */
export function createLabelItemReader(options: { readonly db: SqlExecutor }): LabelItemReadPort {
  const db = options.db;
  return {
    async list(familyId, filter: LabelEntityListFilter) {
      const values: unknown[] = [familyId];
      const clauses = ['i.family_id = $1'];
      if (filter.roomId !== undefined) {
        values.push(filter.roomId);
        clauses.push(`b.room_id = $${values.length}`);
      }
      if (filter.cabinetId !== undefined) {
        values.push(filter.cabinetId);
        clauses.push(`i.cabinet_id = $${values.length}`);
      }
      if (filter.q !== undefined && filter.q.length > 0) {
        values.push(`%${filter.q}%`);
        clauses.push(`i.name ILIKE $${values.length}`);
      }
      if (filter.after !== undefined) {
        values.push(filter.after.createdAtText, filter.after.id);
        clauses.push(`(i.created_at, i.id) < ($${values.length - 1}::timestamptz, $${values.length}::uuid)`);
      }
      let limitClause = '';
      if (filter.limit !== undefined) {
        values.push(filter.limit);
        limitClause = ` LIMIT $${values.length}`;
      }
      const result = await db.query<ItemLabelRow>(
        `${ITEM_SELECT}
          WHERE ${clauses.join(' AND ')}
          ORDER BY i.created_at DESC, i.id DESC${limitClause}`,
        values,
      );
      return result.rows.map(toEntityRow);
    },

    async get(familyId, itemId) {
      const result = await db.query<ItemLabelRow>(`${ITEM_SELECT} WHERE i.family_id = $1 AND i.id = $2`, [
        familyId,
        itemId,
      ]);
      const row = result.rows[0];
      return row === undefined ? null : toEntityRow(row);
    },

    async lock(tx, familyId, itemId) {
      const result = await tx.query<ItemLabelRow>(
        `${ITEM_SELECT} WHERE i.family_id = $1 AND i.id = $2 FOR KEY SHARE OF i`,
        [familyId, itemId],
      );
      const row = result.rows[0];
      return row === undefined ? null : toEntityRow(row);
    },
  };
}
