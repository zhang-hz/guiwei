import { describe, expect, it } from "vitest";

import {
  clampSliderValue,
  clampStepperValue,
  matchesSelectQuery,
  parseIntegerDraft,
  resolveIntegerDraft,
  sanitizeIntegerDraft,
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

describe("整数草稿规则", () => {
  it("清洗整数草稿：只保留数字，负号仅在允许负数时保留", () => {
    expect(sanitizeIntegerDraft("12a", false)).toBe("12");
    expect(sanitizeIntegerDraft("", false)).toBe("");
    expect(sanitizeIntegerDraft("-", true)).toBe("-");
    expect(sanitizeIntegerDraft("-50", true)).toBe("-50");
    expect(sanitizeIntegerDraft("-50", false)).toBe("50");
    expect(sanitizeIntegerDraft("1.5", false)).toBe("15");
  });

  it("解析整数草稿：空串、仅负号、小数/指数与非有限值不作为整数", () => {
    expect(parseIntegerDraft("120")).toBe(120);
    expect(parseIntegerDraft("-50")).toBe(-50);
    expect(parseIntegerDraft("")).toBeNull();
    expect(parseIntegerDraft("-")).toBeNull();
    expect(parseIntegerDraft("1.5")).toBeNull();
    expect(parseIntegerDraft("1e3")).toBeNull();
    expect(parseIntegerDraft("9".repeat(400))).toBeNull();
  });

  it("提交整数草稿：空串/非法回落当前值，有限整数按区间收敛且不吸附步长", () => {
    expect(resolveIntegerDraft("", 30, 30, 180)).toBe(30);
    expect(resolveIntegerDraft("-", 30, 30, 180)).toBe(30);
    expect(resolveIntegerDraft("1", 30, 30, 180)).toBe(30);
    expect(resolveIntegerDraft("120", 30, 30, 180)).toBe(120);
    expect(resolveIntegerDraft("999", 30, 30, 180)).toBe(180);
    expect(resolveIntegerDraft("123", 0, 0, 100)).toBe(100);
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
