/**
 * 首页视图模型：问候、日期、空家庭判定与提醒文案。
 *
 * 权威依据：`04-interaction-spec.md` §2.1、`05-system-flows.md` §16、`frontend.md` §9.5。
 * 约束：只做展示派生，不重复服务端口径——统计/提醒全部来自 `GET /home/summary`；
 * 时间按家庭时区展示（家庭时区来自会话）。
 */
import type { HomeCounts, Notification, SessionResponse } from "@guiwei/shared";

import { formatWeekdayDate } from "../../lib/datetime";

/** 问候语：按家庭时区的本地小时划分。 */
export function greetingForHour(hour: number): string {
  if (hour < 5) return "夜深了";
  if (hour < 12) return "早上好";
  if (hour < 18) return "下午好";
  return "晚上好";
}

/** 家庭时区下的当前小时；时区非法时回退浏览器时区。 */
export function currentHourInTimezone(timeZone: string | undefined, now = new Date()): number {
  try {
    const parts = new Intl.DateTimeFormat("en-GB", {
      hour: "numeric",
      hourCycle: "h23",
      timeZone,
    }).formatToParts(now);
    const hourText = parts.find((part) => part.type === "hour")?.value ?? "";
    const hour = Number(hourText);
    return Number.isFinite(hour) ? hour % 24 : now.getHours();
  } catch {
    return now.getHours();
  }
}

/** 首页问候语：问候 + 成员称呼。 */
export function greetingText(session: SessionResponse | null, now = new Date()): string {
  const displayName = session?.user.displayName ?? "你";
  const hour = currentHourInTimezone(session?.user.timezone, now);
  return `${greetingForHour(hour)}，${displayName}`;
}

/** 日期文案：`11 月 8 日 · 周六`（家庭时区；唯一实现见 `lib/datetime`）。 */
export function formatHomeDate(now = new Date(), timeZone?: string): string {
  return formatWeekdayDate(now, timeZone);
}

/** 空家庭：没有任何房间/柜子/物品（05 §16 三步引导的触发条件）。 */
export function isEmptyFamily(counts: HomeCounts | undefined): boolean {
  if (!counts) return true;
  return counts.rooms === 0 && counts.cabinets === 0 && counts.items === 0;
}

/** 待归位总数（物品 + 收纳盒；派生口径来自服务端）。 */
export function inboxTotal(counts: HomeCounts | undefined): number {
  if (!counts) return 0;
  return counts.inboxItems + counts.inboxContainers;
}

/** 提醒类型文案。 */
export const REMINDER_KIND_LABELS: Readonly<Record<string, string>> = {
  low_stock: "库存不足",
  expiring: "临期提醒",
  expired: "已过期",
  inbox: "待归位",
  system: "系统通知",
};

/** 提醒行标题：优先服务端标题，缺失时按类型兜底。 */
export function reminderTitle(reminder: Notification): string {
  return reminder.title || REMINDER_KIND_LABELS[reminder.kind] || "提醒";
}

/** 提醒点击后的目标路径：按关联对象类型映射到最近可操作的位置。 */
export function reminderLink(reminder: Notification): string {
  const { type, id } = reminder.target;
  if (type === "item" && id) return `/items/${id}`;
  if (type === "container" && id) return "/spaces";
  if (reminder.kind === "inbox") return "/inbox";
  return "/notifications";
}

/** 最近归位项的位置文案直接使用服务端 `locationText`（不在客户端拼接路径）。 */
export function recentMeta(locationText: string): string {
  return locationText.trim().length > 0 ? locationText : "位置待补充";
}
