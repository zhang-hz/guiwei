/**
 * 借还纯逻辑测试：草稿 → 请求、自然日 → UTC、逾期文案与门槛。
 *
 * 重点守边界：借出人二选一、数量不超过可借量、约定日不早于现在、逾期天数按自然日向上取整；
 * 只读/离线/已借出必须给出可读原因而不是隐藏入口。
 */
import { describe, expect, it } from "vitest";

import {
  activeBorrowSummary,
  borrowBlockedReason,
  borrowDueView,
  borrowRequestFromDraft,
  borrowableQuantity,
  defaultBorrowDraft,
  describeBorrowError,
  dueAtFromDate,
  overdueDays,
  returnBlockedReason,
  todayInTimezone,
} from "./model";

const TZ = "Asia/Shanghai";
const NOW = new Date("2026-06-01T04:00:00Z"); // 上海时间 12:00

/** 测试用物品：数量 5、无库存。 */
const item = { quantity: 5, inventory: null };

describe("借出草稿校验", () => {
  it("家庭内借出人 + 数量 + 约定日映射为请求", () => {
    const result = borrowRequestFromDraft(
      { ...defaultBorrowDraft(), borrowerMemberId: "member-2", quantity: "2", dueDate: "2026-06-10", note: "露营" },
      item,
      { timezone: TZ, now: NOW },
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.request.borrowerMemberId).toBe("member-2");
    expect(result.request.borrowerName).toBeUndefined();
    expect(result.request.quantity).toBe(2);
    expect(result.request.note).toBe("露营");
    expect(result.request.dueAt).toBe(dueAtFromDate("2026-06-10", TZ));
  });

  it("家庭外借出人姓名二选一，超长与缺名报错", () => {
    const ok = borrowRequestFromDraft(
      { ...defaultBorrowDraft(), mode: "external", borrowerName: " 邻居王阿姨 " },
      item,
      { timezone: TZ, now: NOW },
    );
    expect(ok.ok && ok.request.borrowerName).toBe("邻居王阿姨");
    const missing = borrowRequestFromDraft(
      { ...defaultBorrowDraft(), mode: "external", borrowerName: "   " },
      item,
      { timezone: TZ, now: NOW },
    );
    expect(missing.ok).toBe(false);
    if (!missing.ok) expect(missing.fieldErrors.borrowerName).toContain("姓名");
    const longName = borrowRequestFromDraft(
      { ...defaultBorrowDraft(), mode: "external", borrowerName: "名".repeat(41) },
      item,
      { timezone: TZ, now: NOW },
    );
    expect(longName.ok).toBe(false);
  });

  it("数量必须是正数且不超过可借量；库存型取剩余量", () => {
    expect(
      borrowRequestFromDraft({ ...defaultBorrowDraft(), borrowerMemberId: "m", quantity: "0" }, item, {
        timezone: TZ,
        now: NOW,
      }).ok,
    ).toBe(false);
    const exceed = borrowRequestFromDraft(
      { ...defaultBorrowDraft(), borrowerMemberId: "m", quantity: "9" },
      item,
      { timezone: TZ, now: NOW },
    );
    expect(exceed.ok).toBe(false);
    if (!exceed.ok) expect(exceed.fieldErrors.quantity).toContain("最多可借出 5 件");
    expect(
      borrowableQuantity({
        quantity: 5,
        inventory: {
          itemId: "i",
          total: 5,
          remaining: 2,
          unit: "件",
          lowThreshold: null,
          effectiveThreshold: 1,
          low: false,
          version: 1,
          updatedAt: "2026-01-01T00:00:00Z",
        },
      }),
    ).toBe(2);
  });

  it("约定归还日不能早于现在；不约定则请求不带 dueAt", () => {
    const past = borrowRequestFromDraft(
      { ...defaultBorrowDraft(), borrowerMemberId: "m", dueDate: "2026-05-01" },
      item,
      { timezone: TZ, now: NOW },
    );
    expect(past.ok).toBe(false);
    if (!past.ok) expect(past.fieldErrors.dueDate).toContain("不能早于");
    const none = borrowRequestFromDraft(
      { ...defaultBorrowDraft(), borrowerMemberId: "m" },
      item,
      { timezone: TZ, now: NOW },
    );
    expect(none.ok && "dueAt" in none.request).toBe(false);
  });
});

describe("自然日与时区", () => {
  it("自然日转当日 23:59:59（家庭时区）的 UTC 时间", () => {
    expect(dueAtFromDate("2026-06-10", TZ)).toBe("2026-06-10T15:59:59.000Z");
    expect(dueAtFromDate("2026/06/10", TZ)).toBeNull();
    expect(dueAtFromDate("", TZ)).toBeNull();
  });

  it("今天按家庭时区计算", () => {
    // UTC 6 月 1 日 20:00 = 上海 6 月 2 日 04:00。
    expect(todayInTimezone(TZ, new Date("2026-06-01T20:00:00Z"))).toBe("2026-06-02");
  });

  it("逾期天数按自然日向上取整", () => {
    expect(overdueDays("2026-06-01T00:00:00Z", new Date("2026-06-01T04:00:00Z"))).toBe(1);
    expect(overdueDays("2026-05-30T00:00:00Z", new Date("2026-06-01T04:00:00Z"))).toBe(3);
    expect(overdueDays("2026-06-05T00:00:00Z", new Date("2026-06-01T04:00:00Z"))).toBe(0);
  });
});

describe("到期文案与可借状态", () => {
  it("逾期优先展示天数；未约定返回 null", () => {
    expect(borrowDueView("2026-05-30T00:00:00Z", true, TZ, NOW)).toMatchObject({ tone: "danger" });
    expect(borrowDueView("2026-05-30T00:00:00Z", true, TZ, NOW)?.label).toContain("已逾期");
    expect(borrowDueView(null, false, TZ, NOW)).toBeNull();
  });

  it("剩余 7 天内为警示，较远为中性", () => {
    expect(borrowDueView("2026-06-03T00:00:00Z", false, TZ, NOW)).toMatchObject({ tone: "warning" });
    expect(borrowDueView("2026-07-01T00:00:00Z", false, TZ, NOW)).toMatchObject({ tone: "neutral" });
  });

  it("借出摘要包含借出人/数量/借出时间", () => {
    const summary = activeBorrowSummary(
      {
        borrowerName: "阿哲",
        quantity: 1,
        outAt: "2026-05-20T02:00:00Z",
        dueAt: "2026-05-30T00:00:00Z",
        overdue: true,
      },
      TZ,
      NOW,
    );
    expect(summary.borrower).toBe("阿哲");
    expect(summary.quantity).toBe("1 件");
    expect(summary.due?.tone).toBe("danger");
  });

  it("借出/归还门槛给出可读原因", () => {
    expect(borrowBlockedReason({ status: "lent", deletedAt: null, quantity: 1, inventory: null }, { online: true, canWrite: true })).toContain("已经借出");
    expect(borrowBlockedReason({ status: "stored", deletedAt: null, quantity: 1, inventory: null }, { online: false, canWrite: true })).toContain("离线");
    expect(borrowBlockedReason({ status: "stored", deletedAt: null, quantity: 1, inventory: null }, { online: true, canWrite: false })).toContain("只读");
    expect(
      borrowBlockedReason({ status: "discarded", deletedAt: null, quantity: 1, inventory: null }, { online: true, canWrite: true }),
    ).toContain("不能借出");
    expect(returnBlockedReason({ online: true, canWrite: true })).toBeNull();
  });

  it("错误文案按状态码区分", () => {
    expect(describeBorrowError({ status: 409 })).toContain("刷新");
    expect(describeBorrowError({ status: 422, fieldErrors: [{ message: "数量超限" }] })).toBe("数量超限");
    expect(describeBorrowError({ status: 0 })).toContain("网络");
  });
});
