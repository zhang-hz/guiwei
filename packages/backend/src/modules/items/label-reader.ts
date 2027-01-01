/**
 * 标签域的物品只读投影（items 模块实现 `LabelItemReadPort`）。
 *
 * 职责：为标签中心实体列表与扫码找物结果提供物品的只读投影：名称/位置短路径（房间 · 柜体 ·
 * 可读格位或收纳盒名）/分类路径/主图/状态/件数，以及发码/转移前的实体行锁（`FOR KEY SHARE`）。
 *
 * 权威文档：`docs/architecture/implementation/data-and-api.md` §4.9（标签域）、§7.19（标签与码）。
 *
 * 边界：只读；不写 items；不判断码/标签状态；软删物品仍返回（`deletedAt` 非空），由 labels 层
 * 决定 `target_deleted` 语义。位置短路径在此一次 JOIN 完成，避免 labels 侧 N+1。
 *
 * 关键不变量：
 * - 所有查询按 `family_id` 过滤，跨家庭返回 null/空；
 * - 列表按 `created_at DESC, id DESC` 排序（与实体列表分页口径一致）；
 * - `lock` 只加行锁（`FOR KEY SHARE`），不更新任何列。
 * - 位置路径不输出 raw cellKey：格位文案由共享 `formatCellLabel` 按真实 `cabinet.structure` 生成，
 *   物品在盒内时同时读取盒所在格位作为有效放置锚点；全部 JOIN 一次完成，不产生 N+1。
 * - 标签位置另需盒子祖先链：直接容器 + 父盒（一层嵌套），由外层到内层收集；实体自身名称不入链。
 */
import { formatCellLabel, type CellKind } from '@guiwei/shared';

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
  readonly structure: unknown;
  readonly cell_section_index: number | null;
  readonly cell_row_index: number | null;
  readonly cell_slot_index: number | null;
  readonly container_id: string | null;
  readonly container_name: string | null;
  readonly parent_container_name: string | null;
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
         COALESCE(ctn.cabinet_id, i.cabinet_id) AS cabinet_id,
         b.name AS cabinet_name,
         b.room_id,
         r.name AS room_name,
         c.cell_key,
         COALESCE(c.section_index, ctn_cell.section_index, ctn_parent_cell.section_index) AS cell_section_index,
         COALESCE(c.row_index, ctn_cell.row_index, ctn_parent_cell.row_index) AS cell_row_index,
         COALESCE(c.slot_index, ctn_cell.slot_index, ctn_parent_cell.slot_index) AS cell_slot_index,
         b.structure,
         i.container_id,
         ctn.name AS container_name,
         ctn_parent.name AS parent_container_name,
         CASE WHEN cat.id IS NULL THEN NULL
              WHEN parent.id IS NULL THEN cat.name
              ELSE parent.name || ' / ' || cat.name END AS category_path,
         (SELECT p.file_id FROM item_photos p WHERE p.item_id = i.id ORDER BY p.sort_order, p.id LIMIT 1) AS photo_file_id,
         i.status,
         i.quantity::text AS quantity,
         i.unit
    FROM items i
    LEFT JOIN containers ctn ON ctn.id = i.container_id
    LEFT JOIN containers ctn_parent ON ctn_parent.id = ctn.parent_container_id
    LEFT JOIN cells ctn_cell ON ctn_cell.id = ctn.cell_id
    LEFT JOIN cells ctn_parent_cell ON ctn_parent_cell.id = ctn_parent.cell_id
    LEFT JOIN cabinets b ON b.id = COALESCE(ctn.cabinet_id, i.cabinet_id)
    LEFT JOIN rooms r ON r.id = b.room_id
    LEFT JOIN cells c ON c.id = i.cell_id
    LEFT JOIN categories cat ON cat.id = i.category_id
    LEFT JOIN categories parent ON parent.id = cat.parent_id`;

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
function readableCellLabel(row: ItemLabelRow): string | null {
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
function toEntityRow(row: ItemLabelRow): LabelEntityRow {
  const containerChain: string[] = [];
  if (row.container_name !== null && row.container_name.length > 0) {
    if (row.parent_container_name !== null && row.parent_container_name.length > 0) {
      containerChain.push(row.parent_container_name);
    }
    containerChain.push(row.container_name);
  }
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
    cellLabel: readableCellLabel(row),
    containerId: row.container_id,
    containerName: row.container_name,
    containerChain,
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
        clauses.push(`COALESCE(ctn.cabinet_id, i.cabinet_id) = $${values.length}`);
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
