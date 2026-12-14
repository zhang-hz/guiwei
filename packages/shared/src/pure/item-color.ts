/**
 * 物品颜色契约：规范色表、颜色名归一与中文展示标签（shared/pure）。
 *
 * 职责：
 * - 维护唯一的规范色表：8 个设计色板色（curated，取色器只使用这些）与 14 个常用色
 *   （只用于颜色名归一与中文展示，不扩展取色器预设）；
 * - 把历史数据、AI 识别草稿或接口提交的颜色文本归一为持久化 `#RRGGBB`；
 * - 把合法色值或颜色名映射为中文标签，供详情、列表、取色器与管理台统一展示。
 *
 * 边界：
 * - 不做颜色混合、明暗派生、对比度计算或渲染层 palette remap（属于 `@guiwei/clay-kit`
 *   与 `apps/web/src/features/clay`）；
 * - 不拒绝未知颜色名：未知值的保留与渲染兜底由调用方决定，本模块只报告 `null`；
 * - 不依赖 React、DOM、数据库、设备 API 或任何应用包。
 *
 * 依赖方向：只依赖标准库；禁止反向依赖 `apps/*` 或 `packages/backend`。
 *
 * 关键不变量：
 * - curated 8 项的 hex、label 与顺序是现有取色器的设计契约，不得重排或改名；
 * - 表内 hex 与 label 唯一，alias 大小写不敏感且跨条目唯一（由单元测试守住）；
 * - 归一函数对任何输入都不抛错：空值/未知颜色返回 `null`，合法 hex 输出大写 `#RRGGBB`。
 */

/** 规范色表中的一项颜色。 */
export interface ItemColorEntry {
  /** 规范持久化值：大写 `#RRGGBB`。 */
  readonly hex: string;
  /** 中文展示名（UI 只展示 label，不直接裸露 hex）。 */
  readonly label: string;
  /** 别名（中文单字、英文名等）；查找时大小写不敏感。 */
  readonly aliases: readonly string[];
  /** 是否属于设计色板 curated 色（取色器只消费这一组）。 */
  readonly curated: boolean;
}

/**
 * 物品规范色表。
 *
 * 前 8 项是设计色板的 curated 色，顺序与既有取色器完全一致；其后 14 项是常用色，
 * 只参与色名归一与中文展示。新增颜色时保持“hex/label/alias 全局唯一”。
 */
export const ITEM_COLOR_TABLE: readonly ItemColorEntry[] = Object.freeze([
  {
    hex: "#7D8F72",
    label: "鼠尾草",
    aliases: ["sage"],
    curated: true,
  },
  {
    hex: "#C9805C",
    label: "陶土",
    aliases: ["terracotta"],
    curated: true,
  },
  {
    hex: "#D2A24C",
    label: "赭黄",
    aliases: ["ochre"],
    curated: true,
  },
  {
    hex: "#6F8199",
    label: "雾蓝",
    aliases: ["mist blue", "fog blue"],
    curated: true,
  },
  {
    hex: "#9786A8",
    label: "紫藤",
    aliases: ["wisteria"],
    curated: true,
  },
  {
    hex: "#C08479",
    label: "豆沙",
    aliases: ["bean paste"],
    curated: true,
  },
  {
    hex: "#EFE8DA",
    label: "暖白",
    aliases: ["warm white", "ivory"],
    curated: true,
  },
  {
    hex: "#5C6068",
    label: "炭灰",
    aliases: ["charcoal"],
    curated: true,
  },
  {
    hex: "#2B2B2B",
    label: "黑色",
    aliases: ["黑", "black"],
    curated: false,
  },
  {
    hex: "#F5F0E6",
    label: "白色",
    aliases: ["白", "white"],
    curated: false,
  },
  {
    hex: "#9A958C",
    label: "灰色",
    aliases: ["灰", "gray", "grey"],
    curated: false,
  },
  {
    hex: "#B9BEC2",
    label: "银色",
    aliases: ["银", "silver"],
    curated: false,
  },
  {
    hex: "#D8C7A4",
    label: "米色",
    aliases: ["米", "beige", "cream"],
    curated: false,
  },
  {
    hex: "#C7712F",
    label: "橙色",
    aliases: ["橙", "orange"],
    curated: false,
  },
  {
    hex: "#B24C43",
    label: "红色",
    aliases: ["红", "red"],
    curated: false,
  },
  {
    hex: "#C9A227",
    label: "黄色",
    aliases: ["黄", "yellow"],
    curated: false,
  },
  {
    hex: "#5E7A5A",
    label: "绿色",
    aliases: ["绿", "green"],
    curated: false,
  },
  {
    hex: "#4F7090",
    label: "蓝色",
    aliases: ["蓝", "blue"],
    curated: false,
  },
  {
    hex: "#7E6A96",
    label: "紫色",
    aliases: ["紫", "purple"],
    curated: false,
  },
  {
    hex: "#7A5233",
    label: "棕色",
    aliases: ["棕", "褐", "brown"],
    curated: false,
  },
  {
    hex: "#C98F96",
    label: "粉色",
    aliases: ["粉", "pink"],
    curated: false,
  },
  {
    hex: "#B08A3E",
    label: "金色",
    aliases: ["金", "gold"],
    curated: false,
  },
]);

/** 颜色名 → 规范 hex 的查找表（key 为小写）。 */
const COLOR_NAME_INDEX: ReadonlyMap<string, string> = (() => {
  const index = new Map<string, string>();
  for (const entry of ITEM_COLOR_TABLE) {
    for (const name of [entry.label, ...entry.aliases]) {
      const key = name.trim().toLowerCase();
      if (key.length > 0 && !index.has(key)) index.set(key, entry.hex);
    }
  }
  return index;
})();

/** 规范 hex → 中文 label 的查找表。 */
const COLOR_LABEL_INDEX: ReadonlyMap<string, string> = new Map(
  ITEM_COLOR_TABLE.map((entry) => [entry.hex, entry.label] as const),
);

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

/**
 * 归一物品颜色文本。
 *
 * 规则：trim 后空值 → null；`#RGB`/`#RRGGBB` → 大写 `#RRGGBB`；颜色表 label/alias
 * 大小写不敏感命中 → 表内 hex；其余未知文本 → null（由调用方决定保留原值还是回退）。
 *
 * @param value 用户输入、AI 草稿或历史数据中的颜色文本；null/undefined 表示未设置。
 * @returns 规范大写 `#RRGGBB`；空值或未知颜色返回 null。本函数不抛错。
 */
export function normalizeItemColor(value: string | null | undefined): string | null {
  const text = value?.trim() ?? "";
  if (text.length === 0) return null;
  const hex = parseHexColor(text);
  if (hex !== null) return hex;
  return COLOR_NAME_INDEX.get(text.toLowerCase()) ?? null;
}

/**
 * 颜色值 → 中文展示名。
 *
 * 规则：hex 命中颜色表 → 表内中文 label；颜色名命中（含大小写/单字/英文别名）→
 * 规范 label；未知非空文本 → 原样 trim 返回；空值 → 空串。
 *
 * @param value 颜色 hex、中文色名或历史自由文本；null/undefined 表示未设置。
 * @returns 可展示文本；不抛错，未知自定义值原样返回。
 */
export function itemColorLabel(value: string | null | undefined): string {
  const text = value?.trim() ?? "";
  if (text.length === 0) return "";
  const hex = parseHexColor(text);
  if (hex !== null) return COLOR_LABEL_INDEX.get(hex) ?? text;
  const nameHex = COLOR_NAME_INDEX.get(text.toLowerCase());
  if (nameHex !== undefined) return COLOR_LABEL_INDEX.get(nameHex) ?? text;
  return text;
}
