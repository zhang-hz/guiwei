/**
 * 标签域的收纳盒只读投影（spaces 模块实现 `LabelContainerReadPort`）。
 *
 * 职责：为标签中心实体列表与扫码找物结果提供收纳盒只读投影：名称/颜色/位置短路径
 * （房间 · 柜体 · 可读格位）/盒内件数，以及发码/转移前的实体行锁（`FOR KEY SHARE`）。
 *
 * 权威文档：`docs/architecture/implementation/data-and-api.md` §4.9（标签域）、§7.19（标签与码）。
 *
 * 边界：只读；不写 containers；不判断码/标签状态；软删收纳盒仍返回（`deletedAt` 非空）。
 * 盒内件数只计未软删物品（与容器 DTO 的 itemCount 口径一致）。
 *
 * 关键不变量：
 * - 所有查询按 `family_id` 过滤；
 * - 列表按 `created_at DESC, id DESC` 排序；
 * - 嵌套容器（depth=1）的格位键取父容器所在格位；
 * - 位置路径不输出 raw cellKey：格位文案由共享 `formatCellLabel` 按真实 `cabinet.structure`
 *   生成，全部 JOIN 一次完成，不产生 N+1。
 * - 标签位置另需父盒名称（一层嵌套）：仅父容器名进入祖先链，子盒自身名称由名称槽显示。
 */
import { formatCellLabel, type CellKind } from '@guiwei/shared';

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
  readonly parent_container_name: string | null;
  readonly cell_key: string | null;
  readonly structure: unknown;
  readonly cell_section_index: number | null;
  readonly cell_row_index: number | null;
  readonly cell_slot_index: number | null;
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
         parent.name AS parent_container_name,
         COALESCE(cell.cell_key, parent_cell.cell_key) AS cell_key,
         COALESCE(cell.section_index, parent_cell.section_index) AS cell_section_index,
         COALESCE(cell.row_index, parent_cell.row_index) AS cell_row_index,
         COALESCE(cell.slot_index, parent_cell.slot_index) AS cell_slot_index,
         b.structure,
         (SELECT count(*)::int FROM items i
           WHERE i.container_id = c.id AND i.deleted_at IS NULL) AS item_count
    FROM containers c
    LEFT JOIN cabinets b ON b.id = c.cabinet_id
    LEFT JOIN rooms r ON r.id = b.room_id
    LEFT JOIN cells cell ON cell.id = c.cell_id
    LEFT JOIN containers parent ON parent.id = c.parent_container_id
    LEFT JOIN cells parent_cell ON parent_cell.id = parent.cell_id`;

/** 判断值是否为格位类型枚举。 */
function isCellKind(value: unknown): value is CellKind {
  return value === 'shelf' || value === 'drawer' || value === 'hanging';
}

/**
 * 由格位序号与真实柜体结构生成可读格位标签。
 *
 * @param row 格位序号元数据与柜体结构 JSON。
 * @returns 共享 `formatCellLabel` 文案；缺格位、结构缺失或规模/类型非法时返回 null（不猜测规模）。
 */
function readableCellLabel(row: ContainerLabelRow): string | null {
  if (row.cell_section_index === null || row.cell_row_index === null || row.cell_slot_index === null) {
    return null;
  }
  const rawSections =
    typeof row.structure === 'object' && row.structure !== null
      ? (row.structure as { sections?: unknown }).sections
      : undefined;
  if (!Array.isArray(rawSections) || rawSections.length === 0) return null;
  const section = rawSections[row.cell_section_index] as { rows?: unknown } | undefined;
  const rows = section?.rows;
  if (!Array.isArray(rows)) return null;
  const rowConfig = rows[row.cell_row_index] as { slots?: unknown; kind?: unknown } | undefined;
  const slotCount = rowConfig?.slots;
  const kind = rowConfig?.kind;
  if (typeof slotCount !== 'number' || !Number.isInteger(slotCount) || slotCount < 1 || !isCellKind(kind)) return null;
  return formatCellLabel({
    kind,
    sectionIndex: row.cell_section_index,
    rowIndex: row.cell_row_index,
    slotIndex: row.cell_slot_index,
    sectionCount: rawSections.length,
    slotCount,
  });
}

/** 行 → 标签实体投影。 */
function toEntityRow(row: ContainerLabelRow): LabelEntityRow {
  const containerChain =
    row.parent_container_name !== null && row.parent_container_name.length > 0
      ? [row.parent_container_name]
      : [];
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
    cellLabel: readableCellLabel(row),
    containerId: null,
    containerName: null,
    containerChain,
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
