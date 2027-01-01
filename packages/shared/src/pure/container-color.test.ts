/**
 * 收纳盒颜色契约测试：常驻/常用/柔和色表、旧数据米色兼容、hex/中文名查询，
 * 以及未知与空值不回显 hex。
 */
import { describe, expect, it } from "vitest";

import { CONTAINER_COLOR_TABLE, containerColorLabel } from "./container-color";

describe("CONTAINER_COLOR_TABLE", () => {
  it("常驻 8 色、常用 6 色、收纳盒柔和色与旧数据米色顺序固定", () => {
    expect(CONTAINER_COLOR_TABLE.map((entry) => [entry.hex, entry.label])).toEqual([
      ["#F5F0E6", "白色"],
      ["#D9C6A6", "米色"],
      ["#9A958C", "灰色"],
      ["#2B2B2B", "黑色"],
      ["#7A5233", "棕色"],
      ["#B24C43", "红色"],
      ["#4F7090", "蓝色"],
      ["#5E7A5A", "绿色"],
      ["#C7712F", "橙色"],
      ["#C9A227", "黄色"],
      ["#7E6A96", "紫色"],
      ["#C98F96", "粉色"],
      ["#B08A3E", "金色"],
      ["#B9BEC2", "银色"],
      ["#C9B6A0", "浅咖"],
      ["#B9C3B4", "灰绿"],
      ["#C08479", "豆沙"],
      ["#8FA2B8", "灰蓝"],
      ["#C2B49A", "卡其"],
      ["#D8C7A4", "米色"],
    ]);
  });

  it("收纳盒历史六色全部仍可选，旧数据 #D8C7A4 只作展示标签", () => {
    for (const value of ["#C9B6A0", "#D9C6A6", "#B9C3B4", "#C08479", "#8FA2B8", "#C2B49A"]) {
      const entry = CONTAINER_COLOR_TABLE.find((color) => color.hex === value);
      expect(entry, value).toBeDefined();
      expect(entry?.legacy, value).toBe(false);
    }
    const legacy = CONTAINER_COLOR_TABLE.find((entry) => entry.hex === "#D8C7A4");
    expect(legacy).toMatchObject({ label: "米色", legacy: true });
    expect(
      CONTAINER_COLOR_TABLE.filter((entry) => entry.label === "米色" && !entry.legacy).map(
        (entry) => entry.hex,
      ),
    ).toEqual(["#D9C6A6"]);
  });

  it("hex 与可选中文名唯一", () => {
    const hexes = CONTAINER_COLOR_TABLE.map((entry) => entry.hex);
    expect(new Set(hexes).size).toBe(hexes.length);
    const selectableLabels = CONTAINER_COLOR_TABLE.filter((entry) => !entry.legacy).map(
      (entry) => entry.label,
    );
    expect(new Set(selectableLabels).size).toBe(selectableLabels.length);
  });
});

describe("containerColorLabel", () => {
  it("已知 hex 大小写/空白不敏感地返回中文名", () => {
    expect(containerColorLabel("#c9b6a0")).toBe("浅咖");
    expect(containerColorLabel("  #C08479 ")).toBe("豆沙");
    expect(containerColorLabel("#8fa2b8")).toBe("灰蓝");
    expect(containerColorLabel("#F5F0E6")).toBe("白色");
    expect(containerColorLabel("#C7712F")).toBe("橙色");
    expect(containerColorLabel("#B24C43")).toBe("红色");
  });

  it("已知中文名原样返回", () => {
    expect(containerColorLabel("浅咖")).toBe("浅咖");
    expect(containerColorLabel("卡其")).toBe("卡其");
    expect(containerColorLabel("红色")).toBe("红色");
    expect(containerColorLabel("black")).toBe("黑色");
  });

  it("米色双值都显示「米色」，旧数据标签可读", () => {
    expect(containerColorLabel("#D9C6A6")).toBe("米色");
    expect(containerColorLabel("#D8C7A4")).toBe("米色");
    expect(containerColorLabel("米色")).toBe("米色");
    expect(containerColorLabel("beige")).toBe("米色");
  });

  it("未知颜色、未命名 hex、物品设计色与空值返回 null，绝不回显 hex", () => {
    for (const value of [
      "#123456",
      "#abc",
      "#7D8F72",
      "鼠尾草",
      "玫瑰金",
      "rgb(20,20,20)",
      "",
      "   ",
      null,
      undefined,
    ]) {
      expect(containerColorLabel(value), String(value)).toBeNull();
    }
  });
});
