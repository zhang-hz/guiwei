import { describe, expect, it } from "vitest";

import { AppError } from "../../data/http/app-error";
import {
  describeItemStatusError,
  itemStatusOptions,
  itemStatusReason,
  statusChangeNeedsConfirm,
  statusConfirmText,
} from "./status";

describe("物品状态迁移边界", () => {
  it("stored 可去 lost/discarded/donated，但不提供 lent（借还入口首版不渲染）", () => {
    expect(itemStatusOptions("stored")).toEqual(["lost", "discarded", "donated"]);
    expect(itemStatusOptions("stored")).not.toContain("lent");
  });

  it("lost 只能回到 stored；wishlist 购入后回 stored", () => {
    expect(itemStatusOptions("lost")).toEqual(["stored"]);
    expect(itemStatusOptions("wishlist")).toEqual(["stored"]);
  });

  it("discarded/donated 是终态，lent 不提供物品 PATCH 入口", () => {
    expect(itemStatusOptions("discarded")).toEqual([]);
    expect(itemStatusOptions("donated")).toEqual([]);
    expect(itemStatusOptions("lent")).toEqual([]);
  });

  it("遗失/丢弃/捐出需要二次确认并说明后果", () => {
    expect(statusChangeNeedsConfirm("lost")).toBe(true);
    expect(statusChangeNeedsConfirm("discarded")).toBe(true);
    expect(statusChangeNeedsConfirm("donated")).toBe(true);
    expect(statusChangeNeedsConfirm("stored")).toBe(false);
    expect(statusConfirmText("lost")).toContain("位置记录仍保留");
    expect(statusConfirmText("discarded")).toContain("终态");
    expect(statusConfirmText("donated")).toContain("终态");
  });
});

describe("状态入口权限/离线/终态原因", () => {
  it("viewer / 离线 / 回收站 / 借出 / 终态都给出可读原因", () => {
    expect(itemStatusReason({ status: "stored", deletedAt: null }, false, true)).toContain("只读");
    expect(itemStatusReason({ status: "stored", deletedAt: null }, true, false)).toContain("离线");
    expect(
      itemStatusReason({ status: "stored", deletedAt: "2026-01-01T00:00:00Z" }, true, true),
    ).toContain("回收站");
    expect(itemStatusReason({ status: "lent", deletedAt: null }, true, true)).toContain("借出");
    expect(itemStatusReason({ status: "discarded", deletedAt: null }, true, true)).toContain("终态");
  });

  it("可写且非终态/非借出时没有原因", () => {
    expect(itemStatusReason({ status: "stored", deletedAt: null }, true, true)).toBeNull();
    expect(itemStatusReason({ status: "lost", deletedAt: null }, true, true)).toBeNull();
  });
});

describe("状态写失败文案", () => {
  it("409 明确说明已重新加载，403 说明权限，网络失败保留可重试语义", () => {
    expect(
      describeItemStatusError(new AppError({ code: "CONFLICT", status: 409, title: "冲突" })),
    ).toContain("重新加载");
    expect(
      describeItemStatusError(new AppError({ code: "FORBIDDEN", status: 403, title: "无权限" })),
    ).toContain("权限");
    expect(
      describeItemStatusError(new AppError({ code: "INTERNAL", status: 0, title: "网络" })),
    ).toContain("网络");
  });
});
