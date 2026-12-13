/**
 * 家庭时区候选项契约：默认时区、合法性、中文展示名与检索词。
 */
import { describe, expect, it } from "vitest";

import { TIMEZONE_DEFAULT, validateTimezone } from "./model";
import { TIMEZONE_OPTIONS, timezoneDisplayLabel } from "./timezones";

describe("家庭时区候选项", () => {
  it("默认时区在首位，候选项无重复", () => {
    expect(TIMEZONE_DEFAULT).toBe("Asia/Shanghai");
    expect(TIMEZONE_OPTIONS[0]?.value).toBe(TIMEZONE_DEFAULT);
    const values = TIMEZONE_OPTIONS.map((option) => option.value);
    expect(new Set(values).size).toBe(values.length);
  });

  it("每个候选项都是合法时区，展示名是中文而不是 IANA 原文", () => {
    for (const option of TIMEZONE_OPTIONS) {
      expect(validateTimezone(option.value), option.value).toBeNull();
      expect(option.label, option.value).not.toBe(option.value);
      expect(option.label).toMatch(/[\u4e00-\u9fff]/u);
      expect(option.hint.trim().length).toBeGreaterThan(0);
    }
  });

  it("中文地区名进入检索词，便于按城市搜索", () => {
    const shanghai = TIMEZONE_OPTIONS.find((option) => option.value === "Asia/Shanghai");
    expect(shanghai?.keywords).toContain("上海");
    expect(shanghai?.keywords).toContain("北京");
    const tokyo = TIMEZONE_OPTIONS.find((option) => option.value === "Asia/Tokyo");
    expect(tokyo?.keywords).toContain("东京");
  });
});

describe("时区展示名", () => {
  it("常用时区返回中文名", () => {
    expect(timezoneDisplayLabel("Asia/Shanghai")).toBe("中国标准时间（北京）");
    expect(timezoneDisplayLabel("Asia/Tokyo")).toBe("日本标准时间（东京）");
  });

  it("未收录的合法时区用 Intl 中文长名称兜底，不直接显示存储原文", () => {
    const label = timezoneDisplayLabel("Antarctica/Casey");
    expect(label).not.toBe("Antarctica/Casey");
    expect(label.length).toBeGreaterThan(0);
  });

  it("非法时区返回「其他时区」，由保存前校验负责拦截", () => {
    expect(timezoneDisplayLabel("Mars/Olympus")).toBe("其他时区");
  });
});
