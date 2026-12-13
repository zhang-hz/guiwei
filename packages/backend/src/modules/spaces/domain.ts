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
 * 迁移影响评估、容量展示值、中文格位标签、场景 ETag 与行类型到 DTO 的映射。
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
