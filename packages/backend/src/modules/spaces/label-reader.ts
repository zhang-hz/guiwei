/**
 * 标签域的收纳盒只读投影（spaces 模块实现 `LabelContainerReadPort`）。
 *
 * 职责：为标签中心实体列表与扫码找物结果提供收纳盒只读投影：名称/颜色/位置短路径
 * （房间 · 柜体 · 格位）/盒内件数，以及发码/转移前的实体行锁（`FOR KEY SHARE`）。
 *
 * 权威文档：`docs/progress/code-feature-design-final-v2.1.md` §5.7（锁序）、
 * §5.10（labels 对 containers 只读且经导出的只读端口）、§7.3（CodeResolveContainer）。
 *
 * 边界：只读；不写 containers；不判断码/标签状态；软删收纳盒仍返回（`deletedAt` 非空）。
 * 盒内件数只计未软删物品（与容器 DTO 的 itemCount 口径一致）。
 *
 * 关键不变量：
 * - 所有查询按 `family_id` 过滤；
 * - 列表按 `created_at DESC, id DESC` 排序；
 * - 嵌套容器（depth=1）的格位键取父容器所在格位。
 */
import type { SqlExecutor } from '../../db/query.js';
import type { LabelContainerReadPort, LabelEntityListFilter, LabelEntityRow } from '../labels/entity-port.js';

/** 收纳盒标签投影数据库行。 */
interface ContainerLabelRow {
  readonly id: string;
  readonly name: string;
  readonly color: string | null;
  readonly created_at: Date;
  readonly created_at_text: string;
  readonly deleted_at: Date | null;
  readonly cabinet_id: string;
  readonly cabinet_name: string | null;
  readonly room_id: string | null;
  readonly room_name: string | null;
  readonly cell_key: string | null;
  readonly item_count: number;
}

/** 投影 SELECT（位置 + 盒内件数一次完成）。 */
const CONTAINER_SELECT = `SELECT c.id,
         c.name,
         c.color,
         c.created_at,
         to_char(c.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US') || 'Z' AS created_at_text,
         c.deleted_at,
         c.cabinet_id,
         b.name AS cabinet_name,
         b.room_id,
         r.name AS room_name,
         COALESCE(cell.cell_key, parent_cell.cell_key) AS cell_key,
         (SELECT count(*)::int FROM items i
           WHERE i.container_id = c.id AND i.deleted_at IS NULL) AS item_count
    FROM containers c
    LEFT JOIN cabinets b ON b.id = c.cabinet_id
    LEFT JOIN rooms r ON r.id = b.room_id
    LEFT JOIN cells cell ON cell.id = c.cell_id
    LEFT JOIN containers parent ON parent.id = c.parent_container_id
    LEFT JOIN cells parent_cell ON parent_cell.id = parent.cell_id`;

/** 行 → 标签实体投影。 */
function toEntityRow(row: ContainerLabelRow): LabelEntityRow {
  return {
    entityType: 'container',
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
    containerId: null,
    containerName: null,
    itemCount: Number(row.item_count),
    color: row.color,
  };
}

/**
 * 创建收纳盒只读端口。
 *
 * @param options 数据库执行器（池）。
 * @returns `LabelContainerReadPort` 实现。
 */
export function createLabelContainerReader(options: { readonly db: SqlExecutor }): LabelContainerReadPort {
  const db = options.db;
  return {
    async list(familyId, filter: LabelEntityListFilter) {
      const values: unknown[] = [familyId];
      const clauses = ['c.family_id = $1'];
      if (filter.roomId !== undefined) {
        values.push(filter.roomId);
        clauses.push(`b.room_id = $${values.length}`);
      }
      if (filter.cabinetId !== undefined) {
        values.push(filter.cabinetId);
        clauses.push(`c.cabinet_id = $${values.length}`);
      }
      if (filter.q !== undefined && filter.q.length > 0) {
        values.push(`%${filter.q}%`);
        clauses.push(`c.name ILIKE $${values.length}`);
      }
      if (filter.after !== undefined) {
        values.push(filter.after.createdAtText, filter.after.id);
        clauses.push(`(c.created_at, c.id) < ($${values.length - 1}::timestamptz, $${values.length}::uuid)`);
      }
      let limitClause = '';
      if (filter.limit !== undefined) {
        values.push(filter.limit);
        limitClause = ` LIMIT $${values.length}`;
      }
      const result = await db.query<ContainerLabelRow>(
        `${CONTAINER_SELECT}
          WHERE ${clauses.join(' AND ')}
          ORDER BY c.created_at DESC, c.id DESC${limitClause}`,
        values,
      );
      return result.rows.map(toEntityRow);
    },

    async get(familyId, containerId) {
      const result = await db.query<ContainerLabelRow>(
        `${CONTAINER_SELECT} WHERE c.family_id = $1 AND c.id = $2`,
        [familyId, containerId],
      );
      const row = result.rows[0];
      return row === undefined ? null : toEntityRow(row);
    },

    async lock(tx, familyId, containerId) {
      const result = await tx.query<ContainerLabelRow>(
        `${CONTAINER_SELECT} WHERE c.family_id = $1 AND c.id = $2 FOR KEY SHARE OF c`,
        [familyId, containerId],
      );
      const row = result.rows[0];
      return row === undefined ? null : toEntityRow(row);
    },
  };
}
