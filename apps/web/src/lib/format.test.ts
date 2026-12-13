/**
 * 数字/单位格式测试：统一千分位、金额、百分比、尺寸与容量，非法值不产生 NaN。
 */
import { describe, expect, it } from "vitest";

import {
  formatCapacity,
  formatCount,
  formatDimensionsCm,
  formatMoneyCents,
  formatPercent,
} from "./format";

describe("数字与单位格式", () => {
  it("计数使用千分位整数，非法值给占位符", () => {
    expect(formatCount(1234)).toBe("1,234");
    expect(formatCount(0)).toBe("0");
    expect(formatCount(null)).toBe("—");
    expect(formatCount(Number.NaN)).toBe("—");
    expect(formatCount(Number.POSITIVE_INFINITY)).toBe("—");
  });

  it("金额按分换算为两位小数", () => {
    expect(formatMoneyCents(123450)).toBe("¥1,234.50");
    expect(formatMoneyCents(0)).toBe("¥0.00");
    expect(formatMoneyCents(null)).toBe("—");
  });

  it("百分比固定一位小数（入参是 0–1 占比）", () => {
    expect(formatPercent(0.4)).toBe("40.0%");
    expect(formatPercent(1)).toBe("100.0%");
    expect(formatPercent(Number.NaN)).toBe("—");
  });

  it("尺寸带厘米与乘号，容量统一件位", () => {
    expect(formatDimensionsCm(16, 12, 15)).toBe("16.0 × 12.0 × 15.0 cm");
    expect(formatDimensionsCm(16, null, 15)).toBe("—");
    expect(formatCapacity(12)).toBe("12 件位");
    expect(formatCapacity(1200)).toBe("1,200 件位");
    expect(formatCapacity(null)).toBe("—");
  });
});
