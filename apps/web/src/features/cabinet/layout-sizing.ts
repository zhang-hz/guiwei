/**
 * 柜体布局的尺寸与比例约束纯函数。
 *
 * 职责：把柜体物理尺寸（cm）与结构比例（0–1）互相换算，计算分区宽/层高的可调范围，
 * 在修改某个分区或层时按比例重分配其余部分，并集中提供结构规模上限判定与分区增删算法。
 *
 * 边界：不依赖 React、设备、网络或页面状态，不写结构、不读服务端；不复制共享 schema
 * 的字段校验规则（`CABINET_STRUCTURE_LIMITS` 是规模/尺寸上限的唯一来源）。
 *
 * 依赖方向：仅依赖 `@guiwei/shared` 的共享限制与 `./model` 的类型；禁止被页面反向导入或
 * 在此处读取 UI 状态。`model.ts`、`definition.ts`、`CabinetLayoutDesigner` 与共享
 * `NumberStepper` 的尺寸边界共同消费。
 *
 * 关键不变量：
 * - 分区宽度比例与同一分区内的层高比例分别恒为 1（容差 1e-9）；
 * - 编辑器比例下限：分区宽不小于 {@link CABINET_SECTION_MIN_RATIO}，层高不小于
 *   {@link CABINET_ROW_MIN_RATIO}；拖拽、键盘微调、数值输入与 normalize 兜底共用同一组常量；
 * - 比例结果不得低于下限；数量不足以满足下限时（例如超出共享契约的行数）不删除元素，
 *   交由共享 `validateStructure` 报告规模错误。
 */
import { CABINET_STRUCTURE_LIMITS } from "@guiwei/shared";

import type { CabinetRowConfig, CabinetSectionConfig } from "./model";

/** 分区宽度比例的最小值（编辑器约束，不是共享 schema 的硬限制）。 */
export const CABINET_SECTION_MIN_RATIO = 0.1;

/** 同一分区内单层层高比例的最小值（编辑器约束，不是共享 schema 的硬限制）。 */
export const CABINET_ROW_MIN_RATIO = 0.08;

/** 物理尺寸最多保留的小数位；与共享结构契约同源。 */
export const CABINET_DIMENSION_DECIMALS = CABINET_STRUCTURE_LIMITS.dimensionDecimals;

/** 比例数量对应的可调比例范围；`editable=false` 表示只有一项、不可调整。 */
export interface RatioBounds {
  /** 该项可占的最小比例。 */
  readonly minRatio: number;
  /** 该项可占的最大比例。 */
  readonly maxRatio: number;
  /** 是否可调整（数量大于 1 且下限总和不超过 1）。 */
  readonly editable: boolean;
}

/** 比例范围对应的物理尺寸范围（cm，已按契约小数位舍入）。 */
export interface CmBounds extends RatioBounds {
  /** 最小物理尺寸（cm）。 */
  readonly minCm: number;
  /** 最大物理尺寸（cm）。 */
  readonly maxCm: number;
}

/** 结构规模统计（分区数、总层数、总格位数）。 */
export interface StructureScale {
  /** 分区数量。 */
  readonly sections: number;
  /** 所有分区的层数合计。 */
  readonly rows: number;
  /** 所有分区、所有层的格位合计；挂衣区固定按 1 格计。 */
  readonly cells: number;
}

/** 尺寸范围（cm）；调用方传入的 `limits` 与共享结构契约同源。 */
export interface DimensionCmLimits {
  /** 最小值（cm）。 */
  readonly min: number;
  /** 最大值（cm）。 */
  readonly max: number;
}

/** 共享整数步进器可直接使用的厘米范围（`min`/`max` 均为整数且 `min <= max`）。 */
export interface IntegerCmBounds {
  /** 最小整数厘米。 */
  readonly min: number;
  /** 最大整数厘米。 */
  readonly max: number;
  /** 是否存在可调的整数区间；范围不足 1 cm 或只有一项时为 false。 */
  readonly editable: boolean;
}

/** 将数值限制在 `[min, max]`；不检查有限性，调用方需先过滤 NaN/Infinity。 */
function clampFinite(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** 取某一行的有效格位数：挂衣区固定 1，其余行至少 1。 */
function rowSlotCount(row: CabinetRowConfig): number {
  if (row.kind === "hanging") return 1;
  return Number.isFinite(row.slots) ? Math.max(1, Math.trunc(row.slots)) : 1;
}

/**
 * 归一化一组比例：保持总和为 1，并在可行时尊重下限。
 *
 * 规则：先把每项下限抬到 `minRatio`。若总和小于 1，按当前比例等比放大；若总和大于 1 且
 * 各项下限之和不超过 1，则只压缩高于下限的“余量”，这样低值项保持在 `minRatio`，不会因为
 * 缩小而跌破下限。若 `count * minRatio > 1`（数量超限、下限本来就无法满足），保留全部项并
 * 等比归一化，由共享 `validateStructure` 按规模上限报错，不在这里静默丢弃元素。
 *
 * @param ratios 原始比例；非有限值或非正值按 `minRatio` 处理。
 * @param minRatio 每项比例下限（必须为正数）。
 * @returns 与输入等长、总和为 1（误差 < 1e-9）的新数组。
 */
export function normalizeRatios(ratios: readonly number[], minRatio: number): number[] {
  const count = ratios.length;
  if (count === 0) return [];
  if (count === 1) return [1];
  const safeMin = Number.isFinite(minRatio) && minRatio > 0 ? minRatio : 0;
  const clamped = ratios.map((ratio) =>
    Number.isFinite(ratio) && ratio > 0 ? Math.max(safeMin, ratio) : safeMin,
  );
  const total = clamped.reduce((sum, ratio) => sum + ratio, 0);
  const minTotal = count * safeMin;
  let result: number[];
  if (minTotal > 1) {
    result = total > 0
      ? clamped.map((ratio) => ratio / total)
      : clamped.map(() => 1 / count);
  } else if (total <= 1) {
    result = total > 0
      ? clamped.map((ratio) => ratio / total)
      : clamped.map(() => 1 / count);
  } else {
    const excess = total - minTotal;
    const target = 1 - minTotal;
    const factor = excess > 0 ? target / excess : 0;
    result = clamped.map((ratio) => safeMin + (ratio - safeMin) * factor);
  }
  // 浮点累加可能留下 1e-16 的误差；把差值放到最大项上，避免影响最小项下限。
  const sum = result.reduce((acc, ratio) => acc + ratio, 0);
  const diff = 1 - sum;
  if (Math.abs(diff) > 1e-15) {
    let largestIndex = 0;
    result.forEach((ratio, index) => {
      if (ratio > result[largestIndex]!) largestIndex = index;
    });
    const adjusted = result[largestIndex]! + diff;
    if (adjusted >= safeMin) result[largestIndex] = adjusted;
  }
  return result;
}

/**
 * 把修改某一项后的其余项按下限与原始权重重新分配。
 *
 * @param ratios 当前比例数组。
 * @param targetIndex 被修改项的索引。
 * @param targetRatio 目标比例；会被限制到该数量下允许的范围。
 * @param minRatio 每项比例下限。
 * @returns 与输入等长、总和为 1 的新数组；`targetIndex` 项等于钳制后的目标值。
 * @remarks 其余项按原始比例占比分配剩余比例；若某项将低于下限，则先钉在下限，再把剩余
 * 比例分给其余项。该过程不会修改输入数组。
 */
function redistributeRatios(
  ratios: readonly number[],
  targetIndex: number,
  targetRatio: number,
  minRatio: number,
): number[] {
  const count = ratios.length;
  if (count === 0) return [];
  if (count === 1) return [1];
  if (targetIndex < 0 || targetIndex >= count) return [...ratios];
  const bounds = ratioBoundsFor(count, minRatio);
  const target = clampFinite(targetRatio, bounds.minRatio, bounds.maxRatio);
  const result = ratios.map((ratio) => {
    if (!Number.isFinite(ratio) || ratio <= 0) return minRatio;
    return Math.max(minRatio, ratio);
  });
  result[targetIndex] = target;
  const free = new Set<number>();
  for (let index = 0; index < count; index += 1) {
    if (index !== targetIndex) free.add(index);
  }
  let remaining = 1 - target;
  while (free.size > 0) {
    const list = [...free];
    const weights = list.map((index) => result[index]!);
    const totalWeight = weights.reduce((sum, weight) => sum + weight, 0);
    const shares = list.map((_, position) =>
      totalWeight > 0 ? (remaining * weights[position]!) / totalWeight : remaining / list.length,
    );
    const below = list.filter((_, position) => shares[position]! < minRatio);
    if (below.length === 0) {
      list.forEach((index, position) => {
        result[index] = shares[position]!;
      });
      const lastIndex = list[list.length - 1]!;
      const sumOthers = list
        .slice(0, -1)
        .reduce((sum, index) => sum + result[index]!, 0);
      result[lastIndex] = Math.max(minRatio, remaining - sumOthers);
      break;
    }
    for (const index of below) {
      result[index] = minRatio;
      free.delete(index);
      remaining -= minRatio;
    }
    if (remaining < 0) remaining = 0;
  }
  return result;
}

/**
 * 计算可调项的数量范围。
 *
 * @param count 同类项数量（分区数或某分区的层数）。
 * @param minRatio 单项比例下限。
 * @returns 比例范围；数量为 1 时返回不可编辑的 `[1, 1]`。
 */
export function ratioBoundsFor(count: number, minRatio: number): RatioBounds {
  const safeCount = Math.max(1, Math.trunc(count));
  if (safeCount === 1) {
    return { minRatio: 1, maxRatio: 1, editable: false };
  }
  return {
    minRatio,
    maxRatio: Math.max(minRatio, 1 - minRatio * (safeCount - 1)),
    editable: minRatio * safeCount <= 1 + 1e-12,
  };
}

/**
 * 计算分区宽度的物理可调范围。
 *
 * @param sectionCount 分区数量。
 * @param cabinetWidthCm 柜体物理宽度（cm）。
 * @returns 比例与物理尺寸范围；物理尺寸按 1 位小数舍入。
 */
export function sectionWidthBounds(sectionCount: number, cabinetWidthCm: number): CmBounds {
  return partBounds(sectionCount, cabinetWidthCm, CABINET_SECTION_MIN_RATIO);
}

/**
 * 计算某分区内层高的物理可调范围。
 *
 * @param rowCount 该分区的层数。
 * @param cabinetHeightCm 柜体物理高度（cm）。
 * @returns 比例与物理尺寸范围；物理尺寸按 1 位小数舍入。
 */
export function rowHeightBounds(rowCount: number, cabinetHeightCm: number): CmBounds {
  return partBounds(rowCount, cabinetHeightCm, CABINET_ROW_MIN_RATIO);
}

/**
 * 把连续厘米范围对齐为整数厘米步进范围。
 *
 * @param bounds 由比例范围换算得到的厘米范围。
 * @returns `min=ceil(minCm)`、`max=floor(maxCm)` 且保证 `min <= max`；
 *   区间内没有整数或原范围不可调时 `editable=false`，并把 min/max 收敛为同一个整数。
 */
export function integerCmBounds(bounds: CmBounds): IntegerCmBounds {
  const min = Math.ceil(bounds.minCm);
  const max = Math.floor(bounds.maxCm);
  if (min <= max) return { min, max, editable: bounds.editable };
  const collapsed = Math.round(bounds.minCm);
  return { min: collapsed, max: collapsed, editable: false };
}

/**
 * 把当前厘米值四舍五入并限制到整数步进范围。
 *
 * @param valueCm 当前物理尺寸（cm）。
 * @param bounds 整数步进范围。
 * @returns 落在 `[min, max]` 内的整数；范围不可调时返回收敛后的固定值。
 */
export function snapCmToIntegerBounds(valueCm: number, bounds: IntegerCmBounds): number {
  if (!Number.isFinite(valueCm)) return bounds.min;
  return Math.min(bounds.max, Math.max(bounds.min, Math.round(valueCm)));
}

/**
 * 把一组比例分配为整数厘米显示值，并让所有可见值之和守恒。
 *
 * 先用最大余数法给每项取整，再把舍入差按小数余数从大到小（或从小到大）逐项补给/扣回，
 * 同时把每一项限制在 `bounds` 内。这样同一组比例在宽度标尺、高度标尺与选中字段里显示
 * 完全相同的整数厘米值，不会因逐项四舍五入出现总和多 1 cm 的跳值。
 *
 * 所有可见数值都是整数厘米，因此守恒目标是 `Math.round(totalCm)`；整数尺寸下与
 * `totalCm` 严格相等。若 `bounds` 使目标总量不可达（例如层数极多而最小整数层高之和已超过
 * 总高度），返回值仍落在 `bounds` 内，但总和可能偏离目标；调用方不得假设一定守恒。
 * 总量非有限或非正时返回每项下界，不抛异常。
 *
 * @param ratios 各项比例（按分区或层顺序，正常结构下总和为 1）。
 * @param totalCm 总尺寸（cm）。
 * @param bounds 单项可用的整数厘米范围。
 * @returns 与 `ratios` 等长的整数厘米数组；比例非法时按 0 处理。
 */
export function allocateIntegerCm(
  ratios: readonly number[],
  totalCm: number,
  bounds: IntegerCmBounds,
): number[] {
  const count = ratios.length;
  if (count === 0) return [];
  const target = Math.round(totalCm);
  const lower = bounds.min;
  const upper = Math.max(bounds.min, bounds.max);
  if (!Number.isFinite(target) || target <= 0) {
    return ratios.map(() => lower);
  }
  const desired = ratios.map((ratio) => {
    const safeRatio = Number.isFinite(ratio) && ratio > 0 ? ratio : 0;
    return safeRatio * target;
  });
  const values = desired.map((value) =>
    Math.min(upper, Math.max(lower, Math.floor(value))),
  );
  const fractions = desired.map((value) => value - Math.floor(value));
  const indices = desired.map((_, index) => index);
  let residual = target - values.reduce((sum, value) => sum + value, 0);

  if (residual > 0) {
    const ranked = indices
      .filter((index) => values[index]! < upper)
      .sort((left, right) => fractions[right]! - fractions[left]! || left - right);
    // 常规情况每项最多需要补 1；保留重复轮次以处理界限夹取造成的额外差额。
    while (residual > 0) {
      let changed = false;
      for (const index of ranked) {
        if (residual <= 0) break;
        if (values[index]! >= upper) continue;
        values[index] = values[index]! + 1;
        residual -= 1;
        changed = true;
      }
      if (!changed) break;
    }
  } else if (residual < 0) {
    const ranked = indices
      .filter((index) => values[index]! > lower)
      .sort((left, right) => fractions[left]! - fractions[right]! || left - right);
    while (residual < 0) {
      let changed = false;
      for (const index of ranked) {
        if (residual >= 0) break;
        if (values[index]! <= lower) continue;
        values[index] = values[index]! - 1;
        residual += 1;
        changed = true;
      }
      if (!changed) break;
    }
  }
  return values;
}

/** 计算比例范围及对应物理尺寸范围；尺寸取契约小数位。 */
function partBounds(count: number, totalCm: number, minRatio: number): CmBounds {
  const ratio = ratioBoundsFor(count, minRatio);
  return {
    ...ratio,
    minCm: roundCm(ratio.minRatio * totalCm),
    maxCm: roundCm(ratio.maxRatio * totalCm),
  };
}

/**
 * 比例转物理尺寸（cm，未舍入）。
 *
 * @param ratio 比例（0–1）。
 * @param totalCm 总尺寸（cm）。
 * @returns `ratio * totalCm`；`totalCm` 非正或非有限时返回 0。
 */
export function ratioToCm(ratio: number, totalCm: number): number {
  if (!Number.isFinite(ratio) || !Number.isFinite(totalCm) || totalCm <= 0) return 0;
  return ratio * totalCm;
}

/**
 * 物理尺寸（cm）转比例（未舍入）。
 *
 * @param cm 物理尺寸（cm）。
 * @param totalCm 总尺寸（cm）。
 * @returns `cm / totalCm`；`totalCm` 非正或非有限时返回 0。
 */
export function cmToRatio(cm: number, totalCm: number): number {
  if (!Number.isFinite(cm) || !Number.isFinite(totalCm) || totalCm <= 0) return 0;
  return cm / totalCm;
}

/**
 * 按共享尺寸契约的小数位舍入（cm）。
 *
 * @param value 原始值（cm）。
 * @param decimals 小数位，默认契约值 1。
 * @returns 舍入后的数值；非有限值返回 NaN。
 */
export function roundCm(value: number, decimals = CABINET_DIMENSION_DECIMALS): number {
  if (!Number.isFinite(value)) return Number.NaN;
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

/**
 * 固定小数位的展示文本（不带单位）。
 *
 * @param value 原始值（cm）。
 * @param decimals 小数位，默认契约值 1。
 * @returns 例如 `90.0`；非有限值返回空串。
 */
export function formatCm(value: number, decimals = CABINET_DIMENSION_DECIMALS): string {
  const rounded = roundCm(value, decimals);
  if (!Number.isFinite(rounded)) return "";
  return rounded.toFixed(decimals);
}

/**
 * 输入框草稿文本：按契约舍入并去掉无意义的尾随 0。
 *
 * @param value 已提交值（cm）。
 * @param decimals 小数位，默认契约值 1。
 * @returns 例如 `90`、`90.5`；非有限值返回空串。
 */
export function formatCmInput(value: number, decimals = CABINET_DIMENSION_DECIMALS): string {
  const rounded = roundCm(value, decimals);
  if (!Number.isFinite(rounded)) return "";
  return String(rounded);
}

/**
 * 判断尺寸是否满足共享契约的小数位要求。
 *
 * @param value 待检查值（cm）。
 * @param decimals 最大小数位，默认契约值 1。
 * @returns 有限且不超出小数位时为 true；`999` 这类整数也为 true。
 */
export function isDimensionPrecisionValid(
  value: number,
  decimals = CABINET_DIMENSION_DECIMALS,
): boolean {
  if (!Number.isFinite(value)) return false;
  const factor = 10 ** decimals;
  return Math.abs(value * factor - Math.round(value * factor)) < 1e-9;
}

/**
 * 把尺寸钳制到范围并按契约小数位舍入。
 *
 * @param value 原始值（cm）。
 * @param limits 共享或计算得到的 `[min, max]`。
 * @param decimals 小数位，默认契约值 1。
 * @returns 合法范围内的舍入值；`value` 非有限时返回 NaN，调用方不得写入状态。
 */
export function clampDimensionCm(
  value: number,
  limits: DimensionCmLimits,
  decimals = CABINET_DIMENSION_DECIMALS,
): number {
  if (!Number.isFinite(value)) return Number.NaN;
  const rounded = roundCm(value, decimals);
  return roundCm(clampFinite(rounded, limits.min, limits.max), decimals);
}

/**
 * 修改某个分区的宽度比例，其余分区按比例重分配。
 *
 * @param sections 当前分区；保持每项 id 与层集合不变。
 * @param index 目标分区索引；越界时原样返回。
 * @param targetRatio 目标宽度比例；按分区数量与最小比例钳制。
 * @param minRatio 最小宽度比例，默认 {@link CABINET_SECTION_MIN_RATIO}。
 * @returns 新的分区数组；只有一个分区时宽度比例恒为 1。
 */
export function setSectionWidthRatio(
  sections: CabinetSectionConfig[],
  index: number,
  targetRatio: number,
  minRatio = CABINET_SECTION_MIN_RATIO,
): CabinetSectionConfig[] {
  if (index < 0 || index >= sections.length) return sections;
  if (sections.length === 1) {
    return sections.map((section) => ({ ...section, widthRatio: 1 }));
  }
  if (!ratioBoundsFor(sections.length, minRatio).editable) return sections;
  if (!Number.isFinite(targetRatio)) return sections;
  const ratios = redistributeRatios(
    sections.map((section) => section.widthRatio),
    index,
    targetRatio,
    minRatio,
  );
  return sections.map((section, sectionIndex) => ({
    ...section,
    widthRatio: ratios[sectionIndex]!,
  }));
}

/**
 * 按物理宽度（cm）修改某个分区，并重分配其余分区宽度。
 *
 * @param sections 当前分区。
 * @param index 目标分区索引。
 * @param widthCm 目标物理宽度（cm）；先按契约小数位舍入再转比例。
 * @param cabinetWidthCm 柜体物理宽度（cm）。
 * @param minRatio 最小宽度比例。
 * @returns 新的分区数组；输入非法时原样返回。
 */
export function setSectionWidthCm(
  sections: CabinetSectionConfig[],
  index: number,
  widthCm: number,
  cabinetWidthCm: number,
  minRatio = CABINET_SECTION_MIN_RATIO,
): CabinetSectionConfig[] {
  if (!Number.isFinite(widthCm) || !(cabinetWidthCm > 0)) return sections;
  const roundedWidth = roundCm(widthCm);
  return setSectionWidthRatio(
    sections,
    index,
    cmToRatio(roundedWidth, cabinetWidthCm),
    minRatio,
  );
}

/**
 * 修改某个分区内某一层的层高比例，其余层按比例重分配。
 *
 * @param section 当前分区；执行后的行 id/类型/格位/容量保持不变。
 * @param index 目标层索引；越界时原样返回。
 * @param targetRatio 目标高度比例；按该分区的层数与最小比例钳制。
 * @param minRatio 最小层高比例，默认 {@link CABINET_ROW_MIN_RATIO}。
 * @returns 新的分区对象；只有一层时高度比例恒为 1。
 */
export function setRowHeightRatio(
  section: CabinetSectionConfig,
  index: number,
  targetRatio: number,
  minRatio = CABINET_ROW_MIN_RATIO,
): CabinetSectionConfig {
  if (index < 0 || index >= section.rows.length) return section;
  if (section.rows.length === 1) {
    return {
      ...section,
      rows: section.rows.map((row) => ({ ...row, heightRatio: 1 })),
    };
  }
  if (!ratioBoundsFor(section.rows.length, minRatio).editable) return section;
  if (!Number.isFinite(targetRatio)) return section;
  const ratios = redistributeRatios(
    section.rows.map((row) => row.heightRatio),
    index,
    targetRatio,
    minRatio,
  );
  return {
    ...section,
    rows: section.rows.map((row, rowIndex) => ({
      ...row,
      heightRatio: ratios[rowIndex]!,
    })),
  };
}

/**
 * 按物理层高（cm）修改某分区的一层，并重分配该分区其余层。
 *
 * @param section 当前分区。
 * @param index 目标层索引。
 * @param heightCm 目标物理层高（cm）；先按契约小数位舍入再转比例。
 * @param cabinetHeightCm 柜体物理高度（cm）。
 * @param minRatio 最小层高比例。
 * @returns 新的分区对象；输入非法时原样返回。
 */
export function setRowHeightCm(
  section: CabinetSectionConfig,
  index: number,
  heightCm: number,
  cabinetHeightCm: number,
  minRatio = CABINET_ROW_MIN_RATIO,
): CabinetSectionConfig {
  if (!Number.isFinite(heightCm) || !(cabinetHeightCm > 0)) return section;
  const roundedHeight = roundCm(heightCm);
  return setRowHeightRatio(
    section,
    index,
    cmToRatio(roundedHeight, cabinetHeightCm),
    minRatio,
  );
}

/**
 * 统计结构的分区/层/格位数量。
 *
 * @param sections 当前分区。
 * @returns 规模统计；挂衣区按 1 格计，其余按有效格位数计。
 */
export function structureScale(sections: readonly CabinetSectionConfig[]): StructureScale {
  let rows = 0;
  let cells = 0;
  for (const section of sections) {
    rows += section.rows.length;
    for (const row of section.rows) cells += rowSlotCount(row);
  }
  return { sections: sections.length, rows, cells };
}

/**
 * 从某行复制出新增层时的格位数：层板沿用源层格数，抽屉/挂衣区固定 1。
 *
 * @param source 源层；缺省时按层板默认 2 格处理。
 * @returns 位于共享 `slotsPerRow` 范围内的格位数。
 */
export function slotsForNewShelfRow(source: CabinetRowConfig | undefined): number {
  if (!source) return Math.min(CABINET_STRUCTURE_LIMITS.slotsPerRow.max, 2);
  if (source.kind !== "shelf") return CABINET_STRUCTURE_LIMITS.slotsPerRow.min;
  return Math.min(
    CABINET_STRUCTURE_LIMITS.slotsPerRow.max,
    Math.max(CABINET_STRUCTURE_LIMITS.slotsPerRow.min, Math.trunc(source.slots)),
  );
}

/**
 * 是否还能新增分区（会复制源分区的层）。
 *
 * @param sections 当前分区。
 * @param sourceIndex 作为新分区层模板的源分区索引；默认最后一个分区。
 * @returns 达到分区数/总层数/总格位上限时为 false。
 */
export function canAddSection(
  sections: readonly CabinetSectionConfig[],
  sourceIndex = sections.length - 1,
): boolean {
  if (sections.length === 0 || sections.length >= CABINET_STRUCTURE_LIMITS.sections.max) {
    return false;
  }
  const safeIndex = Math.min(Math.max(0, Math.trunc(sourceIndex)), sections.length - 1);
  const source = sections[safeIndex];
  if (!source) return false;
  const scale = structureScale(sections);
  const sourceCells = source.rows.reduce((sum, row) => sum + rowSlotCount(row), 0);
  return (
    scale.rows + source.rows.length <= CABINET_STRUCTURE_LIMITS.totalRows &&
    scale.cells + sourceCells <= CABINET_STRUCTURE_LIMITS.totalCells
  );
}

/**
 * 是否还能在当前分区新增一层。
 *
 * @param sections 当前分区。
 * @param sectionIndex 目标分区索引。
 * @param afterRowIndex 在哪个层之后插入；用于确定复制出的新层格位数。
 * @returns 达到每分区层数、总层数或总格位上限时为 false。
 */
export function canAddShelfRow(
  sections: readonly CabinetSectionConfig[],
  sectionIndex: number,
  afterRowIndex: number,
): boolean {
  const section = sections[sectionIndex];
  if (!section) return false;
  if (section.rows.length >= CABINET_STRUCTURE_LIMITS.rowsPerSection.max) return false;
  const scale = structureScale(sections);
  if (scale.rows + 1 > CABINET_STRUCTURE_LIMITS.totalRows) return false;
  const safeRowIndex = Math.min(
    Math.max(0, Math.trunc(afterRowIndex)),
    Math.max(0, section.rows.length - 1),
  );
  const addedCells = slotsForNewShelfRow(section.rows[safeRowIndex]);
  return scale.cells + addedCells <= CABINET_STRUCTURE_LIMITS.totalCells;
}

/**
 * 是否还能增加某一层的格位数。
 *
 * @param sections 当前分区。
 * @param sectionIndex 目标分区索引。
 * @param rowIndex 目标层索引。
 * @returns 非层板、达到单层格位上限或加后总格位超限时为 false。
 */
export function canIncreaseRowSlots(
  sections: readonly CabinetSectionConfig[],
  sectionIndex: number,
  rowIndex: number,
): boolean {
  const row = sections[sectionIndex]?.rows[rowIndex];
  if (!row || row.kind !== "shelf") return false;
  if (row.slots >= CABINET_STRUCTURE_LIMITS.slotsPerRow.max) return false;
  return structureScale(sections).cells + 1 <= CABINET_STRUCTURE_LIMITS.totalCells;
}

/**
 * 追加一个分区并保持既有分区/层 id。
 *
 * @param sections 当前分区。
 * @param newSectionId 新分区 id（由调用方生成，必须满足共享 id 模式且不与既有 id 重复）。
 * @param sourceIndex 复制层结构的源分区索引；越界时回落到最后一个分区。
 * @returns 新分区数组；达到分区/总层数/总格位上限或没有源分区时原样返回。
 * @remarks 现有分区宽度按 `n/(n+1)` 缩放、新分区占 `1/(n+1)`，再经最小比例归一；
 * 新分区复制源分区各层的类型、格位、容量与 id（行 id 只需在所属分区内唯一）。
 */
export function addSectionToSections(
  sections: CabinetSectionConfig[],
  newSectionId: string,
  sourceIndex: number,
): CabinetSectionConfig[] {
  if (!canAddSection(sections, sourceIndex)) return sections;
  const safeIndex = Math.min(Math.max(0, Math.trunc(sourceIndex)), sections.length - 1);
  const source = sections[safeIndex];
  if (!source) return sections;
  const count = sections.length;
  const scale = count / (count + 1);
  const next: CabinetSectionConfig[] = [
    ...sections.map((section) => ({
      ...section,
      widthRatio: section.widthRatio * scale,
    })),
    {
      id: newSectionId,
      widthRatio: 1 / (count + 1),
      rows: source.rows.map((row) => ({ ...row })),
    },
  ];
  const ratios = normalizeRatios(
    next.map((section) => section.widthRatio),
    CABINET_SECTION_MIN_RATIO,
  );
  return next.map((section, index) => ({
    ...section,
    widthRatio: ratios[index]!,
  }));
}

/**
 * 删除一个分区并保留其余分区/层 id。
 *
 * @param sections 当前分区。
 * @param index 要删除的分区索引；越界或只剩一个分区时原样返回。
 * @returns 新分区数组；剩余宽度比例重新归一为 1。
 */
export function removeSectionFromSections(
  sections: CabinetSectionConfig[],
  index: number,
): CabinetSectionConfig[] {
  if (index < 0 || index >= sections.length) return sections;
  if (sections.length <= CABINET_STRUCTURE_LIMITS.sections.min) return sections;
  const next = sections.filter((_, sectionIndex) => sectionIndex !== index);
  const ratios = normalizeRatios(
    next.map((section) => section.widthRatio),
    CABINET_SECTION_MIN_RATIO,
  );
  return next.map((section, sectionIndex) => ({
    ...section,
    widthRatio: ratios[sectionIndex]!,
  }));
}
