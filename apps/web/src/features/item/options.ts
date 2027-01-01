/**
 * 商品分类、颜色、标签与单位的唯一选项来源，手机添加表单与 PC 编辑器共用。
 *
 * 颜色选项直接消费 `@guiwei/shared` 的命名色板：常驻 8 色始终可见，更多颜色分为
 * 常用色与物品设计色两组；颜色值、中文名与别名不在本模块复制。
 *
 * 边界：只提供选项与展示名，不负责颜色归一/校验（由 `@guiwei/shared` 的 item-color 负责）。
 *
 * 依赖方向：features/item → `@guiwei/shared`；不依赖页面或组件。
 *
 * 关键不变量：
 * - `ITEM_COLORS` 仍是既有 curated 8 设计色顺序，用物品默认颜色维持不变；
 * - 取色器命名色板 = 常驻 8 色 + 共用常用 6 色 + 物品设计色 8 色，不含收纳盒柔和色；
 * - 每个取色器选项都有中文名，不提供任意 hex/自定义取色。
 */
import {
  ITEM_COLOR_TABLE,
  ITEM_DESIGN_COLOR_MORE,
  NAMED_COLOR_COMMON_MORE,
  NAMED_COLOR_PINNED,
} from "@guiwei/shared";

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

/** 既有设计色值列表（curated 8 色，大写 hex，顺序与设计色板一致；维持新建物品默认色）。 */
export const ITEM_COLORS: string[] = ITEM_COLOR_TABLE.filter((entry) => entry.curated).map(
  (entry) => entry.hex,
);

/**
 * 物品颜色选择器的命名色板：常驻 8 色 + 常用色与物品设计色两个更多分组。
 *
 * 颜色条目直接引用共享命名色板的只读定义，颜色是单值字符串契约，名称只用于展示，
 * 不参与提交（提交仍是 hex）。
 */
export const ITEM_COLOR_PALETTE = {
  pinned: NAMED_COLOR_PINNED,
  moreGroups: [
    { id: "common", label: "常用色", entries: NAMED_COLOR_COMMON_MORE },
    { id: "item-design", label: "物品设计色", entries: ITEM_DESIGN_COLOR_MORE },
  ],
};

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
