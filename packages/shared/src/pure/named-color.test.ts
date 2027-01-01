/**
 * 共享命名颜色单元测试（node 环境，纯函数）。
 *
 * 覆盖：常驻 8 色与三个更多分组的顺序/名称、旧数据兼容的米色双值、颜色名解析、
 * hex 归一、别名唯一性，以及「可选命名颜色都有中文名且不重复」的色板契约。
 */
import { describe, expect, it } from "vitest";

import {
  CONTAINER_SOFT_COLOR_MORE,
  ITEM_DESIGN_COLOR_MORE,
  NAMED_COLOR_COMMON_MORE,
  NAMED_COLOR_LEGACY,
  NAMED_COLOR_PINNED,
  createNamedColorLookup,
  namedColorLabel,
  normalizeNamedColor,
  type NamedColorEntry,
} from "./named-color";

const SELECTABLE_GROUPS: readonly (readonly NamedColorEntry[])[] = [
  NAMED_COLOR_PINNED,
  NAMED_COLOR_COMMON_MORE,
  ITEM_DESIGN_COLOR_MORE,
  CONTAINER_SOFT_COLOR_MORE,
];

/** 展开分组并按 hex 去重（豆沙同时属于物品设计色与收纳盒柔和色）。 */
function selectableEntries(): NamedColorEntry[] {
  const byHex = new Map<string, NamedColorEntry>();
  for (const group of SELECTABLE_GROUPS) {
    for (const entry of group) {
      if (!byHex.has(entry.hex)) byHex.set(entry.hex, entry);
    }
  }
  return [...byHex.values()];
}

describe("共有命名色板", () => {
  it("常驻 8 色顺序与中文名固定", () => {
    expect(NAMED_COLOR_PINNED.map(({ hex, label }) => [hex, label])).toEqual([
      ["#F5F0E6", "白色"],
      ["#D9C6A6", "米色"],
      ["#9A958C", "灰色"],
      ["#2B2B2B", "黑色"],
      ["#7A5233", "棕色"],
      ["#B24C43", "红色"],
      ["#4F7090", "蓝色"],
      ["#5E7A5A", "绿色"],
    ]);
  });

  it("更多颜色分组保留既有常用色、物品设计色与收纳盒柔和色", () => {
    expect(NAMED_COLOR_COMMON_MORE.map(({ hex, label }) => [hex, label])).toEqual([
      ["#C7712F", "橙色"],
      ["#C9A227", "黄色"],
      ["#7E6A96", "紫色"],
      ["#C98F96", "粉色"],
      ["#B08A3E", "金色"],
      ["#B9BEC2", "银色"],
    ]);
    expect(ITEM_DESIGN_COLOR_MORE.map(({ hex, label }) => [hex, label])).toEqual([
      ["#7D8F72", "鼠尾草"],
      ["#C9805C", "陶土"],
      ["#D2A24C", "赭黄"],
      ["#6F8199", "雾蓝"],
      ["#9786A8", "紫藤"],
      ["#C08479", "豆沙"],
      ["#EFE8DA", "暖白"],
      ["#5C6068", "炭灰"],
    ]);
    expect(CONTAINER_SOFT_COLOR_MORE.map(({ hex, label }) => [hex, label])).toEqual([
      ["#C9B6A0", "浅咖"],
      ["#B9C3B4", "灰绿"],
      ["#C08479", "豆沙"],
      ["#8FA2B8", "灰蓝"],
      ["#C2B49A", "卡其"],
    ]);
  });

  it("所有可选颜色都有唯一中文名且 hex 唯一", () => {
    const entries = selectableEntries();
    const labels = new Set<string>();
    const names = new Set<string>();
    for (const entry of entries) {
      expect(entry.legacy, entry.label).toBe(false);
      expect(entry.hex).toMatch(/^#[0-9A-F]{6}$/u);
      expect(entry.label).toMatch(/[\u4e00-\u9fff]/u);
      expect(labels.has(entry.label), entry.label).toBe(false);
      labels.add(entry.label);
      for (const name of [entry.label, ...entry.aliases]) {
        const key = name.trim().toLowerCase();
        expect(names.has(key), name).toBe(false);
        names.add(key);
      }
    }
    expect(new Set(entries.map((entry) => entry.hex)).size).toBe(entries.length);
  });

  it("米色在可选颜色中只保留常驻 #D9C6A6 一项", () => {
    const beige = selectableEntries().filter((entry) => entry.label === "米色");
    expect(beige).toHaveLength(1);
    expect(beige[0]?.hex).toBe("#D9C6A6");
    expect(NAMED_COLOR_LEGACY.map(({ hex, label, legacy }) => [hex, label, legacy])).toEqual([
      ["#D8C7A4", "米色", true],
    ]);
    expect(selectableEntries().some((entry) => entry.hex === "#D8C7A4")).toBe(false);
  });
});

describe("namedColorLabel", () => {
  it("所有可选颜色的 hex 与中文名都能解析到中文色名", () => {
    for (const entry of selectableEntries()) {
      expect(namedColorLabel(entry.hex), entry.hex).toBe(entry.label);
      expect(namedColorLabel(entry.hex.toLowerCase()), entry.hex).toBe(entry.label);
      expect(namedColorLabel(entry.label), entry.label).toBe(entry.label);
    }
  });

  it("米色双值都显示「米色」，别名大小写不敏感", () => {
    expect(namedColorLabel("#D9C6A6")).toBe("米色");
    expect(namedColorLabel("#D8C7A4")).toBe("米色");
    expect(namedColorLabel("米色")).toBe("米色");
    expect(namedColorLabel("米")).toBe("米色");
    expect(namedColorLabel("beige")).toBe("米色");
    expect(namedColorLabel("CREAM")).toBe("米色");
    expect(namedColorLabel("BLACK")).toBe("黑色");
    expect(namedColorLabel("浅咖")).toBe("浅咖");
    expect(namedColorLabel("鼠尾草")).toBe("鼠尾草");
  });

  it("未知颜色、未命名 hex 与空值返回 null，不回显 hex", () => {
    for (const value of ["#123456", "#abc", "玫瑰金", "rgb(20,20,20)", "", "   ", null, undefined]) {
      expect(namedColorLabel(value), String(value)).toBeNull();
    }
  });
});

describe("normalizeNamedColor", () => {
  it("颜色名与别名归一到可选颜色的规范 hex", () => {
    expect(normalizeNamedColor("米色")).toBe("#D9C6A6");
    expect(normalizeNamedColor(" 米 ")).toBe("#D9C6A6");
    expect(normalizeNamedColor("BEIGE")).toBe("#D9C6A6");
    expect(normalizeNamedColor("浅咖")).toBe("#C9B6A0");
    expect(normalizeNamedColor("鼠尾草")).toBe("#7D8F72");
    expect(normalizeNamedColor("黑")).toBe("#2B2B2B");
  });

  it("合法 hex 保持原值并统一大写（含旧数据米色 #D8C7A4）", () => {
    expect(normalizeNamedColor("#d8c7a4")).toBe("#D8C7A4");
    expect(normalizeNamedColor(" #abc ")).toBe("#AABBCC");
    expect(normalizeNamedColor("#123456")).toBe("#123456");
  });

  it("未知颜色名与空值返回 null", () => {
    expect(normalizeNamedColor("玫瑰金")).toBeNull();
    expect(normalizeNamedColor("rgb(20,20,20)")).toBeNull();
    expect(normalizeNamedColor("")).toBeNull();
    expect(normalizeNamedColor("   ")).toBeNull();
    expect(normalizeNamedColor(null)).toBeNull();
    expect(normalizeNamedColor(undefined)).toBeNull();
  });
});

describe("createNamedColorLookup", () => {
  it("实体视图解析器只识别视图内颜色与旧数据标签", () => {
    const itemView = createNamedColorLookup([
      ...NAMED_COLOR_PINNED,
      ...ITEM_DESIGN_COLOR_MORE,
      ...NAMED_COLOR_LEGACY,
    ]);

    expect(itemView.label("#C9B6A0")).toBeNull();
    expect(itemView.normalize("浅咖")).toBeNull();
    expect(itemView.label("#D8C7A4")).toBe("米色");
    expect(itemView.normalize("米色")).toBe("#D9C6A6");
    expect(itemView.label("鼠尾草")).toBe("鼠尾草");
  });
});
