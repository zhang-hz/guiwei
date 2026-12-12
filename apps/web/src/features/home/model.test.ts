import { describe, expect, it } from "vitest";

import {
  currentHourInTimezone,
  formatHomeDate,
  greetingForHour,
  greetingText,
  inboxTotal,
  isEmptyFamily,
  recentMeta,
  reminderLink,
  reminderTitle,
} from "./model";

describe("首页问候与日期", () => {
  it("按小时给出问候语", () => {
    expect(greetingForHour(2)).toBe("夜深了");
    expect(greetingForHour(8)).toBe("早上好");
    expect(greetingForHour(14)).toBe("下午好");
    expect(greetingForHour(20)).toBe("晚上好");
  });

  it("按家庭时区计算小时（非法时区回退浏览器时区）", () => {
    const utcNoon = new Date("2026-01-01T12:00:00Z");
    expect(currentHourInTimezone("Asia/Shanghai", utcNoon)).toBe(20);
    expect(currentHourInTimezone("UTC", utcNoon)).toBe(12);
    const fallback = currentHourInTimezone("Mars/Olympus", utcNoon);
    expect(fallback).toBeGreaterThanOrEqual(0);
    expect(fallback).toBeLessThan(24);
  });

  it("问候语包含成员展示名", () => {
    const session = { user: { displayName: "林太", timezone: "UTC" } } as never;
    expect(greetingText(session, new Date("2026-01-01T12:00:00Z"))).toContain("林太");
  });

  it("日期文案包含月日与星期", () => {
    const text = formatHomeDate(new Date("2026-01-03T12:00:00Z"), "Asia/Shanghai");
    expect(text).toMatch(/1\s*月\s*3\s*日/);
    expect(text).toMatch(/周|星期/);
  });
});

describe("空家庭与待归位", () => {
  it("全零计数视为空家庭；任一非零则不是", () => {
    expect(isEmptyFamily(undefined)).toBe(true);
    expect(
      isEmptyFamily({ rooms: 0, cabinets: 0, items: 0, inboxItems: 0, inboxContainers: 0, lowStock: 0, expiring: 0 }),
    ).toBe(true);
    expect(
      isEmptyFamily({ rooms: 1, cabinets: 0, items: 0, inboxItems: 0, inboxContainers: 0, lowStock: 0, expiring: 0 }),
    ).toBe(false);
  });

  it("待归位 = 物品 + 收纳盒", () => {
    expect(inboxTotal(undefined)).toBe(0);
    expect(
      inboxTotal({ rooms: 1, cabinets: 1, items: 5, inboxItems: 2, inboxContainers: 1, lowStock: 0, expiring: 0 }),
    ).toBe(3);
  });
});

describe("提醒与 AI 文案", () => {
  const reminder = {
    id: "n1",
    kind: "low_stock",
    title: "",
    body: "5 号电池只剩 4 节",
    state: "unread",
    target: { type: null, id: null },
    createdAt: "2026-01-01T00:00:00Z",
    readAt: null,
  } as const;

  it("标题缺失时按类型兜底", () => {
    expect(reminderTitle(reminder as never)).toBe("库存不足");
  });

  it("按关联对象映射跳转；无关联时回到提醒中心", () => {
    expect(reminderLink({ ...reminder, target: { type: "item", id: "i1" } } as never)).toBe("/items/i1");
    expect(reminderLink({ ...reminder, kind: "inbox", target: { type: null, id: null } } as never)).toBe("/inbox");
    expect(reminderLink(reminder as never)).toBe("/notifications");
  });

  it("最近归位位置为空时给兜底文案", () => {
    expect(recentMeta("")).toBe("位置待补充");
    expect(recentMeta("玄关 · 抽屉 1")).toBe("玄关 · 抽屉 1");
  });
});
