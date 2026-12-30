/**
 * 收纳盒颜色契约：六色容器色板与中文展示名（shared/pure）。
 *
 * 职责：维护收纳盒专属的六个色值及其唯一中文色名，供收纳盒编辑器色板、标签颜色行与
 * 其它收纳盒展示共用同一份映射；`containerColorLabel` 把已知 hex 或中文名映射为色名。
 *
 * 边界：
 * - 只返回六个已知色名；未知、空值与非色板内的 hex 一律返回 `null`，绝不回显 hex；
 * - 不修改持久化颜色、不做颜色归一、不计算对比度，也不替代物品的 `ITEM_COLOR_TABLE`；
 * - 不依赖 React、DOM、数据库或任何应用包。
 *
 * 依赖方向：只依赖标准库；禁止反向依赖 `apps/*` 或 `packages/backend`。
 *
 * 关键不变量：
 * - 色板顺序与六项 hex→中文名映射固定；hex 与色名分别唯一；
 * - 标签与编辑器色板的可读名称只来自本表，未知颜色在标签上隐藏而不是显示 hex。
 */

/** 收纳盒色板中的一项颜色。 */
export interface ContainerColorEntry {
  /** 规范色值：大写 `#RRGGBB`。 */
  readonly hex: string;
  /** 中文色名（标签与色板 aria-label 唯一展示名）。 */
  readonly label: string;
}

/** 收纳盒六色色板（顺序即编辑器色板顺序）。 */
export const CONTAINER_COLOR_TABLE: readonly ContainerColorEntry[] = Object.freeze([
  { hex: "#C9B6A0", label: "浅咖" },
  { hex: "#D9C6A6", label: "米色" },
  { hex: "#B9C3B4", label: "灰绿" },
  { hex: "#C08479", label: "豆沙" },
  { hex: "#8FA2B8", label: "灰蓝" },
  { hex: "#C2B49A", label: "卡其" },
]);

/**
 * 把收纳盒颜色值映射为中文名。
 *
 * @param value 颜色值：六色色板的 hex（大小写不敏感，可带首尾空白）或已知中文色名。
 * @returns 已知中文色名；未知、空值或非色板 hex 返回 `null`（不回显 hex）。
 * @remarks 只查本模块六色表；不读取物品色表，不把未知颜色原名当展示名。
 */
export function containerColorLabel(value: string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const trimmed = value.trim();
  if (trimmed.length === 0) return null;
  const normalized = trimmed.toUpperCase();
  const entry = CONTAINER_COLOR_TABLE.find(
    (color) => color.hex.toUpperCase() === normalized || color.label === trimmed,
  );
  return entry === undefined ? null : entry.label;
}
