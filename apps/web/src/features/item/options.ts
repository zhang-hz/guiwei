/**
 * 商品分类、颜色、标签与单位的唯一选项来源，手机添加表单与 PC 编辑器共用。
 *
 * 颜色列表从共享规范色表派生：取色器只消费 curated 8 色（顺序与既有设计色板一致），
 * 其余常用色只用于颜色名归一与中文展示，不扩展取色器预设。
 *
 * 边界：只提供选项与展示名，不负责颜色归一/校验（由 `@guiwei/shared` 的 item-color 负责）。
 *
 * 依赖方向：features/item → `@guiwei/shared`；不依赖页面或组件。
 *
 * 关键不变量：取色器预设集合恰好为 curated 8 色，顺序、label 与大小写 hex 保持设计色板契约。
 */
import { ITEM_COLOR_TABLE } from "@guiwei/shared";

export const ITEM_CATEGORIES = [
  "厨房",
  "衣物",
  "证件",
  "数码",
  "露营",
  "药品",
  "文具",
  "家居",
  "鞋包",
];

/** 取色器色值列表（curated 8 色，大写 hex，顺序与设计色板一致）。 */
export const ITEM_COLORS: string[] = ITEM_COLOR_TABLE.filter((entry) => entry.curated).map(
  (entry) => entry.hex,
);

/**
 * 命名颜色预设（与 {@link ITEM_COLORS} 同值同序）。
 *
 * 颜色是单值字符串契约，色板只负责把值展示成可读名称；名称是展示层语义，
 * 不参与提交（提交仍是 hex），因此改名不影响已有数据。
 */
export const ITEM_COLOR_PRESETS: { value: string; label: string }[] = ITEM_COLOR_TABLE.filter(
  (entry) => entry.curated,
).map((entry) => ({ value: entry.hex, label: entry.label }));

/**
 * 常用计量单位：给自由文本单位提供可选项，减少「瓶装/瓶」这类同义漂移。
 *
 * 枚举不是白名单：单位仍是 1–10 字符字符串契约，用户可选择「其它单位」手填，
 * 既有数据里的任意单位不会因为控件形态而丢失。
 */
export const ITEM_UNIT_OPTIONS = [
  "件",
  "个",
  "盒",
  "瓶",
  "包",
  "罐",
  "袋",
  "本",
  "张",
  "卷",
  "支",
  "条",
  "桶",
  "升",
  "毫升",
  "克",
  "千克",
] as const;

/** 单位下拉里「其它单位」的哨兵值；不写入表单值。 */
export const ITEM_UNIT_CUSTOM = "__custom__";

export const ITEM_TAG_OPTIONS = ["常备", "重要", "出门", "换季", "借出", "消耗品"];
