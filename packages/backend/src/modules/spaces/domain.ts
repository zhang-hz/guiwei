import { createHash } from 'node:crypto';

import {
  type CabinetCell,
  type CabinetStructure,
  CabinetStructure as CabinetStructureSchema,
  DEFAULT_CELL_CAPACITY_POINTS,
  diffStructureCells,
  formatCellLabel,
  generateCells,
  parseCellKey,
} from '@guiwei/shared';

/**
 * 空间域纯函数与 DTO 构造。
 *
 * 职责：复用共享 `generateCells`/`diffStructureCells` 生成与比对格位；模板默认结构、
 * 迁移影响评估、容量展示值、中文格位标签、场景 ETag、提升子盒的叠放槽位分配与行类型到 DTO 的映射。
 *
 * 边界：本文件不做 IO、不含事务；容量只计算展示值（`displayOnly: true`），永不阻断写入。
 */

/**
 * 格位中文标签（供位置树/柜内分组/位置路径展示；禁止输出 raw cellKey）。
 *
 * @param cell 格位序号与类型。
 * @param scale 结构规模：分区总数与该行列数；缺省按单分区/单格处理（仍为可读文案）。
 * @returns 例如 `第 2 层 · 左`、`抽屉 3`、`挂衣区`；多分区时带「左区/中区/右区」前缀。
 */
export function cellLabel(
  cell: Pick<CabinetCell, 'sectionIndex' | 'rowIndex' | 'slotIndex' | 'kind'>,
  scale?: { readonly sectionCount: number; readonly slotCount: number },
): string {
  return formatCellLabel({
    kind: cell.kind,
    sectionIndex: cell.sectionIndex,
    rowIndex: cell.rowIndex,
    slotIndex: cell.slotIndex,
    sectionCount: scale?.sectionCount ?? 1,
    slotCount: scale?.slotCount ?? 1,
  });
}

/** 从柜体结构派生格位标签规模（按格位所在分区/行取列数）。 */
export function cellLabelScale(
  structure: CabinetStructure,
  cell: { readonly sectionIndex: number; readonly rowIndex: number },
): { readonly sectionCount: number; readonly slotCount: number } {
  const section = structure.sections[cell.sectionIndex];
  return {
    sectionCount: structure.sections.length,
    slotCount: section?.rows[cell.rowIndex]?.slots ?? 1,
  };
}

/** 顶层容器叠放槽位（唯一索引只看 `layer` + `column`；`units` 不参与槽位唯一性）。 */
export interface StackSlot {
  /** 层号（0 = 落在格位底面）。 */
  readonly layer: number;
  /** 同层列序。 */
  readonly column: number;
}

/**
 * 为删除顶层收纳盒后提升为顶层盒的子容器分配同层空闲叠放槽位。
 *
 * 规则：在指定层按 `column` 升序取未占用槽位；调用方应把被删盒原槽位也列入 `occupied`，
 * 使其保留给回收站恢复，避免恢复时与提升后的子盒冲突。只使用指定层，不新增层，
 * 也不改动目标格位其它顶层盒的槽位。
 *
 * @param input `occupied` 为不可用槽位（含其它活动顶层盒与被删盒原槽位）；`layer` 为被删盒所在层；`count` 为待提升子盒数。
 * @returns 按子盒顺序排列的唯一槽位；`count` 非正整数时为空数组。
 */
export function allocatePromotedContainerSlots(input: {
  readonly occupied: readonly StackSlot[];
  readonly layer: number;
  readonly count: number;
}): StackSlot[] {
  if (!Number.isInteger(input.count) || input.count <= 0) return [];
  const used = new Set(input.occupied.map((slot) => `${slot.layer}:${slot.column}`));
  const result: StackSlot[] = [];
  let column = 0;
  while (result.length < input.count) {
    const key = `${input.layer}:${column}`;
    if (!used.has(key)) {
      result.push({ layer: input.layer, column });
      used.add(key);
    }
    column += 1;
  }
  return result;
}

/** 把行数据转为共享 `CabinetStructure` 值对象（DB JSONB 读回时用）。 */
export function parseStructure(raw: unknown): CabinetStructure {
  return CabinetStructureSchema.parse(raw);
}

/** 模板默认结构（创建柜体时未显式提供 structure 使用）。 */
export function defaultStructure(template: CabinetStructure['template']): CabinetStructure {
  const row = (id: string, kind: 'shelf' | 'drawer' | 'hanging', heightRatio = 1) => ({
    id,
    heightRatio,
    kind,
    slots: kind === 'hanging' ? 1 : 1,
  });
  const sectionsByTemplate: Record<string, Array<{ id: string; widthRatio: number; rows: unknown[] }>> = {
    wardrobe: [
      { id: 's0', widthRatio: 0.5, rows: [row('shelf', 'shelf', 0.5), row('hang', 'hanging', 0.5)] },
      { id: 's1', widthRatio: 0.5, rows: [row('drawers', 'drawer', 1)] },
    ],
    drawer_unit: [{ id: 's0', widthRatio: 1, rows: [row('d0', 'drawer', 0.34), row('d1', 'drawer', 0.33), row('d2', 'drawer', 0.33)] }],
    wall_cabinet: [
      { id: 's0', widthRatio: 0.5, rows: [row('shelf', 'shelf', 1)] },
      { id: 's1', widthRatio: 0.5, rows: [row('shelf', 'shelf', 1)] },
    ],
    bookshelf: [
      { id: 's0', widthRatio: 1 / 3, rows: [row('r0', 'shelf', 0.34), row('r1', 'shelf', 0.33), row('r2', 'shelf', 0.33)] },
      { id: 's1', widthRatio: 1 / 3, rows: [row('r0', 'shelf', 0.34), row('r1', 'shelf', 0.33), row('r2', 'shelf', 0.33)] },
      { id: 's2', widthRatio: 1 / 3, rows: [row('r0', 'shelf', 0.34), row('r1', 'shelf', 0.33), row('r2', 'shelf', 0.33)] },
    ],
    shoe_rack: [
      { id: 's0', widthRatio: 0.5, rows: [row('r0', 'shelf', 0.5), row('r1', 'shelf', 0.5)] },
      { id: 's1', widthRatio: 0.5, rows: [row('r0', 'shelf', 0.5), row('r1', 'shelf', 0.5)] },
    ],
    custom: [{ id: 's0', widthRatio: 1, rows: [row('r0', 'shelf', 1)] }],
  };
  const sections = sectionsByTemplate[template] ?? sectionsByTemplate['custom']!;
  return CabinetStructureSchema.parse({
    schema: 'guiwei.cabinet/2',
    generatorVersion: 1,
    template,
    dimsCm: { w: 120, h: 180, d: 55 },
    sections,
    doors: { type: 'hinged', count: 2, handle: 'edge' },
    material: { carcass: 'cream', front: 'cream', handle: 'metal' },
    options: {},
  });
}

/** 生成新结构对应的格位（含结构修订号）。 */
export function generateStructureCells(
  cabinetId: string,
  structure: CabinetStructure,
  revision: number,
): CabinetCell[] {
  return generateCells(cabinetId, structure, revision);
}

/** 迁移影响评估（validate/apply 共用）。 */
export interface MigrationImpact {
  readonly kept: number;
  readonly added: number;
  readonly removed: number;
  readonly removedKeys: readonly string[];
  readonly addedKeys: readonly string[];
}

/** 比对旧格位与新结构生成的格位。 */
export function evaluateMigration(
  oldCells: ReadonlyArray<{ key: string }>,
  newCells: ReadonlyArray<{ key: string }>,
): MigrationImpact {
  const diff = diffStructureCells(oldCells, newCells);
  return {
    kept: diff.kept.length,
    added: diff.added.length,
    removed: diff.removed.length,
    removedKeys: diff.removed,
    addedKeys: diff.added,
  };
}

/** 区块容量警告（结构变化只提示、不阻断）。 */
export function capacityWarnings(
  oldCells: ReadonlyArray<{ key: string; capacityPoints: number; kind: string }>,
  newCells: ReadonlyArray<{ key: string; capacityPoints: number; kind: string }>,
): Array<{ code: 'CAPACITY_CHANGE' | 'STACK_STABILITY' | 'READABILITY'; cellKey: string | null; message: string }> {
  const warnings: Array<{ code: 'CAPACITY_CHANGE' | 'STACK_STABILITY' | 'READABILITY'; cellKey: string | null; message: string }> = [];
  const oldMap = new Map(oldCells.map((cell) => [cell.key, cell]));
  for (const cell of newCells) {
    const previous = oldMap.get(cell.key);
    if (previous !== undefined && previous.capacityPoints !== cell.capacityPoints) {
      warnings.push({
        code: 'CAPACITY_CHANGE',
        cellKey: cell.key,
        message: `格位容量由 ${previous.capacityPoints} 变为 ${cell.capacityPoints} 件位（仅展示，不阻断）`,
      });
    }
    if (cell.kind === 'drawer' && cell.capacityPoints < DEFAULT_CELL_CAPACITY_POINTS.drawer) {
      warnings.push({ code: 'READABILITY', cellKey: cell.key, message: '抽屉容量较小，可能不便查看内容' });
    }
  }
  return warnings;
}

/** 与共享 `generateCells` 对照的物化格位投影（来自 `cells` 活动行）。 */
export interface MaterializedCellProjection {
  /** 格位 key。 */
  readonly key: string;
  /** 分区序号（结构数组下标，从 0 开始）。 */
  readonly sectionIndex: number;
  /** 分区内行序号（从 0 开始）。 */
  readonly rowIndex: number;
  /** 行内格位序号（从 0 开始）。 */
  readonly slotIndex: number;
  /** 格位类型。 */
  readonly kind: string;
  /** 归一化 x（0–1，数据库 `numeric(6,4)` 值）。 */
  readonly x: number;
  /** 归一化 y（0–1，数据库 `numeric(6,4)` 值）。 */
  readonly y: number;
  /** 归一化宽（0–1，数据库 `numeric(6,4)` 值）。 */
  readonly w: number;
  /** 归一化高（0–1，数据库 `numeric(6,4)` 值）。 */
  readonly h: number;
  /** 展示件位容量（数据库 `numeric(5,1)` 值）。 */
  readonly capacityPoints: number;
  /** 结构修订号。 */
  readonly structureRevision: number;
}

/** 物化格位与生成器输出的一处不一致（用于 INV-CELL-2 的错误诊断）。 */
export interface CellMaterializationMismatch {
  /** 相关格位 key；集合差也以 key 标识。 */
  readonly key: string;
  /** 不一致的字段名；集合差为 `missing` 或 `unexpected`。 */
  readonly field: string;
  /** 生成器期望值或集合差文案。 */
  readonly expected: string;
  /** 数据库实际值或集合差文案。 */
  readonly actual: string;
}

/** 格位坐标列 `numeric(6,4)` 的舍入比较容差：半个最小单位加浮点余量。 */
const CELL_COORDINATE_TOLERANCE = 0.5 / 10 ** 4 + 1e-9;

/** 格位容量列 `numeric(5,1)` 的舍入比较容差：半个最小单位加浮点余量。 */
const CELL_CAPACITY_TOLERANCE = 0.5 / 10 ** 1 + 1e-9;

/** 判断数据库数值是否落在期望值按列精度舍入后的误差范围内（NaN 一律判为不一致）。 */
function withinColumnTolerance(actual: number, expected: number, tolerance: number): boolean {
  return Math.abs(actual - expected) <= tolerance;
}

/**
 * 比较物化格位与共享 `generateCells` 输出，定位 INV-CELL-2 的差异。
 *
 * @param expected 共享生成器按当前结构与修订号生成的格位集合。
 * @param actual 当前活动格位的物化投影（`cells.deleted_at IS NULL`）。
 * @returns 逐项差异；空数组表示 key 集合、序号、类型、坐标、容量与结构修订号全部一致。
 * @remarks 坐标按 `numeric(6,4)`、容量按 `numeric(5,1)` 的列精度比较，避免直接使用浮点等值；
 * 集合缺失/多余格位分别记为 `missing`/`unexpected`，不按顺序猜测配对。
 */
export function diffMaterializedCells(
  expected: ReadonlyArray<CabinetCell>,
  actual: ReadonlyArray<MaterializedCellProjection>,
): CellMaterializationMismatch[] {
  const actualByKey = new Map(actual.map((cell) => [cell.key, cell]));
  const expectedKeys = new Set(expected.map((cell) => cell.key));
  const mismatches: CellMaterializationMismatch[] = [];

  for (const cell of expected) {
    const row = actualByKey.get(cell.key);
    if (row === undefined) {
      mismatches.push({ key: cell.key, field: 'missing', expected: '存在', actual: '缺失' });
      continue;
    }
    if (cell.sectionIndex !== row.sectionIndex) {
      mismatches.push({
        key: cell.key,
        field: 'section_index',
        expected: String(cell.sectionIndex),
        actual: String(row.sectionIndex),
      });
    }
    if (cell.rowIndex !== row.rowIndex) {
      mismatches.push({
        key: cell.key,
        field: 'row_index',
        expected: String(cell.rowIndex),
        actual: String(row.rowIndex),
      });
    }
    if (cell.slotIndex !== row.slotIndex) {
      mismatches.push({
        key: cell.key,
        field: 'slot_index',
        expected: String(cell.slotIndex),
        actual: String(row.slotIndex),
      });
    }
    if (cell.kind !== row.kind) {
      mismatches.push({ key: cell.key, field: 'kind', expected: cell.kind, actual: row.kind });
    }
    for (const field of ['x', 'y', 'w', 'h'] as const) {
      if (!withinColumnTolerance(row[field], cell[field], CELL_COORDINATE_TOLERANCE)) {
        mismatches.push({
          key: cell.key,
          field,
          expected: String(cell[field]),
          actual: String(row[field]),
        });
      }
    }
    if (!withinColumnTolerance(row.capacityPoints, cell.capacityPoints, CELL_CAPACITY_TOLERANCE)) {
      mismatches.push({
        key: cell.key,
        field: 'capacity_points',
        expected: String(cell.capacityPoints),
        actual: String(row.capacityPoints),
      });
    }
    if (cell.structureRevision !== row.structureRevision) {
      mismatches.push({
        key: cell.key,
        field: 'structure_revision',
        expected: String(cell.structureRevision),
        actual: String(row.structureRevision),
      });
    }
  }

  for (const row of actual) {
    if (!expectedKeys.has(row.key)) {
      mismatches.push({ key: row.key, field: 'unexpected', expected: '缺失', actual: '存在' });
    }
  }

  return mismatches;
}

/** 容量展示值（只展示不裁决）。 */
export function displayCapacity(
  capacityPoints: number,
  usedPoints: number,
): { usedPoints: number; capacityPoints: number; over: number; displayOnly: true } {
  const roundedUsed = Math.round(usedPoints * 10) / 10;
  return {
    usedPoints: roundedUsed,
    capacityPoints,
    over: Math.max(0, Math.round((roundedUsed - capacityPoints) * 10) / 10),
    displayOnly: true,
  };
}

/** 容量缺省值（按格位类型）。 */
export function defaultCapacityPoints(kind: 'shelf' | 'drawer' | 'hanging'): number {
  return DEFAULT_CELL_CAPACITY_POINTS[kind];
}

/** 解析 cellKey→柜体短 id（读路径依赖，不解析历史 key）。 */
export function cabinetShortIdOfCell(cellKey: string): string | null {
  const parsed = parseCellKey(cellKey);
  return parsed?.cabinetShortId ?? null;
}

/**
 * 场景 ETag：对响应内容做内容哈希（排除每次请求生成的 `generatedAt`）。
 *
 * 为什么按内容而不是柜体版本：场景聚合柜体属性、房间名、格位容量、容器（名称/叠放/位置）
 * 与物品（名称/位置/状态/数量/模型绑定）。物品/容器写操作不会更新 `cabinets` 行，
 * 若 ETag 只取柜体 version/structureRevision/counts，这些内容变化会被条件读判成「未修改」，
 * 客户端收到 304 后复用旧场景——「保存成功但 3D 没变，退出重进才刷新」的根因。
 * 内容哈希保证：内容变则 ETag 必变；内容（除生成时间）完全一致则 ETag 稳定，可缓存。
 *
 * @param body 场景响应体（完整或摘要）；`generatedAt` 不参与哈希。
 * @returns 弱 ETag `W/"<sha256 base64url 前 27 字符>"`。
 */
export function sceneContentEtag(body: Record<string, unknown>): string {
  const content = Object.fromEntries(
    Object.entries(body).filter(([key]) => key !== 'generatedAt'),
  );
  const hash = createHash('sha256')
    .update(JSON.stringify(content))
    .digest('base64url')
    .slice(0, 27);
  return `W/"${hash}"`;
}

/** 时间序列化为 ISO（可空）。 */
export function toIso(value: Date | null | undefined): string | null {
  return value === null || value === undefined ? null : value.toISOString();
}

/** 结构修订迁移摘要（写 revision 行）。 */
export function migrationReport(input: {
  impact: MigrationImpact;
  movedToInbox: number;
  containersMovedToInbox: number;
  warnings: Array<{ code: string; cellKey: string | null; message: string }>;
}): Record<string, unknown> {
  return {
    kept: input.impact.kept,
    added: input.impact.added,
    removed: input.impact.removed,
    movedToInbox: input.movedToInbox,
    containersMovedToInbox: input.containersMovedToInbox,
    warnings: input.warnings,
  };
}
