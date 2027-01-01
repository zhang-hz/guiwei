/**
 * 物品颜色选项测试（node 环境，纯数据）。
 *
 * 覆盖：取色器常驻 8 色、常用色与物品设计色两个更多分组、收纳盒柔和色不进入物品色板，
 * 以及 `ITEM_COLORS` 继续维持既有设计色默认顺序。
 */
import { describe, expect, it } from "vitest";

import { ITEM_COLORS, ITEM_COLOR_PALETTE } from "./options";

describe("物品颜色选项", () => {
  it("ITEM_COLORS 保持既有 curated 8 设计色顺序与默认色", () => {
    expect(ITEM_COLORS).toEqual([
      "#7D8F72",
      "#C9805C",
      "#D2A24C",
      "#6F8199",
      "#9786A8",
      "#C08479",
      "#EFE8DA",
      "#5C6068",
    ]);
  });

  it("取色器常驻 8 色与共享色板一致", () => {
    expect(ITEM_COLOR_PALETTE.pinned.map(({ hex, label }) => [hex, label])).toEqual([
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

  it("更多颜色分为常用色与物品设计色，不含收纳盒柔和色", () => {
    expect(ITEM_COLOR_PALETTE.moreGroups.map((group) => [group.id, group.label])).toEqual([
      ["common", "常用色"],
      ["item-design", "物品设计色"],
    ]);
    const common = ITEM_COLOR_PALETTE.moreGroups[0]!;
    const design = ITEM_COLOR_PALETTE.moreGroups[1]!;
    expect(common.entries.map((entry) => entry.hex)).toEqual([
      "#C7712F",
      "#C9A227",
      "#7E6A96",
      "#C98F96",
      "#B08A3E",
      "#B9BEC2",
    ]);
    expect(design.entries.map((entry) => entry.hex)).toEqual([
      "#7D8F72",
      "#C9805C",
      "#D2A24C",
      "#6F8199",
      "#9786A8",
      "#C08479",
      "#EFE8DA",
      "#5C6068",
    ]);
    const allHexes = [
      ...ITEM_COLOR_PALETTE.pinned,
      ...ITEM_COLOR_PALETTE.moreGroups.flatMap((group) => group.entries),
    ].map((entry) => entry.hex);
    expect(allHexes).not.toContain("#C9B6A0");
    expect(allHexes).not.toContain("#8FA2B8");
    expect(allHexes.filter((hex) => hex === "#C08479")).toHaveLength(1);
    expect(allHexes).toHaveLength(22);
  });
});
