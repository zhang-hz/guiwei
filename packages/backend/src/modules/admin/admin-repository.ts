/**
 * 管理台仓储：统计读模型聚合、审计查询与物品总数（只读为主）。
 *
 * 职责：家庭计数、分类/房间聚合、模型目录指标、存储用量、审计日志与物品表格 total；
 * 均为跨域只读聚合（管理台统计/审计/表格展示口径），不改其他模块业务状态。
 *
 * 权威文档：`docs/architecture/implementation/data-and-api.md` §7.16、§4.7；
 * ADR-143（管理台鉴权）、ADR-151（审计/CSV 为 P1 边界）、ADR-162（跨模块只读聚合例外）。
 *
 * 边界（BIM-4 例外，ADR-162）：对 items/rooms/cabinets/containers/categories/files/families/
 * models/model_revisions 的 SELECT 是管理台**只读聚合读模型**——不写他模块业务状态、不参与其写事务、
 * 不复制其业务不变量；审计仅追加写 `audit_logs`。新增跨模块读取需评审；能经既有 service/端口时
 * 不得直接 SQL，且该例外不延伸到业务写路径。
 *
 * 模型域口径：模型库唯一聚合是 `models`，revision 为 `model_revisions`；目录是当前态查询
 * （`current_revision_digest` 非空即已发布），没有目录条目/发布台账/快照表可读。
 *
 * 维护归属：管理与运维。
 */
import { randomUUID } from 'node:crypto';

import type { SqlExecutor } from '../../db/query.js';
import type {
  AdminCounts,
  AdminCursor,
  AuditRow,
  CatalogMetrics,
  CategoryCountRow,
  ModelLibraryMetrics,
  RoomCountRow,
  StorageMetrics,
} from './types.js';

/** 审计列表行：`AuditRow` 附加数据库原始微秒时间；只用于生成稳定 keyset 游标。 */
interface AuditListRow extends AuditRow {
  readonly cursor_at: string;
}

/** 家庭计数原始行。 */
interface RawCountsRow {
  rooms: number;
  cabinets: number;
  items: number;
  inbox_items: number;
  inbox_containers: number;
}

/**
 * 读取家庭计数（与首页同口径）。
 *
 * @param executor 事务/池执行器。
 * @param familyId 家庭 id。
 * @returns 计数聚合。
 */
export async function selectAdminCounts(executor: SqlExecutor, familyId: string): Promise<AdminCounts> {
  const result = await executor.query<RawCountsRow>(
    `SELECT
       (SELECT count(*)::int FROM rooms WHERE family_id = $1 AND deleted_at IS NULL) AS rooms,
       (SELECT count(*)::int FROM cabinets WHERE family_id = $1 AND deleted_at IS NULL) AS cabinets,
       (SELECT count(*)::int FROM items WHERE family_id = $1 AND deleted_at IS NULL) AS items,
       (SELECT count(*)::int FROM items
         WHERE family_id = $1 AND deleted_at IS NULL AND cell_id IS NULL AND container_id IS NULL) AS inbox_items,
       (SELECT count(*)::int FROM containers
         WHERE family_id = $1 AND deleted_at IS NULL AND cell_id IS NULL) AS inbox_containers`,
    [familyId],
  );
  const row = result.rows[0];
  return {
    rooms: row?.rooms ?? 0,
    cabinets: row?.cabinets ?? 0,
    items: row?.items ?? 0,
    inboxItems: row?.inbox_items ?? 0,
    inboxContainers: row?.inbox_containers ?? 0,
  };
}

/**
 * 按分类聚合物品数（分类名取 categories 表；无分类归入「未分类」）。
 *
 * @param executor 事务/池执行器。
 * @param familyId 家庭 id。
 * @returns 分类计数（降序）。
 */
export async function selectCategoryCounts(
  executor: SqlExecutor,
  familyId: string,
): Promise<CategoryCountRow[]> {
  const result = await executor.query<{ category: string; count: number }>(
    `SELECT COALESCE(c.name, '未分类') AS category, count(*)::int AS count
       FROM items i
       LEFT JOIN categories c ON c.id = i.category_id
      WHERE i.family_id = $1 AND i.deleted_at IS NULL
      GROUP BY COALESCE(c.name, '未分类')
      ORDER BY count DESC, category`,
    [familyId],
  );
  return result.rows;
}

/**
 * 按房间聚合物品/柜体数（含空房间）。
 *
 * @param executor 事务/池执行器。
 * @param familyId 家庭 id。
 * @returns 房间计数（按房间排序）。
 */
export async function selectRoomCounts(
  executor: SqlExecutor,
  familyId: string,
): Promise<RoomCountRow[]> {
  const result = await executor.query<{
    room_id: string;
    room_name: string;
    item_count: number;
    cabinet_count: number;
  }>(
    `SELECT r.id AS room_id, r.name AS room_name,
            count(DISTINCT i.id)::int AS item_count,
            count(DISTINCT cb.id)::int AS cabinet_count
       FROM rooms r
       LEFT JOIN cabinets cb ON cb.room_id = r.id AND cb.deleted_at IS NULL
       LEFT JOIN items i ON i.cabinet_id = cb.id AND i.deleted_at IS NULL
      WHERE r.family_id = $1 AND r.deleted_at IS NULL
      GROUP BY r.id, r.name, r.sort_order
      ORDER BY r.sort_order, r.name`,
    [familyId],
  );
  return result.rows.map((row) => ({
    roomId: row.room_id,
    roomName: row.room_name,
    itemCount: row.item_count,
    cabinetCount: row.cabinet_count,
  }));
}

/**
 * 模型目录指标：目录是当前态查询（`current_revision_digest` 非空即已发布），没有目录条目表。
 *
 * - `entries`：执行者可见模型总数（system + 本家庭），含草稿；
 * - `byStatus`：`published`（当前指针非空）/`draft`（当前指针为空）计数；
 * - `placeholderRate`：系统模型中 `category='placeholder'` 的占比（占位模型不计入业务覆盖）。
 *
 * @param executor 事务/池执行器。
 * @param familyId 家庭 id。
 * @returns 目录条目总数、按发布状态计数与占位比例。
 */
export async function selectCatalogMetrics(
  executor: SqlExecutor,
  familyId: string,
): Promise<CatalogMetrics> {
  const result = await executor.query<{ status: string; count: number }>(
    `SELECT CASE WHEN current_revision_digest IS NULL THEN 'draft' ELSE 'published' END AS status,
            count(*)::int AS count
       FROM models
      WHERE scope = 'system' OR family_id = $1
      GROUP BY 1`,
    [familyId],
  );
  const byStatus: Record<string, number> = {};
  let entries = 0;
  for (const row of result.rows) {
    byStatus[row.status] = row.count;
    entries += row.count;
  }
  const placeholder = await executor.query<{ placeholder: number; system_total: number }>(
    `SELECT
       count(*) FILTER (WHERE category = 'placeholder')::int AS placeholder,
       count(*)::int AS system_total
       FROM models
      WHERE scope = 'system'`,
  );
  const placeholderRow = placeholder.rows[0];
  const systemTotal = placeholderRow?.system_total ?? 0;
  return {
    entries,
    byStatus,
    placeholderRate:
      systemTotal === 0 ? 0 : (placeholderRow?.placeholder ?? 0) / systemTotal,
  };
}

/**
 * 模型库指标（管理台「模型覆盖」KPI）。
 *
 * 口径：
 * - 模型按 `models.scope` 与派生状态（`published`=当前指针非空 / `draft`）分组，限系统模型 + 本家庭模型；
 * - 修订按 `model_revisions.review_status`（`pending`/`approved`/`rejected`）分组，限可见模型的修订；
 * - 系统模型数 = `scope='system'` 且当前指针非空的已发布系统模型数。
 *
 * @param executor 事务/池执行器。
 * @param familyId 家庭 id。
 * @returns 模型/修订/已发布系统模型计数。
 */
export async function selectModelLibraryMetrics(
  executor: SqlExecutor,
  familyId: string,
): Promise<ModelLibraryMetrics> {
  const models = await executor.query<{ scope: string; status: string; count: number }>(
    `SELECT scope,
            CASE WHEN current_revision_digest IS NULL THEN 'draft' ELSE 'published' END AS status,
            count(*)::int AS count
       FROM models
      WHERE scope = 'system' OR family_id = $1
      GROUP BY scope, status`,
    [familyId],
  );
  const revisions = await executor.query<{ status: string; count: number }>(
    `SELECT r.review_status AS status, count(*)::int AS count
       FROM model_revisions r
      WHERE EXISTS (
        SELECT 1 FROM models m
         WHERE m.id = r.model_id AND (m.scope = 'system' OR m.family_id = $1)
      )
      GROUP BY r.review_status`,
    [familyId],
  );
  const system = await executor.query<{ count: number }>(
    `SELECT count(*)::int AS count
       FROM models
      WHERE scope = 'system' AND current_revision_digest IS NOT NULL`,
  );
  const modelsByScopeStatus: Record<string, number> = {};
  for (const row of models.rows) {
    modelsByScopeStatus[`${row.scope}:${row.status}`] = row.count;
  }
  const revisionsByStatus: Record<string, number> = {};
  for (const row of revisions.rows) {
    revisionsByStatus[row.status] = row.count;
  }
  return {
    modelsByScopeStatus,
    revisionsByStatus,
    systemModels: system.rows[0]?.count ?? 0,
  };
}

/**
 * 读取存储用量（媒体字节/文件数/导出产物字节；只读聚合）。
 *
 * @param executor 事务/池执行器。
 * @param familyId 家庭 id。
 * @returns 存储统计。
 */
export async function selectStorageMetrics(
  executor: SqlExecutor,
  familyId: string,
): Promise<StorageMetrics> {
  const result = await executor.query<{
    media_bytes: string | number;
    file_count: number;
    export_bytes: string | number;
  }>(
    `SELECT COALESCE(sum(size_bytes), 0) AS media_bytes,
            count(*)::int AS file_count,
            COALESCE(sum(size_bytes) FILTER (WHERE kind = 'export_archive'), 0) AS export_bytes
       FROM files
      WHERE family_id = $1 AND state = 'committed' AND deleted_at IS NULL`,
    [familyId],
  );
  const row = result.rows[0];
  return {
    mediaBytes: Number(row?.media_bytes ?? 0),
    fileCount: row?.file_count ?? 0,
    exportBytes: Number(row?.export_bytes ?? 0),
  };
}

/**
 * 查询审计日志（家庭范围、游标分页、新到旧）。
 *
 * @param executor 事务/池执行器。
 * @param input 家庭、动作/操作者/实体/结果/时间窗口筛选与游标。
 * @returns 本页行与是否还有下一页。
 */
export async function listAuditRows(
  executor: SqlExecutor,
  input: {
    readonly familyId: string;
    readonly action?: string;
    readonly actionPrefix?: string;
    readonly actorId?: string;
    readonly entityType?: string;
    readonly entityId?: string;
    readonly result?: 'success' | 'failure';
    readonly createdFrom?: string;
    readonly createdTo?: string;
    readonly cursor?: AdminCursor | null;
    readonly limit: number;
  },
): Promise<{ readonly rows: AuditListRow[]; readonly hasMore: boolean }> {
  const params: unknown[] = [input.familyId];
  const conditions = ['a.family_id = $1'];
  if (input.action !== undefined) {
    params.push(input.action);
    conditions.push(`a.action = $${params.length}`);
  }
  if (input.actionPrefix !== undefined) {
    params.push(input.actionPrefix);
    conditions.push(`left(a.action, length($${params.length})) = $${params.length}`);
  }
  if (input.actorId !== undefined) {
    params.push(input.actorId);
    conditions.push(`a.actor_user_id = $${params.length}::uuid`);
  }
  if (input.entityType !== undefined) {
    params.push(input.entityType);
    conditions.push(`a.entity_type = $${params.length}`);
  }
  if (input.entityId !== undefined) {
    params.push(input.entityId);
    conditions.push(`a.entity_id = $${params.length}::uuid`);
  }
  if (input.result !== undefined) {
    params.push(input.result);
    conditions.push(`a.result = $${params.length}`);
  }
  if (input.createdFrom !== undefined) {
    params.push(input.createdFrom);
    conditions.push(`a.created_at >= $${params.length}::timestamptz`);
  }
  if (input.createdTo !== undefined) {
    params.push(input.createdTo);
    conditions.push(`a.created_at <= $${params.length}::timestamptz`);
  }
  if (input.cursor !== null && input.cursor !== undefined) {
    params.push(input.cursor.createdAt, input.cursor.id);
    conditions.push(
      `(a.created_at, a.id) < ($${params.length - 1}::timestamptz, $${params.length}::uuid)`,
    );
  }
  params.push(input.limit + 1);
  const result = await executor.query<{
    id: string;
    action: string;
    actor_name: string | null;
    entity_type: string | null;
    entity_id: string | null;
    result: 'success' | 'failure';
    failure_code: string | null;
    summary: unknown;
    request_id: string | null;
    created_at: Date;
    cursor_at: string;
  }>(
    `SELECT a.id, a.action, u.display_name AS actor_name, a.entity_type, a.entity_id,
            a.result, a.failure_code, a.summary, a.request_id, a.created_at,
            to_char(a.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS cursor_at
       FROM audit_logs a
       LEFT JOIN users u ON u.id = a.actor_user_id
      WHERE ${conditions.join(' AND ')}
      ORDER BY a.created_at DESC, a.id DESC
      LIMIT $${params.length}`,
    params,
  );
  const rows = result.rows.map((row) => ({
    id: row.id,
    action: row.action,
    actor_name: row.actor_name,
    entity_type: row.entity_type,
    entity_id: row.entity_id,
    result: row.result,
    failure_code: row.failure_code,
    summary:
      typeof row.summary === 'object' && row.summary !== null
        ? (row.summary as Record<string, unknown>)
        : {},
    request_id: row.request_id,
    created_at: row.created_at,
    cursor_at: row.cursor_at,
  }));
  const hasMore = rows.length > input.limit;
  return { rows: hasMore ? rows.slice(0, input.limit) : rows, hasMore };
}

/**
 * 写入管理台审计（与运维动作同事务）。
 *
 * @param executor 事务执行器。
 * @param input 动作、家庭、操作者与摘要。
 */
export async function insertAdminAudit(
  executor: SqlExecutor,
  input: {
    readonly familyId: string | null;
    readonly actorUserId: string | null;
    readonly action: string;
    readonly entityType: string;
    readonly entityId: string;
    readonly requestId: string | null;
    readonly summary: Readonly<Record<string, unknown>>;
  },
): Promise<void> {
  await executor.query(
    `INSERT INTO audit_logs
       (id, family_id, actor_user_id, action, entity_type, entity_id, result, summary, request_id)
     VALUES ($1, $2, $3, $4, $5, $6, 'success', $7::jsonb, $8)`,
    [
      randomUUID(),
      input.familyId,
      input.actorUserId,
      input.action,
      input.entityType,
      input.entityId,
      JSON.stringify(input.summary),
      input.requestId,
    ],
  );
}

/**
 * 统计管理台物品总数（与列表筛选同口径；用于表格 total 展示）。
 *
 * @param executor 事务/池执行器。
 * @param familyId 家庭 id。
 * @param filter 状态/待归位/回收站/分类/标签/房间/收藏/借出/关键词筛选（与列表同口径）。
 * @returns 物品总数。
 */
export async function selectAdminItemTotal(
  executor: SqlExecutor,
  familyId: string,
  filter: {
    readonly status?: string;
    readonly inbox?: boolean;
    readonly trash?: boolean;
    readonly q?: string;
    readonly categoryId?: string;
    readonly category?: string;
    readonly tagId?: string;
    readonly tag?: string;
    readonly roomId?: string;
    readonly cabinetId?: string;
    readonly favorite?: boolean;
    readonly borrowed?: boolean;
    /** 当前成员 id（`favorite` 筛选的成员级作用域）。 */
    readonly memberId?: string;
  },
): Promise<number> {
  const params: unknown[] = [familyId];
  const conditions = ['i.family_id = $1'];
  conditions.push(filter.trash === true ? 'i.deleted_at IS NOT NULL' : 'i.deleted_at IS NULL');
  const joins: string[] = [];
  if (filter.roomId !== undefined) joins.push('JOIN cabinets b ON b.id = i.cabinet_id');
  if (filter.status !== undefined) {
    params.push(filter.status);
    conditions.push(`i.status = $${params.length}`);
  }
  if (filter.inbox === true) {
    conditions.push('i.cell_id IS NULL AND i.container_id IS NULL');
  }
  if (filter.q !== undefined && filter.q.trim().length > 0) {
    params.push(`%${filter.q.trim()}%`);
    conditions.push(`(i.name ILIKE $${params.length} OR i.description ILIKE $${params.length})`);
  }
  if (filter.categoryId !== undefined) {
    params.push(filter.categoryId);
    conditions.push(`i.category_id = $${params.length}::uuid`);
  } else if (filter.category !== undefined) {
    const UUID_TEXT = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
    params.push(filter.category);
    if (UUID_TEXT.test(filter.category)) {
      conditions.push(`i.category_id = $${params.length}::uuid`);
    } else {
      joins.push('LEFT JOIN categories cat ON cat.id = i.category_id');
      joins.push('LEFT JOIN categories cat_parent ON cat_parent.id = cat.parent_id');
      const value = `$${params.length}`;
      conditions.push(
        `(cat.name = ${value} OR cat_parent.name = ${value} OR (cat_parent.name || ' / ' || cat.name) = ${value})`,
      );
    }
  }
  if (filter.tagId !== undefined) {
    params.push(filter.tagId);
    conditions.push(`EXISTS (SELECT 1 FROM item_tags it WHERE it.item_id = i.id AND it.tag_id = $${params.length}::uuid)`);
  } else if (filter.tag !== undefined) {
    params.push(filter.tag);
    conditions.push(
      `EXISTS (SELECT 1 FROM item_tags it JOIN tags t ON t.id = it.tag_id
        WHERE it.item_id = i.id AND lower(t.name) = lower($${params.length}))`,
    );
  }
  if (filter.cabinetId !== undefined) {
    params.push(filter.cabinetId);
    conditions.push(`i.cabinet_id = $${params.length}`);
  }
  if (filter.favorite === true && filter.memberId !== undefined) {
    params.push(filter.memberId);
    conditions.push(
      `EXISTS (SELECT 1 FROM item_favorites fv WHERE fv.item_id = i.id AND fv.member_id = $${params.length}::uuid)`,
    );
  }
  if (filter.borrowed === true) {
    conditions.push(
      `EXISTS (SELECT 1 FROM borrow_records br WHERE br.item_id = i.id AND br.family_id = i.family_id AND br.returned_at IS NULL)`,
    );
  }
  if (filter.roomId !== undefined) {
    params.push(filter.roomId);
    conditions.push(`b.room_id = $${params.length}`);
  }
  const result = await executor.query<{ count: number }>(
    `SELECT count(*)::int AS count FROM items i ${joins.join(' ')} WHERE ${conditions.join(' AND ')}`,
    params,
  );
  return result.rows[0]?.count ?? 0;
}
