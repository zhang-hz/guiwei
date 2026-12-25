/**
 * 柜体结构编辑器的预设、分区 id 与层显示文案（纯数据 helper）。
 *
 * 职责：按预设生成常用分区结构、生成编辑器内唯一的分区 id，并把一层配置转换为舞台与摘要
 * 使用的短标签。
 *
 * 边界：不依赖 React、设备或编辑器状态；不计算物理尺寸、不保存布局；不决定默认分区/层比例
 * 之外的业务约束。
 *
 * 依赖方向：`features/cabinet/model` 的归一化函数与类型；禁止被 `layout-sizing` 或页面反向
 * 导入。
 *
 * 关键不变量：预设生成的分区与层均先经 `model` 归一化，比例和为 1；分区 id 在编辑器实例内
 * 唯一且满足共享 id 长度限制；行标签只读层配置，不修改层。
 */
import {
  normalizeRows,
  normalizeSections,
  type CabinetRowConfig,
  type CabinetSectionConfig,
} from "./model";

/** 结构预设标识（与工具行按钮一一对应）。 */
export type StructurePreset = "symmetric" | "left-wide" | "left-dense" | "mixed";

/** 工具行预设选项；顺序与按钮渲染顺序一致。 */
export const STRUCTURE_PRESET_OPTIONS: readonly {
  readonly value: StructurePreset;
  readonly label: string;
}[] = [
  { value: "symmetric", label: "对称" },
  { value: "left-wide", label: "左宽右窄" },
  { value: "left-dense", label: "左密右疏" },
  { value: "mixed", label: "混合" },
];

let sectionSequence = 0;

/**
 * 生成编辑器内唯一的分区 id。
 *
 * @returns 满足共享 id 模式且不超过 16 字符的分区 id；每次调用递增序列，不保证跨刷新唯一。
 */
export function nextSectionId(): string {
  sectionSequence += 1;
  return `sec-${Date.now().toString(36).slice(-6)}${sectionSequence.toString(36)}`;
}

/**
 * 把层类型列表转换为归一化的层配置。
 *
 * @param kinds 层类型顺序（从顶到底）；层板默认 2 格，其余默认 1 格。
 * @returns 高度比例之和为 1 的层配置数组。
 */
function makeRows(kinds: CabinetRowConfig["kind"][]): CabinetRowConfig[] {
  return normalizeRows(
    kinds.map((kind) => ({ kind, slots: kind === "shelf" ? 2 : 1, heightRatio: 1 })),
  );
}

/**
 * 按预设生成完整分区结构。
 *
 * @param preset 预设标识。
 * @returns 归一化后的分区数组；既有柜体数据不被读取或修改。
 */
export function presetSections(preset: StructurePreset): CabinetSectionConfig[] {
  const stamp = Date.now().toString(36);
  if (preset === "symmetric") {
    return normalizeSections([
      { id: `sym-a-${stamp}`, widthRatio: 0.5, rows: makeRows(["shelf", "shelf", "hanging"]) },
      { id: `sym-b-${stamp}`, widthRatio: 0.5, rows: makeRows(["shelf", "shelf", "hanging"]) },
    ]);
  }
  if (preset === "left-wide") {
    return normalizeSections([
      { id: `lw-a-${stamp}`, widthRatio: 0.68, rows: makeRows(["shelf", "shelf", "drawer"]) },
      { id: `lw-b-${stamp}`, widthRatio: 0.32, rows: makeRows(["shelf", "hanging"]) },
    ]);
  }
  if (preset === "left-dense") {
    return normalizeSections([
      { id: `ld-a-${stamp}`, widthRatio: 0.5, rows: makeRows(["shelf", "shelf", "shelf", "drawer"]) },
      { id: `ld-b-${stamp}`, widthRatio: 0.5, rows: makeRows(["hanging", "shelf"]) },
    ]);
  }
  return normalizeSections([
    { id: `mx-a-${stamp}`, widthRatio: 0.22, rows: makeRows(["shelf", "shelf"]) },
    { id: `mx-b-${stamp}`, widthRatio: 0.46, rows: makeRows(["hanging", "shelf", "drawer", "shelf"]) },
    { id: `mx-c-${stamp}`, widthRatio: 0.32, rows: makeRows(["shelf", "shelf", "drawer"]) },
  ]);
}

/**
 * 一层的短标签：层板显示格位数，抽屉/挂衣显示类型。
 *
 * @param row 层配置。
 * @returns 用于舞台行与检查器摘要的中文标签。
 */
export function rowLabel(row: CabinetRowConfig): string {
  if (row.kind === "drawer") return "抽屉";
  if (row.kind === "hanging") return "挂衣";
  return `${row.slots} 格`;
}
