/**
 * 物品颜色契约单元测试（node 环境，纯函数）。
 *
 * 覆盖 hex 归一、大小写、label/alias 查找、未知值保留、空值，以及色表自身的
 * hex/label 唯一性与 curated 顺序（设计色板契约）。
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
});

describe("itemColorLabel", () => {
  it("表内 hex 显示中文 label", () => {
    expect(itemColorLabel("#2B2B2B")).toBe("黑色");
    expect(itemColorLabel("#c9805c")).toBe("陶土");
    // 三位 hex 归一后不在色表内，按未知值原样展示。
    expect(itemColorLabel("#abc")).toBe("#abc");
  });

  it("颜色名与英文别名映射到规范 label", () => {
    expect(itemColorLabel("黑色")).toBe("黑色");
    expect(itemColorLabel("BLACK")).toBe("黑色");
    expect(itemColorLabel("grey")).toBe("灰色");
    expect(itemColorLabel("鼠尾草")).toBe("鼠尾草");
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
    expect(ITEM_COLOR_TABLE).toHaveLength(22);
  });

  it("hex 与 label 全表唯一", () => {
    const hexes = ITEM_COLOR_TABLE.map((entry) => entry.hex);
    const labels = ITEM_COLOR_TABLE.map((entry) => entry.label);
    expect(new Set(hexes).size).toBe(hexes.length);
    expect(new Set(labels).size).toBe(labels.length);
  });

  it("label 与 alias 大小写不敏感且跨条目唯一", () => {
    const seen = new Map<string, string>();
    for (const entry of ITEM_COLOR_TABLE) {
      for (const name of [entry.label, ...entry.aliases]) {
        const key = name.trim().toLowerCase();
        expect(seen.has(key)).toBe(false);
        seen.set(key, entry.hex);
      }
    }
  });
});
