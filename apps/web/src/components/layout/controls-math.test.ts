import { describe, expect, it } from "vitest";

import {
  clampSliderValue,
  clampStepperValue,
  matchesSelectQuery,
} from "./controls-math";

describe("受控数值收敛", () => {
  it("步进取值收敛到区间并吸附步长网格", () => {
    expect(clampStepperValue(5, 0, 999, 1)).toBe(5);
    expect(clampStepperValue(-1, 0, 999, 1)).toBe(0);
    expect(clampStepperValue(1200, 0, 999, 1)).toBe(999);
    expect(clampStepperValue(7, 0, 100, 5)).toBe(5);
    expect(clampStepperValue(8, 0, 100, 5)).toBe(10);
    expect(clampStepperValue(Number.NaN, 1, 180, 1)).toBe(1);
  });

  it("滑杆取值与步进取值同一套边界语义", () => {
    expect(clampSliderValue(25, 0, 100, 1)).toBe(25);
    expect(clampSliderValue(0, 1, 30, 1)).toBe(1);
    expect(clampSliderValue(99, 1, 30, 1)).toBe(30);
    expect(clampSliderValue(27, 25, 100, 5)).toBe(25);
  });
});

describe("SelectField 检索匹配", () => {
  const option = {
    value: "Asia/Shanghai",
    label: "Asia/Shanghai",
    hint: "中国标准时间 · 上海",
    keywords: "上海 北京 shanghai",
  };

  it("空查询匹配全部；值、显示名、副文案与检索词都参与匹配", () => {
    expect(matchesSelectQuery(option, "")).toBe(true);
    expect(matchesSelectQuery(option, "shanghai")).toBe(true);
    expect(matchesSelectQuery(option, "ASIA/SHANGHAI")).toBe(true);
    expect(matchesSelectQuery(option, "上海")).toBe(true);
    expect(matchesSelectQuery(option, " 北京 ")).toBe(true);
  });

  it("不匹配的任意文本返回 false（自由文本不会成为取值）", () => {
    expect(matchesSelectQuery(option, "Mars/Olympus")).toBe(false);
    expect(matchesSelectQuery(option, "东京")).toBe(false);
  });
});
