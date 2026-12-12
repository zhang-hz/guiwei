/** 商品分类、颜色、标签的唯一选项来源，手机添加表单与 PC 编辑器共用。 */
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

export const ITEM_COLORS = [
  "#7D8F72",
  "#C9805C",
  "#D2A24C",
  "#6F8199",
  "#9786A8",
  "#C08479",
  "#EFE8DA",
  "#5C6068",
];

/**
 * 命名颜色预设（与 {@link ITEM_COLORS} 同值同序）。
 *
 * 颜色是单值字符串契约，色板只负责把值展示成可读名称；名称是展示层语义，
 * 不参与提交（提交仍是 hex），因此改名不影响已有数据。
 */
export const ITEM_COLOR_PRESETS: { value: string; label: string }[] = [
  { value: "#7D8F72", label: "鼠尾草" },
  { value: "#C9805C", label: "陶土" },
  { value: "#D2A24C", label: "赭黄" },
  { value: "#6F8199", label: "雾蓝" },
  { value: "#9786A8", label: "紫藤" },
  { value: "#C08479", label: "豆沙" },
  { value: "#EFE8DA", label: "暖白" },
  { value: "#5C6068", label: "炭灰" },
];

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
