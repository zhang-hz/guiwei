/**
 * 物品颜色契约：物品命名色表视图、颜色名归一与中文展示标签（shared/pure）。
 *
 * 职责：
 * - 给出物品颜色选择器与旧数据兼容所用的物品命名色表视图：curated 8 设计色、常驻 8 色、
 *   共用常用 6 色与旧数据兼容的「米色」标签；
 * - 把历史数据、AI 识别草稿或接口提交的颜色文本归一为持久化 `#RRGGBB`；
 * - 把合法色值或颜色名映射为中文标签，供详情、列表、取色器与管理台统一展示。
 *
 * 边界：
 * - 颜色值、分组与别名索引的唯一来源是 `named-color.ts`；本模块只筛选物品视图并包装物品语义；
 * - 不拒绝未知颜色名：未知非空文本由 `itemColorLabel` 原样返回、归一返回 `null`，
 *   保留或隐藏由调用方决定；
 * - 不依赖 React、DOM、数据库、设备 API 或任何应用包。
 *
 * 依赖方向：只依赖标准库与 `./named-color.js`；禁止反向依赖 `apps/*` 或 `packages/backend`。
 *
 * 关键不变量：
 * - curated 8 项的 hex、label 与顺序是设计色板契约，`ITEM_COLOR_TABLE` 前 8 项保持该顺序；
 * - 表内 hex 唯一；label 唯一性只豁免旧数据兼容的「米色」（`#D8C7A4`），该项不得作为可选色；
 * - 归一函数对任何输入都不抛错：空值/未知颜色名返回 `null`，合法 hex 输出大写 `#RRGGBB`。
 */
import {
  ITEM_DESIGN_COLOR_MORE,
  NAMED_COLOR_COMMON_MORE,
  NAMED_COLOR_LEGACY,
  NAMED_COLOR_PINNED,
  createNamedColorLookup,
  type NamedColorEntry,
} from "./named-color.js";

/** 物品色表中的一项颜色。 */
export interface ItemColorEntry extends NamedColorEntry {
  /** 是否属于设计色板 curated 色（物品设计色板与默认色仍消费这一组）。 */
  readonly curated: boolean;
}

/** 把共享命名颜色项映射为物品色表项。 */
function toItemEntry(entry: NamedColorEntry, curated: boolean): ItemColorEntry {
  return Object.freeze({ ...entry, curated });
}

/**
 * 物品命名色表。
 *
 * 前 8 项是设计色板的 curated 色，顺序与既有设计色板一致；其后依次是常驻 8 色、
 * 共用常用 6 色与旧数据兼容的米色标签。颜色值与别名不在本表重复声明。
 */
export const ITEM_COLOR_TABLE: readonly ItemColorEntry[] = Object.freeze([
  ...ITEM_DESIGN_COLOR_MORE.map((entry) => toItemEntry(entry, true)),
  ...NAMED_COLOR_PINNED.map((entry) => toItemEntry(entry, false)),
  ...NAMED_COLOR_COMMON_MORE.map((entry) => toItemEntry(entry, false)),
  ...NAMED_COLOR_LEGACY.map((entry) => toItemEntry(entry, false)),
]);

/** 物品色表视图的命名颜色解析器（名称索引只使用可选色，hex 索引包含旧数据标签）。 */
const ITEM_COLOR_LOOKUP = createNamedColorLookup(ITEM_COLOR_TABLE);

/**
 * 归一物品颜色文本。
 *
 * 规则：trim 后空值 → null；`#RGB`/`#RRGGBB` → 大写 `#RRGGBB`；物品命名色表视图的
 * label/alias 大小写不敏感命中 → 规范 hex（`米色` 归一到常驻 `#D9C6A6`）；其余未知文本 → null。
 * 旧数据 hex `#D8C7A4` 是合法 hex，原样保留并统一大写，不强制改写为常驻米色。
 * 收纳盒柔和色等非物品命名颜色不在该视图的归一范围内。
 *
 * @param value 用户输入、AI 草稿或历史数据中的颜色文本；null/undefined 表示未设置。
 * @returns 规范大写 `#RRGGBB`；空值或未知颜色返回 null。本函数不抛错。
 */
export function normalizeItemColor(value: string | null | undefined): string | null {
  return ITEM_COLOR_LOOKUP.normalize(value);
}

/**
 * 颜色值 → 中文展示名。
 *
 * 规则：hex 命中物品命名色表视图（含旧数据兼容标签）→ 中文 label；颜色名命中
 * （含大小写/单字/英文别名）→ 规范 label；未知非空文本（含非物品命名颜色）→ 原样 trim 返回；
 * 空值 → 空串。
 *
 * @param value 颜色 hex、中文色名或历史自由文本；null/undefined 表示未设置。
 * @returns 可展示文本；不抛错，未知自定义值原样返回。
 */
export function itemColorLabel(value: string | null | undefined): string {
  const text = value?.trim() ?? "";
  if (text.length === 0) return "";
  return ITEM_COLOR_LOOKUP.label(text) ?? text;
}
