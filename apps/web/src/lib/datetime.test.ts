// @vitest-environment node
/**
 * 展示层时间格式化测试：家庭时区、不显示秒、今天/昨天/日期回退、非法值兜底。
 */
import { describe, expect, it } from "vitest";

import {
  formatCompactDateTime,
  formatDate,
  formatDateTime,
  formatRecordDateTime,
  formatRecentActivity,
  formatRelativeTime,
  formatRelativeWithAbsolute,
  formatWeekday,
  formatWeekdayDate,
} from "./datetime";

const NOW = Date.parse("2026-11-26T12:00:00Z"); // 上海 2026-11-26 20:00

describe("绝对时间", () => {
  it("家庭时区、中文格式、不显示秒", () => {
    expect(formatDateTime("2026-11-22T11:25:10Z", "Asia/Shanghai")).toBe(
      "2026年11月22日 19:25",
    );
    expect(formatDateTime("2026-11-22T11:25:10Z", "Asia/Shanghai")).not.toMatch(/:\d{2}:\d{2}/u);
    expect(formatDateTime("2026-11-26T16:30:00Z", "UTC")).toBe("2026年11月26日 16:30");
  });

  it("非法/缺失返回「时间未知」", () => {
    expect(formatDateTime(null)).toBe("时间未知");
    expect(formatDateTime("not-a-date")).toBe("时间未知");
  });

  it("日期：同年 M月D日，跨年带年份", () => {
    expect(formatDate("2026-11-20T00:00:00Z", { now: NOW, timeZone: "Asia/Shanghai" })).toBe(
      "11月20日",
    );
    expect(formatDate("2025-11-20T00:00:00Z", { now: NOW, timeZone: "Asia/Shanghai" })).toBe(
      "2025年11月20日",
    );
  });
});

describe("相对时间", () => {
  it("刚刚 / N 分钟前", () => {
    expect(
      formatRelativeTime("2026-11-26T11:59:40Z", { now: NOW, timeZone: "Asia/Shanghai" }),
    ).toBe("刚刚");
    expect(
      formatRelativeTime("2026-11-26T11:35:00Z", { now: NOW, timeZone: "Asia/Shanghai" }),
    ).toBe("25 分钟前");
  });

  it("同一家庭时区日历日显示今天 HH:mm，昨日显示昨天 HH:mm", () => {
    expect(
      formatRelativeTime("2026-11-26T10:00:00Z", { now: NOW, timeZone: "Asia/Shanghai" }),
    ).toBe("今天 18:00");
    expect(
      formatRelativeTime("2026-11-25T01:10:00Z", { now: NOW, timeZone: "Asia/Shanghai" }),
    ).toBe("昨天 09:10");
  });

  it("更早日期按日历日；未来时间退回绝对时间", () => {
    expect(
      formatRelativeTime("2026-11-20T02:00:00Z", { now: NOW, timeZone: "Asia/Shanghai" }),
    ).toBe("11月20日");
    expect(
      formatRelativeTime("2026-12-01T02:00:00Z", { now: NOW, timeZone: "Asia/Shanghai" }),
    ).toBe("2026年12月1日 10:00");
  });

  it("组合形态可作 title 提示", () => {
    expect(
      formatRelativeWithAbsolute("2026-11-25T01:10:00Z", {
        now: NOW,
        timeZone: "Asia/Shanghai",
      }),
    ).toBe("昨天 09:10（2026年11月25日 09:10）");
  });
});

describe("列表/记录/星期形态（UI 细节规则时间矩阵）", () => {
  it("紧凑绝对时间：同年省略年份，往年带年份，且不显示秒", () => {
    expect(
      formatCompactDateTime("2026-11-22T11:25:10Z", { now: NOW, timeZone: "Asia/Shanghai" }),
    ).toBe("11月22日 19:25");
    expect(
      formatCompactDateTime("2025-11-22T11:25:10Z", { now: NOW, timeZone: "Asia/Shanghai" }),
    ).toBe("2025年11月22日 19:25");
    expect(
      formatCompactDateTime("2026-11-22T11:25:10Z", { now: NOW, timeZone: "Asia/Shanghai" }),
    ).not.toMatch(/:\d{2}:\d{2}/u);
  });

  it("记录型时间：YYYY-MM-DD HH:mm，按家庭时区", () => {
    expect(formatRecordDateTime("2026-11-22T11:25:10Z", "Asia/Shanghai")).toBe(
      "2026-11-22 19:25",
    );
    expect(formatRecordDateTime(null)).toBe("时间未知");
    expect(formatRecordDateTime("bad")).toBe("时间未知");
  });

  it("星期形态：带星期的日期与短星期名", () => {
    // 2026-11-26 是星期四
    expect(formatWeekdayDate("2026-11-26T04:00:00Z", "Asia/Shanghai")).toBe("11 月 26 日 · 周四");
    expect(formatWeekday("2026-11-26T04:00:00Z", "Asia/Shanghai")).toBe("周四");
    expect(formatWeekday("bad")).toBe("");
  });

  it("最近活跃组合：正文相对时间 + title 绝对时间", () => {
    const view = formatRecentActivity("2026-11-25T01:10:00Z", {
      now: NOW,
      timeZone: "Asia/Shanghai",
    });
    expect(view.text).toBe("昨天 09:10");
    expect(view.title).toBe("2026年11月25日 09:10");
  });
});
