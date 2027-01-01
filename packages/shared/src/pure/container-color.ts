/**
 * 收纳盒颜色契约：收纳盒命名色表视图与中文展示名（shared/pure）。
 *
 * 职责：
 * - 给出收纳盒颜色选择器与旧数据兼容所用的命名色表视图：常驻 8 色、共用常用 6 色、
 *   收纳盒柔和更多色与旧数据兼容的「米色」标签；
 * - 提供 `containerColorLabel` 把颜色 hex 或颜色名映射为收纳盒色表视图中的中文色名，
 *   供收纳盒编辑器、标签颜色行与其它展示共用。
 *
 * 边界：
 * - 颜色值、分组与别名索引的唯一来源是 `named-color.ts`；本模块只筛选收纳盒视图并包装标签语义；
 * - 未知、空值与非命名颜色一律返回 `null`，绝不回显 hex；不修改持久化颜色、不做写归一；
 * - 不依赖 React、DOM、数据库或任何应用包。
 *
 * 依赖方向：只依赖标准库与 `./named-color.js`；禁止反向依赖 `apps/*` 或 `packages/backend`。
 *
 * 关键不变量：
 * - 收纳盒历史六色（浅咖、米色、灰绿、豆沙、灰蓝、卡其）全部保留在可选视图中：米色为常驻色，
 *   其余在收纳盒柔和色分组；
 * - `#D8C7A4` 只作为旧数据兼容标签，展示「米色」但不进入可选分组；
 * - 色表 hex 唯一；标签名唯一性只豁免旧数据兼容的米色；未知颜色标签隐藏而不是显示 hex。
 */
import {
  CONTAINER_SOFT_COLOR_MORE,
  NAMED_COLOR_COMMON_MORE,
  NAMED_COLOR_LEGACY,
  NAMED_COLOR_PINNED,
  createNamedColorLookup,
  type NamedColorEntry,
} from "./named-color.js";

/** 收纳盒色表中的一项颜色。 */
export interface ContainerColorEntry {
  /** 规范色值：大写 `#RRGGBB`。 */
  readonly hex: string;
  /** 中文色名（标签与色板 aria-label 唯一展示名）。 */
  readonly label: string;
  /** 别名（中文单字、英文名等）；查找时大小写不敏感。 */
  readonly aliases: readonly string[];
  /** 是否仅用于旧数据兼容：保留标签，但不能作为可选颜色。 */
  readonly legacy: boolean;
}

/** 把共享命名颜色项映射为收纳盒色表项。 */
function toContainerEntry(entry: NamedColorEntry): ContainerColorEntry {
  return Object.freeze({ ...entry });
}

/**
 * 收纳盒命名色表（常驻 8 色 → 共用常用 6 色 → 收纳盒柔和色 → 旧数据兼容标签）。
 *
 * 豆沙同时属于物品设计色与收纳盒柔和色，在共享色表中只有一项。
 */
export const CONTAINER_COLOR_TABLE: readonly ContainerColorEntry[] = Object.freeze([
  ...NAMED_COLOR_PINNED.map(toContainerEntry),
  ...NAMED_COLOR_COMMON_MORE.map(toContainerEntry),
  ...CONTAINER_SOFT_COLOR_MORE.map(toContainerEntry),
  ...NAMED_COLOR_LEGACY.map(toContainerEntry),
]);

/** 收纳盒色表视图的命名颜色解析器（名称索引只使用可选色，hex 索引包含旧数据标签）。 */
const CONTAINER_COLOR_LOOKUP = createNamedColorLookup(CONTAINER_COLOR_TABLE);

/**
 * 把收纳盒颜色值映射为中文名。
 *
 * 规则：hex 命中收纳盒命名色表视图（含旧数据兼容标签）→ 中文色名；颜色名/别名大小写不敏感
 * 命中 → 规范色名；未知、空值或非收纳盒命名颜色 → `null`。绝不回显 hex。
 *
 * @param value 颜色值：共享命名色板的 hex（大小写不敏感，可带首尾空白）或已知中文色名/别名。
 * @returns 已知中文色名；未知、空值或非色板颜色返回 `null`。
 * @remarks 只解析收纳盒色表视图；物品设计色等非收纳盒可选颜色返回 `null`，保持颜色标签的实体边界。
 */
export function containerColorLabel(value: string | null | undefined): string | null {
  return CONTAINER_COLOR_LOOKUP.label(value);
}
