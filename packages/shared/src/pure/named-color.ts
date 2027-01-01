/**
 * 共享命名颜色：常驻色、更多颜色分组、旧数据兼容标签与颜色名解析（shared/pure）。
 *
 * 职责：
 * - 作为物品与收纳盒命名颜色的唯一来源，维护每个颜色的 hex、中文名、别名与是否仅旧数据兼容；
 * - 给出两端取色器共用的常驻 8 色，以及常用色、物品设计色、收纳盒柔和色三个「更多颜色」分组；
 * - 提供按实体色表视图构建的命名颜色解析器（颜色文本到中文名、颜色名到规范 hex），
 *   供物品/收纳盒标签函数、取色器与写路径共用；
 *
 * 边界：
 * - 不拥有实体字段、持久化读写或数据迁移；物品与收纳盒的存储契约由 `item-color.ts` /
 *   `container-color.ts` 包装；
 * - 不做颜色混合、对比度计算或渲染层 palette remap；
 * - 不解析未知自定义颜色：未知值由调用方决定保留还是隐藏。
 *
 * 依赖方向：只依赖标准库；禁止反向依赖 `apps/*` 或 `packages/backend`。
 *
 * 关键不变量：
 * - hex 全局唯一；所有可选命名颜色（常驻 + 三个更多分组）都有唯一中文名；
 * - 旧数据兼容标签 `#D8C7A4` 保留「米色」展示，但不进入任何可选分组；名称「米色」与别名一律解析到
 *   常驻色 `#D9C6A6`；
 * - 颜色名/别名索引大小写不敏感，且只由可选颜色构建；hex 标签索引同时包含旧数据兼容标签；
 * - 归一函数对任何输入都不抛错：空值或未知非 hex 返回 `null`，合法 hex 输出大写 `#RRGGBB`。
 */

/** 命名颜色的一项定义。 */
export interface NamedColorEntry {
  /** 规范持久化值：大写 `#RRGGBB`。 */
  readonly hex: string;
  /** 中文展示名（UI 只展示 label，不直接裸露 hex）。 */
  readonly label: string;
  /** 别名（中文单字、英文名等）；查找时大小写不敏感。 */
  readonly aliases: readonly string[];
  /** 是否仅用于旧数据兼容：保留标签，但不能作为可选颜色。 */
  readonly legacy: boolean;
}

/**
 * 构造命名颜色项并冻结，避免运行时修改单源色表。
 *
 * @param hex 大写 `#RRGGBB` 颜色值。
 * @param label 中文展示名。
 * @param aliases 可选的别名列表。
 * @param legacy 是否仅用于旧数据兼容。
 * @returns 冻结的命名颜色项。
 */
function namedColor(
  hex: string,
  label: string,
  aliases: readonly string[] = [],
  legacy = false,
): NamedColorEntry {
  return Object.freeze({ hex, label, aliases: Object.freeze([...aliases]), legacy });
}

const WHITE = namedColor("#F5F0E6", "白色", ["白", "white"]);
const BEIGE = namedColor("#D9C6A6", "米色", ["米", "beige", "cream"]);
const GRAY = namedColor("#9A958C", "灰色", ["灰", "gray", "grey"]);
const BLACK = namedColor("#2B2B2B", "黑色", ["黑", "black"]);
const BROWN = namedColor("#7A5233", "棕色", ["棕", "褐", "brown"]);
const RED = namedColor("#B24C43", "红色", ["红", "red"]);
const BLUE = namedColor("#4F7090", "蓝色", ["蓝", "blue"]);
const GREEN = namedColor("#5E7A5A", "绿色", ["绿", "green"]);

const ORANGE = namedColor("#C7712F", "橙色", ["橙", "orange"]);
const YELLOW = namedColor("#C9A227", "黄色", ["黄", "yellow"]);
const PURPLE = namedColor("#7E6A96", "紫色", ["紫", "purple"]);
const PINK = namedColor("#C98F96", "粉色", ["粉", "pink"]);
const GOLD = namedColor("#B08A3E", "金色", ["金", "gold"]);
const SILVER = namedColor("#B9BEC2", "银色", ["银", "silver"]);

const SAGE = namedColor("#7D8F72", "鼠尾草", ["sage"]);
const TERRACOTTA = namedColor("#C9805C", "陶土", ["terracotta"]);
const OCHRE = namedColor("#D2A24C", "赭黄", ["ochre"]);
const MIST_BLUE = namedColor("#6F8199", "雾蓝", ["mist blue", "fog blue"]);
const WISTERIA = namedColor("#9786A8", "紫藤", ["wisteria"]);
const BEAN_PASTE = namedColor("#C08479", "豆沙", ["bean paste"]);
const WARM_WHITE = namedColor("#EFE8DA", "暖白", ["warm white", "ivory"]);
const CHARCOAL = namedColor("#5C6068", "炭灰", ["charcoal"]);

const LIGHT_COFFEE = namedColor("#C9B6A0", "浅咖");
const GRAY_GREEN = namedColor("#B9C3B4", "灰绿");
const GRAY_BLUE = namedColor("#8FA2B8", "灰蓝");
const KHAKI = namedColor("#C2B49A", "卡其");

/**
 * 旧数据兼容的米色值。
 *
 * 收纳盒历史柔和色「米色」是 `#D9C6A6`，已作为两端常驻米色；物品历史通用表把米色映射为
 * `#D8C7A4`。旧值保留「米色」展示以便已有数据可读，但不再作为可选色块出现。
 */
const LEGACY_BEIGE = namedColor("#D8C7A4", "米色", [], true);

/** 物品与收纳盒共用的常驻 8 色（顺序即取色器固定区顺序）。 */
export const NAMED_COLOR_PINNED: readonly NamedColorEntry[] = Object.freeze([
  WHITE,
  BEIGE,
  GRAY,
  BLACK,
  BROWN,
  RED,
  BLUE,
  GREEN,
]);

/** 两端共享的「更多颜色」常用色。 */
export const NAMED_COLOR_COMMON_MORE: readonly NamedColorEntry[] = Object.freeze([
  ORANGE,
  YELLOW,
  PURPLE,
  PINK,
  GOLD,
  SILVER,
]);

/** 物品原有的设计色（既有 curated 8 色）。 */
export const ITEM_DESIGN_COLOR_MORE: readonly NamedColorEntry[] = Object.freeze([
  SAGE,
  TERRACOTTA,
  OCHRE,
  MIST_BLUE,
  WISTERIA,
  BEAN_PASTE,
  WARM_WHITE,
  CHARCOAL,
]);

/** 收纳盒原有的柔和色（`米色` 已在常驻 8 色中，不重复列出）。 */
export const CONTAINER_SOFT_COLOR_MORE: readonly NamedColorEntry[] = Object.freeze([
  LIGHT_COFFEE,
  GRAY_GREEN,
  BEAN_PASTE,
  GRAY_BLUE,
  KHAKI,
]);

/** 仅用于旧数据兼容展示的颜色。 */
export const NAMED_COLOR_LEGACY: readonly NamedColorEntry[] = Object.freeze([LEGACY_BEIGE]);

/** 所有可选命名颜色（豆沙同时属于物品设计色与收纳盒柔和色，按一个颜色处理）。 */
const SELECTABLE_ENTRIES: readonly NamedColorEntry[] = Object.freeze([
  ...NAMED_COLOR_PINNED,
  ...NAMED_COLOR_COMMON_MORE,
  ...ITEM_DESIGN_COLOR_MORE,
  ...CONTAINER_SOFT_COLOR_MORE,
]);

/** `#RGB` / `#RRGGBB` 字面量。 */
const HEX_PATTERN = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/iu;

/**
 * 把颜色文本解析为规范大写 `#RRGGBB`。
 *
 * @param value 已 trim 的非空文本。
 * @returns 合法 hex 时返回大写 `#RRGGBB`；否则 null。
 */
function parseHexColor(value: string): string | null {
  if (!HEX_PATTERN.test(value)) return null;
  const digits = value.slice(1).toUpperCase();
  if (digits.length === 3) {
    return `#${digits[0]}${digits[0]}${digits[1]}${digits[1]}${digits[2]}${digits[2]}`;
  }
  return `#${digits}`;
}

/** 命名颜色解析器：实体色表视图上的中文名查询与规范 hex 归一。 */
export interface NamedColorLookup {
  /** 已知 hex/颜色名 → 中文名；未知、空值返回 null。 */
  label(value: string | null | undefined): string | null;
  /** 空值 → null；合法 hex → 大写 `#RRGGBB`；已知颜色名/别名 → 规范可选 hex；未知文本 → null。 */
  normalize(value: string | null | undefined): string | null;
}

/**
 * 基于给定命名颜色集合构建解析器。
 *
 * 名称/别名索引只由非旧数据兼容条目构建，保证重复的「米色」名称解析到可选常驻色；
 * hex 标签索引同时包含旧数据兼容条目，保证旧颜色值可读。传入顺序决定同名首项。
 *
 * @param entries 实体色表视图（含可选项与旧数据兼容标签）。
 * @returns 该视图上的颜色名查询器与归一器；构建后不随外部数组变化。
 */
export function createNamedColorLookup(entries: readonly NamedColorEntry[]): NamedColorLookup {
  const nameIndex = new Map<string, string>();
  const labelIndex = new Map<string, string>();
  for (const entry of entries) {
    if (!labelIndex.has(entry.hex)) labelIndex.set(entry.hex, entry.label);
    if (entry.legacy) continue;
    for (const name of [entry.label, ...entry.aliases]) {
      const key = name.trim().toLowerCase();
      if (key.length > 0 && !nameIndex.has(key)) nameIndex.set(key, entry.hex);
    }
  }

  return {
    label(value) {
      const text = value?.trim() ?? "";
      if (text.length === 0) return null;
      const hex = parseHexColor(text);
      if (hex !== null) return labelIndex.get(hex) ?? null;
      const canonicalHex = nameIndex.get(text.toLowerCase());
      return canonicalHex === undefined ? null : (labelIndex.get(canonicalHex) ?? null);
    },
    normalize(value) {
      const text = value?.trim() ?? "";
      if (text.length === 0) return null;
      const hex = parseHexColor(text);
      if (hex !== null) return hex;
      return nameIndex.get(text.toLowerCase()) ?? null;
    },
  };
}

/** 共享命名色板的全量解析器（可选颜色 + 旧数据兼容标签）。 */
const ALL_NAMED_COLORS = createNamedColorLookup([
  ...SELECTABLE_ENTRIES,
  ...NAMED_COLOR_LEGACY,
]);

/**
 * 把命名颜色文本解析为共享命名色板中的中文名。
 *
 * 规则：hex 命中全量命名色表（含旧数据兼容标签）→ 中文 label；颜色名/别名命中 → 规范 label；
 * 未知颜色、未命名 hex 或空值 → null。不会回显 hex。
 *
 * @param value 颜色 hex、中文色名或历史自由文本；null/undefined 表示未设置。
 * @returns 已知中文色名；未知、空值返回 null。本函数不抛错。
 * @remarks 这是共享命名色板的全量解析；物品/收纳盒标签读取使用各自色表视图的解析器，
 *   以保留颜色标签的实体边界。
 */
export function namedColorLabel(value: string | null | undefined): string | null {
  return ALL_NAMED_COLORS.label(value);
}

/**
 * 归一共享命名色板中的颜色文本。
 *
 * 规则：trim 后空值 → null；`#RGB`/`#RRGGBB` → 大写 `#RRGGBB`（保持未知 hex 原值，供旧数据保留）；
 * 颜色名/别名大小写不敏感命中 → 规范可选 hex（`米色`/`beige`/`cream` 归一到常驻 `#D9C6A6`）；
 * 其余未知文本 → null。对任何输入都不抛错。
 *
 * @param value 用户输入、AI 草稿或历史数据中的颜色文本；null/undefined 表示未设置。
 * @returns 规范大写 `#RRGGBB`；空值或未知颜色名返回 null。
 * @remarks 这是共享命名色板的全量解析；入库写路径使用物品视图的 `normalizeItemColor`，
 *   取色器用全量值匹配当前选项。
 */
export function normalizeNamedColor(value: string | null | undefined): string | null {
  return ALL_NAMED_COLORS.normalize(value);
}
