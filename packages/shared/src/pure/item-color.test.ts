/**
 * 物品颜色契约单元测试（node 环境，纯函数）。
 *
 * 覆盖 hex 归一、大小写、label/alias 查找、米色双值兼容、未知值保留、空值，以及物品色表
 * 的 curated 顺序、常驻/常用/旧数据覆盖与唯一性（旧数据米色豁免重复标签）。
 */
import { describe, expect, it } from "vitest";

import { ITEM_COLOR_TABLE, itemColorLabel, normalizeItemColor } from "./item-color";

describe("normalizeItemColor", () => {
  it("归一 #RRGGBB 大小写并 trim", () => {
    expect(normalizeItemColor("#c9805c")).toBe("#C9805C");
    expect(normalizeItemColor("  #C9805C  ")).toBe("#C9805C");
  });

  it("展开 #RGB 为 #RRGGBB", () => {
    expect(normalizeItemColor("#abc")).toBe("#AABBCC");
    expect(normalizeItemColor("#AbC")).toBe("#AABBCC");
  });

  it("中文 label 与单字别名映射到规范 hex", () => {
    expect(normalizeItemColor("黑色")).toBe("#2B2B2B");
    expect(normalizeItemColor("黑")).toBe("#2B2B2B");
    expect(normalizeItemColor("灰色")).toBe("#9A958C");
    expect(normalizeItemColor("褐")).toBe("#7A5233");
    expect(normalizeItemColor("陶土")).toBe("#C9805C");
    expect(normalizeItemColor("米色")).toBe("#D9C6A6");
  });

  it("收纳盒柔和色名不进入物品命名色表视图的归一", () => {
    expect(normalizeItemColor("浅咖")).toBeNull();
    expect(normalizeItemColor("灰绿")).toBeNull();
    expect(normalizeItemColor("#C9B6A0")).toBe("#C9B6A0");
  });

  it("英文别名大小写不敏感", () => {
    expect(normalizeItemColor("black")).toBe("#2B2B2B");
    expect(normalizeItemColor("BLACK")).toBe("#2B2B2B");
    expect(normalizeItemColor("Grey")).toBe("#9A958C");
    expect(normalizeItemColor("terracotta")).toBe("#C9805C");
  });

  it("未知颜色名/未知 hex 与空值返回 null", () => {
    expect(normalizeItemColor("玫瑰金")).toBeNull();
    expect(normalizeItemColor("rgb(20,20,20)")).toBeNull();
    expect(normalizeItemColor("")).toBeNull();
    expect(normalizeItemColor("   ")).toBeNull();
    expect(normalizeItemColor(null)).toBeNull();
    expect(normalizeItemColor(undefined)).toBeNull();
  });

  it("任意合法 hex（不在色表内）也归一大写", () => {
    expect(normalizeItemColor("#123456")).toBe("#123456");
  });

  it("旧数据米色 hex 保持原值，不强制改写为常驻米色", () => {
    expect(normalizeItemColor("#D8C7A4")).toBe("#D8C7A4");
    expect(normalizeItemColor("#d8c7a4")).toBe("#D8C7A4");
  });
});

describe("itemColorLabel", () => {
  it("表内 hex 显示中文 label", () => {
    expect(itemColorLabel("#2B2B2B")).toBe("黑色");
    expect(itemColorLabel("#c9805c")).toBe("陶土");
    // 三位 hex 归一后不在色表内，按未知值原样展示。
    expect(itemColorLabel("#abc")).toBe("#abc");
    expect(itemColorLabel("#D9C6A6")).toBe("米色");
    expect(itemColorLabel("#D8C7A4")).toBe("米色");
    // 收纳盒柔和色不是物品命名色，按未知旧值原样回退。
    expect(itemColorLabel("#C9B6A0")).toBe("#C9B6A0");
  });

  it("颜色名与英文别名映射到规范 label", () => {
    expect(itemColorLabel("黑色")).toBe("黑色");
    expect(itemColorLabel("BLACK")).toBe("黑色");
    expect(itemColorLabel("grey")).toBe("灰色");
    expect(itemColorLabel("鼠尾草")).toBe("鼠尾草");
    expect(itemColorLabel("米")).toBe("米色");
    expect(itemColorLabel("cream")).toBe("米色");
  });

  it("未知非空文本原样 trim 返回，空值返回空串", () => {
    expect(itemColorLabel("  玫瑰金 ")).toBe("玫瑰金");
    expect(itemColorLabel("#123456")).toBe("#123456");
    expect(itemColorLabel("")).toBe("");
    expect(itemColorLabel(null)).toBe("");
  });
});

describe("ITEM_COLOR_TABLE", () => {
  it("curated 8 项与设计色板完全一致且顺序不变", () => {
    expect(ITEM_COLOR_TABLE.filter((entry) => entry.curated).map((entry) => [entry.hex, entry.label])).toEqual([
      ["#7D8F72", "鼠尾草"],
      ["#C9805C", "陶土"],
      ["#D2A24C", "赭黄"],
      ["#6F8199", "雾蓝"],
      ["#9786A8", "紫藤"],
      ["#C08479", "豆沙"],
      ["#EFE8DA", "暖白"],
      ["#5C6068", "炭灰"],
    ]);
    expect(ITEM_COLOR_TABLE).toHaveLength(23);
  });

  it("在既有设计色之后保留常驻 8 色、共用常用 6 色与旧数据米色标签", () => {
    expect(ITEM_COLOR_TABLE.slice(8, 16).map((entry) => [entry.hex, entry.label])).toEqual([
      ["#F5F0E6", "白色"],
      ["#D9C6A6", "米色"],
      ["#9A958C", "灰色"],
      ["#2B2B2B", "黑色"],
      ["#7A5233", "棕色"],
      ["#B24C43", "红色"],
      ["#4F7090", "蓝色"],
      ["#5E7A5A", "绿色"],
    ]);
    expect(ITEM_COLOR_TABLE.slice(16, 22).map((entry) => [entry.hex, entry.label])).toEqual([
      ["#C7712F", "橙色"],
      ["#C9A227", "黄色"],
      ["#7E6A96", "紫色"],
      ["#C98F96", "粉色"],
      ["#B08A3E", "金色"],
      ["#B9BEC2", "银色"],
    ]);
    expect(ITEM_COLOR_TABLE.slice(22).map((entry) => [entry.hex, entry.label])).toEqual([
      ["#D8C7A4", "米色"],
    ]);
    expect(ITEM_COLOR_TABLE.some((entry) => entry.hex === "#C9B6A0")).toBe(false);
  });

  it("hex 唯一；label 唯一性只豁免旧数据兼容的米色", () => {
    const hexes = ITEM_COLOR_TABLE.map((entry) => entry.hex);
    expect(new Set(hexes).size).toBe(hexes.length);
    const duplicateLabels = ITEM_COLOR_TABLE.filter(
      (entry) => entry.label === "米色" && entry.hex === "#D8C7A4",
    );
    expect(duplicateLabels).toHaveLength(1);
    expect(duplicateLabels[0]?.legacy).toBe(true);
    expect(
      ITEM_COLOR_TABLE.filter((entry) => entry.label === "米色" && !entry.legacy).map(
        (entry) => entry.hex,
      ),
    ).toEqual(["#D9C6A6"]);
  });

  it("alias 大小写不敏感且跨条目唯一，旧数据米色只带展示名", () => {
    const seen = new Map<string, string>();
    for (const entry of ITEM_COLOR_TABLE) {
      for (const name of entry.aliases) {
        const key = name.trim().toLowerCase();
        expect(seen.has(key)).toBe(false);
        seen.set(key, entry.hex);
      }
      if (entry.legacy) {
        expect(entry.aliases).toEqual([]);
        expect(entry.label).toBe("米色");
      }
    }
  });
});
