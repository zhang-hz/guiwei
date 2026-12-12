/**
 * 借还 MVP 的纯视图模型：借出草稿、校验、到期/逾期文案与错误说明。
 *
 * 职责：
 * - 把「借给家人 / 借给家庭外的人」两种输入收敛为 `BorrowRequest`；
 * - 到期日按家庭时区自然日输入，提交时转为 UTC 时间戳（默认当日 23:59，保留自然日语义）；
 * - 逾期文案由服务端 `overdue` 与 `dueAt` 派生（客户端不重算服务端判定，只格式化剩余/逾期天数）。
 *
 * 边界：不读时钟（`now`/`timezone` 由调用方传入）、不发请求（`mutations.ts`）；
 * 数量上限以物品当前可借数量传入，不在本模块读取库存口径（服务端裁决）。
 */
import type { BorrowRequest, ItemActiveBorrow, ItemDTO } from "@guiwei/shared";

import { formatDate, formatDateTime } from "../../lib/datetime";

/** 借出人选择方式。 */
export type BorrowerMode = "member" | "external";

/** 借出表单草稿：日期保持 `YYYY-MM-DD`（家庭时区自然日），数量保持字符串以便清空。 */
export interface BorrowDraft {
  mode: BorrowerMode;
  /** 家庭内借出成员 id（mode=member 时必填）。 */
  borrowerMemberId: string;
  /** 家庭外借出人姓名（mode=external 时必填）。 */
  borrowerName: string;
  quantity: string;
  /** 约定归还日（`YYYY-MM-DD`；空串表示不约定）。 */
  dueDate: string;
  note: string;
}

/** 草稿校验错误（字段级）。 */
export type BorrowFieldErrors = Partial<Record<keyof BorrowDraft, string>>;

/** 借出草稿校验结果。 */
export type BorrowDraftValidation =
  | { ok: true; request: BorrowRequest }
  | { ok: false; errors: string[]; fieldErrors: BorrowFieldErrors };

/** 借出表单默认值：数量 1，不约定归还日。 */
export function defaultBorrowDraft(): BorrowDraft {
  return {
    mode: "member",
    borrowerMemberId: "",
    borrowerName: "",
    quantity: "1",
    dueDate: "",
    note: "",
  };
}

/** 物品可借数量上限（库存型取剩余量，非库存型取件数）。 */
export function borrowableQuantity(item: Pick<ItemDTO, "quantity" | "inventory">): number {
  if (item.inventory) return item.inventory.remaining;
  return item.quantity;
}

/** 自然日 → 当日 23:59:59（家庭时区）的 UTC ISO；非法日期返回 null。 */
export function dueAtFromDate(date: string, timezone: string): string | null {
  if (!date) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(date);
  if (!match) return null;
  // 用 `Date.UTC` 构造后再按家庭时区偏移校正：先取家庭时区该日 23:59 的等价 UTC。
  const [, year, month, day] = match;
  // 家庭时区固定偏移实现（Asia/Shanghai 等 IANA 时区由 Intl 推导）：
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    hour12: false,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  const guess = Date.UTC(Number(year), Number(month) - 1, Number(day), 23, 59, 59);
  // 两次迭代足以收敛（DST 变化最多 ±1h；两次校正覆盖）。
  let candidate = guess;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const parts = formatter.formatToParts(new Date(candidate));
    const value = (type: Intl.DateTimeFormatPartTypes) =>
      Number(parts.find((part) => part.type === type)?.value ?? "0");
    const asUtc = Date.UTC(
      value("year"),
      value("month") - 1,
      value("day"),
      value("hour"),
      value("minute"),
      value("second"),
    );
    const offset = asUtc - candidate;
    candidate = guess - offset;
  }
  return new Date(candidate).toISOString();
}

/** 今天在家庭时区的自然日（`YYYY-MM-DD`）。 */
export function todayInTimezone(timezone: string, now: Date): string {
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  return formatter.format(now);
}

/**
 * 校验借出草稿并组装请求。
 *
 * @param draft 借出表单草稿。
 * @param item 被借出物品（提供可借数量上限）。
 * @param options.timezone 家庭时区（自然日 → UTC）。
 * @param options.now 当前时间（校验约定归还日不早于今天；默认当日 23:59 合法）。
 */
export function borrowRequestFromDraft(
  draft: BorrowDraft,
  item: Pick<ItemDTO, "quantity" | "inventory">,
  options: { timezone: string; now?: Date },
): BorrowDraftValidation {
  const errors: string[] = [];
  const fieldErrors: BorrowFieldErrors = {};
  const now = options.now ?? new Date();
  const max = borrowableQuantity(item);
  const quantity = Number(draft.quantity.trim());
  const borrowerMemberId = draft.borrowerMemberId.trim();
  const borrowerName = draft.borrowerName.trim();
  const note = draft.note.trim();

  if (draft.mode === "member" && !borrowerMemberId) {
    fieldErrors.borrowerMemberId = "请选择借给哪位家人";
    errors.push(fieldErrors.borrowerMemberId);
  }
  if (draft.mode === "external") {
    if (!borrowerName) {
      fieldErrors.borrowerName = "请填写借出人姓名";
      errors.push(fieldErrors.borrowerName);
    } else if ([...borrowerName].length > 40) {
      fieldErrors.borrowerName = "借出人姓名最多 40 个字符";
      errors.push(fieldErrors.borrowerName);
    }
  }
  if (!Number.isInteger(quantity) || quantity < 1) {
    fieldErrors.quantity = "借出数量需为 1 以上整数";
    errors.push(fieldErrors.quantity);
  } else if (quantity > max) {
    fieldErrors.quantity = max > 0 ? `当前最多可借出 ${max} 件` : "这件物品当前没有可借数量";
    errors.push(fieldErrors.quantity);
  }
  if (note.length > 500) {
    fieldErrors.note = "备注最多 500 个字符";
    errors.push(fieldErrors.note);
  }

  let dueAt: string | null = null;
  if (draft.dueDate) {
    dueAt = dueAtFromDate(draft.dueDate, options.timezone);
    if (!dueAt) {
      fieldErrors.dueDate = "约定归还日格式不正确";
      errors.push(fieldErrors.dueDate);
    } else if (dueAt <= now.toISOString()) {
      fieldErrors.dueDate = "约定归还日不能早于现在";
      errors.push(fieldErrors.dueDate);
    }
  }

  if (errors.length > 0) return { ok: false, errors, fieldErrors };
  return {
    ok: true,
    request: {
      ...(draft.mode === "member"
        ? { borrowerMemberId }
        : { borrowerName }),
      quantity,
      ...(dueAt ? { dueAt } : {}),
      ...(note ? { note } : {}),
    },
  };
}

/** 借出是否可用（只读/离线/已借出/回收站/终态都给出原因）。 */
export function borrowBlockedReason(
  item: Pick<ItemDTO, "status" | "deletedAt" | "quantity" | "inventory">,
  options: { online: boolean; canWrite: boolean },
): string | null {
  if (!options.online) return "当前离线，登记借出需要联网";
  if (!options.canWrite) return "你是只读成员，不能登记借出";
  if (item.deletedAt) return "物品在回收站，先恢复后才能借出";
  if (item.status === "lent") return "这件物品已经借出，先归还后再借出";
  if (item.status === "discarded" || item.status === "donated") {
    return "已丢弃或已捐出的物品不能借出";
  }
  if (borrowableQuantity(item) <= 0) return "这件物品当前没有可借数量";
  return null;
}

/** 归还是否可用。 */
export function returnBlockedReason(options: { online: boolean; canWrite: boolean }): string | null {
  if (!options.online) return "当前离线，归还登记需要联网";
  if (!options.canWrite) return "你是只读成员，不能登记归还";
  return null;
}

/** 到期/逾期展示视图。 */
export interface BorrowDueView {
  tone: "neutral" | "warning" | "danger";
  /** 主文案（如「已逾期 3 天」「还有 5 天到期」「今天到期」）。 */
  label: string;
  /** 精确日期（家庭时区），用于 title 与副行。 */
  detail: string;
}

/** 逾期天数（自然日向上取整；未逾期返回 0）。 */
export function overdueDays(dueAt: string, now: Date): number {
  const due = Date.parse(dueAt);
  if (Number.isNaN(due)) return 0;
  const diff = now.getTime() - due;
  if (diff <= 0) return 0;
  return Math.max(1, Math.ceil(diff / 86_400_000));
}

/** 到期文案：逾期优先，其次剩余天数；未约定归还返回 null。 */
export function borrowDueView(
  dueAt: string | null,
  overdue: boolean,
  timezone: string,
  now: Date,
): BorrowDueView | null {
  if (!dueAt) return null;
  const detail = `约定归还 ${formatDate(dueAt, { timeZone: timezone })}`;
  if (overdue) {
    const days = overdueDays(dueAt, now);
    return {
      tone: "danger",
      label: days > 0 ? `已逾期 ${days} 天` : "已逾期",
      detail,
    };
  }
  const due = Date.parse(dueAt);
  if (Number.isNaN(due)) return { tone: "neutral", label: formatDate(dueAt, { timeZone: timezone }), detail };
  const days = Math.ceil((due - now.getTime()) / 86_400_000);
  if (days <= 0) return { tone: "warning", label: "今天到期", detail };
  if (days === 1) return { tone: "warning", label: "明天到期", detail };
  if (days <= 7) return { tone: "warning", label: `还有 ${days} 天到期`, detail };
  return { tone: "neutral", label: `${days} 天后到期`, detail };
}

/** 借出信息行文案：借给谁、多少件、什么时候借出。 */
export function activeBorrowSummary(
  borrow: Pick<ItemActiveBorrow, "borrowerName" | "quantity" | "outAt" | "dueAt" | "overdue">,
  timezone: string,
  now: Date,
): { borrower: string; quantity: string; outAt: string; due: BorrowDueView | null } {
  return {
    borrower: borrow.borrowerName,
    quantity: `${borrow.quantity} 件`,
    outAt: formatDateTime(borrow.outAt, timezone),
    due: borrowDueView(borrow.dueAt, borrow.overdue, timezone, now),
  };
}

/** 借还记录状态筛选文案。 */
export const BORROW_STATUS_LABELS = {
  active: "借出中",
  overdue: "已逾期",
  returned: "已归还",
  all: "全部",
} as const;

/** 借出/归还失败的可读文案。 */
export function describeBorrowError(error: unknown): string {
  const status = typeof error === "object" && error !== null && "status" in error ? (error as { status: number }).status : 0;
  if (status === 403) return "当前成员没有借还登记的权限。";
  if (status === 404) return "这件物品已经不存在，请刷新后重试。";
  if (status === 409) return "状态已变化（可能已借出或已归还），请刷新后再试。";
  if (status === 422) {
    const detail =
      typeof error === "object" && error !== null && "fieldErrors" in error
        ? (error as { fieldErrors?: { message: string }[] }).fieldErrors?.[0]?.message
        : null;
    return detail ?? "借还信息没有通过校验，请检查借出人、数量与约定日期。";
  }
  if (status === 429) return "操作太频繁，请稍等片刻再试。";
  if (status === 0) return "网络连接失败，借还状态没有更新；恢复网络后再试。";
  return "借还操作没有完成，请重试。";
}
