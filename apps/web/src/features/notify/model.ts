/**
 * 提醒中心视图模型（纯函数）。
 *
 * 职责：通知/提醒 DTO → 中文文案、目标深链、状态色调与写失败可读原因；
 * 页面只消费本模块，不重复按枚举值写分支。
 */
import type { Notification, NotificationKind, NotificationState, Reminder, ReminderType } from "@guiwei/shared";

import type { AppError } from "../../data/http/app-error";
import { isAppError } from "../../data/http/app-error";
import type { IconName } from "../../lib/icons";
import { can, type SessionSnapshot } from "../session/model";
import { formatRelativeTime } from "../../lib/datetime";

/** 提醒中心筛选：全部 / 仅未读。 */
export type NotificationFilter = "all" | "unread";

/** 类型筛选：全部类型 / 单个通知类型（服务端 `kind` 查询参数）。 */
export type NotificationKindFilter = "all" | NotificationKind;

/** 个人静音可配置的类型（共享契约 `notificationPrefs.mutedKinds` 的可选枚举）。 */
export type MutableNotificationKind = Extract<
  NotificationKind,
  "low_stock" | "expiring" | "expired" | "inbox" | "system"
>;

/** 类型筛选选项（顺序：全部、系统事件、四类提醒）。 */
export const NOTIFICATION_KIND_FILTERS: readonly { id: NotificationKindFilter; label: string }[] = [
  { id: "all", label: "全部类型" },
  { id: "system", label: "系统事件" },
  { id: "low_stock", label: "低库存" },
  { id: "expiring", label: "临期" },
  { id: "expired", label: "已过期" },
  { id: "inbox", label: "待归位" },
];

/** 系统事件分类：契约只有 `system` kind，展示层按标题/正文语义归类（后端补齐结构化事件类型前的降级）。 */
export type NotificationCategory = "reminder" | "task" | "family" | "system";

/** 系统事件细分（任务完成/失败、家人加入、角色变更、其他系统通知）。 */
export type SystemEventType = "task_done" | "task_failed" | "family_join" | "role_change" | "system";

/** 类型筛选文案。 */
export function notificationKindFilterLabel(filter: NotificationKindFilter): string {
  if (filter === "all") return "全部类型";
  return KIND_LABELS[filter];
}

/**
 * 系统事件细分。
 *
 * 契约缺口：`Notification` 没有事件子类型字段，后端 task-106 落地前只能按标题/正文关键词归类；
 * 归类只影响展示徽标与筛选说明，不参与权限或业务判定。后端补字段后应替换本函数的数据源。
 */
export function systemEventType(notification: Notification): SystemEventType | null {
  if (notification.kind !== "system") return null;
  const text = `${notification.title} ${notification.body ?? ""}`;
  if (/加入|邀请/u.test(text)) return "family_join";
  if (/角色|权限变更/u.test(text)) return "role_change";
  if (/失败|未完成|出错/u.test(text)) return "task_failed";
  if (/完成|已生成|已导出|处理完/u.test(text)) return "task_done";
  return "system";
}

/** 系统事件细分文案。 */
export function systemEventLabel(type: SystemEventType): string {
  switch (type) {
    case "task_done":
      return "任务完成";
    case "task_failed":
      return "任务失败";
    case "family_join":
      return "家人加入";
    case "role_change":
      return "角色变更";
    case "system":
      return "系统通知";
  }
}

/** 通知类型图标（面板与列表共用；未知类型回落铃铛）。 */
export function notificationIconName(kind: NotificationKind): IconName {
  switch (kind) {
    case "inbox":
      return "box";
    case "low_stock":
      return "shield";
    case "expiring":
    case "expired":
      return "clock";
    case "system":
      return "sparkles";
    default:
      return "bell";
  }
}

/**
 * 后台任务通知的目标附加信息。
 *
 * 服务端在 `target` 上投影 `runId` / `jobType`（Option，旧数据缺省）；
 * 前端必须用可选字段防御式读取：契约升级前旧缓存/旧通知没有这些键，
 * 不能因此丢通知或伪造深链。
 */
export interface JobNotificationTarget {
  /** 任务 id（target.id）。 */
  jobId: string;
  /** 该任务的生产 Run id；缺省时只能落到任务列表。 */
  runId: string | null;
  /** 真实任务类型（clay.generate 等）；缺省时不猜文案。 */
  jobType: string | null;
  /** 产出模型 id（服务端可选投影；用于按对象聚合与模型深链）。 */
  modelId: string | null;
  /** 对象名（模型名/任务名）；缺省时标题退回服务端文案。 */
  objectName: string | null;
  /** 事件状态（done/dead/canceled）；缺省时按标题/正文语义降级判断。 */
  eventStatus: string | null;
  /** 同对象未处理事件条数（服务端可选投影；缺省时前端只按预览窗口折叠）。 */
  occurrences: number | null;
}

/** 读取任务通知的扩展字段；非任务通知返回 null。 */
export function jobNotificationTarget(notification: Notification): JobNotificationTarget | null {
  const target = notification.target;
  if (target.type !== "job" || typeof target.id !== "string" || target.id.length === 0) return null;
  const text = (value: string | null | undefined): string | null =>
    typeof value === "string" && value.trim().length > 0 ? value : null;
  const count =
    typeof target.occurrences === "number" && target.occurrences > 1
      ? Math.floor(target.occurrences)
      : null;
  return {
    jobId: target.id,
    runId: text(target.runId),
    jobType: text(target.jobType),
    modelId: text(target.modelId),
    objectName: text(target.objectName),
    eventStatus: text(target.eventStatus),
    occurrences: count,
  };
}

/** 任务类型中文名（服务端 `jobType` 枚举 → 用户文案；旧键保留兼容）。 */
const JOB_TYPE_LABELS: Readonly<Record<string, string>> = {
  "clay.generate": "模型生成",
  "model.generate": "模型生成",
  "clay.render": "模型渲染",
  "model.render": "模型渲染",
  "clay.review": "质量检查",
  "model.review": "质量检查",
  "clay.draft": "写入模型",
  "model.draft": "写入模型",
  "clay.author-check": "模型自检",
};

/** 任务类型文案；未知类型给中性「后台任务」，不直出英文枚举。 */
export function jobTypeLabel(jobType: string | null): string {
  if (jobType === null) return "后台任务";
  return JOB_TYPE_LABELS[jobType] ?? "后台任务";
}

/**
 * 通知标题（用户可扫读的「对象 + 结果」）。
 *
 * 后端标题只有状态（任务失败/任务已完成）；有对象名时由前端拼成
 * 「玻璃金字塔 · 生成失败」，meta 再给「模型生成 · 时间」，两者不重复同一行。
 */
export function notificationDisplayTitle(notification: Notification): string {
  const job = jobNotificationTarget(notification);
  if (job === null) return notification.title;
  // 优先用服务端事件状态（不解析标题）；旧通知无该字段时再按文案语义降级。
  const fallbackText = `${notification.title} ${notification.body ?? ""}`;
  const result =
    job.eventStatus === "dead"
      ? "生成失败"
      : job.eventStatus === "done"
        ? "已生成"
        : job.eventStatus === "canceled"
          ? "已取消"
          : /失败|未完成|出错/u.test(fallbackText)
            ? "生成失败"
            : /完成|已生成|已发布|处理完/u.test(fallbackText)
              ? "已生成"
              : null;
  if (job.objectName !== null && result !== null) return `${job.objectName} · ${result}`;
  if (job.objectName !== null) return `${job.objectName} · ${notification.title}`;
  return notification.title;
}

/** 通知图标：任务通知用立方体表达「模型任务」，其余沿用类型图标。 */
export function notificationDisplayIcon(notification: Notification): IconName {
  if (jobNotificationTarget(notification) !== null) return "cube";
  return notificationIconName(notification.kind);
}

/** 通知分类（用于行内徽标与说明）。 */
export function notificationCategory(notification: Notification): NotificationCategory {
  if (notification.kind !== "system") return "reminder";
  const event = systemEventType(notification);
  if (event === "family_join" || event === "role_change") return "family";
  if (event === "task_done" || event === "task_failed") return "task";
  return "system";
}

/** 通知分类文案。 */
export function notificationCategoryLabel(category: NotificationCategory): string {
  switch (category) {
    case "reminder":
      return "提醒";
    case "task":
      return "任务";
    case "family":
      return "家庭事件";
    case "system":
      return "系统";
  }
}

/** 按个人静音偏好过滤展示列表（只影响本人视图，不改服务端计数与家庭规则）。 */
export function filterMuted<T extends { kind: NotificationKind }>(
  notifications: readonly T[],
  mutedKinds: readonly NotificationKind[],
): T[] {
  if (mutedKinds.length === 0) return [...notifications];
  return notifications.filter((notification) => !mutedKinds.includes(notification.kind));
}

/** 切换某类通知的静音状态（保持原顺序，去重）。 */
export function toggleMutedKind(
  mutedKinds: readonly MutableNotificationKind[],
  kind: MutableNotificationKind,
): MutableNotificationKind[] {
  return mutedKinds.includes(kind)
    ? mutedKinds.filter((entry) => entry !== kind)
    : [...mutedKinds, kind];
}

/** 个人静音可配置的类型（与共享契约 `notificationPrefs.mutedKinds` 枚举一致）。 */
export const MUTABLE_NOTIFICATION_KINDS: readonly MutableNotificationKind[] = [
  "low_stock",
  "expiring",
  "expired",
  "inbox",
  "system",
];

/** 静音项的说明文案（区分「不展示」与家庭规则「不生成」）。 */
export function mutedKindDescription(kind: MutableNotificationKind): string {
  switch (kind) {
    case "low_stock":
      return "库存低于阈值时不在这里展示，家庭规则不变。";
    case "expiring":
      return "临期提醒不在这里展示，家庭规则不变。";
    case "expired":
      return "过期提醒不在这里展示，家庭规则不变。";
    case "inbox":
      return "待归位提醒不在这里展示，家庭规则不变。";
    case "system":
      return "任务完成/失败与家人加入等系统事件不在这里展示。";
    default:
      return "该类提醒不在这里展示。";
  }
}

/** 通知类型中文名。 */
const KIND_LABELS: Readonly<Record<NotificationKind, string>> = {
  low_stock: "低库存",
  expiring: "临期",
  expired: "已过期",
  inbox: "待归位",
  system: "系统",
  borrow_due: "借用到期",
  seasonal: "换季",
};

/** 通知状态中文名。 */
const STATE_LABELS: Readonly<Record<NotificationState, string>> = {
  unread: "未读",
  read: "已读",
  dismissed: "已忽略",
  handled: "已处理",
};

/** 提醒类型中文名。 */
const REMINDER_LABELS: Readonly<Record<ReminderType, string>> = {
  low_stock: "低库存提醒",
  expiring: "临期提醒",
  expired: "过期提醒",
  inbox: "待归位提醒",
  borrow_due: "借用到期提醒",
  seasonal: "换季提醒",
};

/** 通知类型文案。 */
export function notificationKindLabel(kind: NotificationKind): string {
  return KIND_LABELS[kind];
}

/** 通知状态文案。 */
export function notificationStateLabel(state: NotificationState): string {
  return STATE_LABELS[state];
}

/** 提醒类型文案。 */
export function reminderTypeLabel(type: ReminderType): string {
  return REMINDER_LABELS[type];
}

/** 通知列表行色调：低库存/临期用警示色，其余中性。 */
export function notificationTone(kind: NotificationKind): "warning" | "neutral" {
  return kind === "low_stock" || kind === "expiring" || kind === "expired" ? "warning" : "neutral";
}

/**
 * 目标深链：物品/柜体/房间/后台任务有可跳转页面；未知目标不伪造链接。
 *
 * 后台任务（模型生成/渲染等）没有独立详情页，统一落到模型库任务页签，
 * 失败任务在那里有重试/修改后重试/诊断入口。
 */
export function notificationTargetPath(notification: Notification): string | null {
  const { type, id } = notification.target;
  if (!type || !id) return null;
  if (type === "item") return `/items/${encodeURIComponent(id)}`;
  if (type === "cabinet") return `/cabinets/${encodeURIComponent(id)}`;
  if (type === "room") return `/spaces?room=${encodeURIComponent(id)}`;
  if (type === "job") {
    // 有 runId 才能打开具体 Run 处理层（jobId ≠ runId）；没有时带 jobId 到任务页，
    // 由任务页反查 Run 后打开（旧通知/契约升级前的兼容路径）。
    const job = jobNotificationTarget(notification);
    if (job?.runId !== null && job?.runId !== undefined) {
      return `/models?tab=jobs&run=${encodeURIComponent(job.runId)}`;
    }
    return `/models?tab=jobs&job=${encodeURIComponent(id)}`;
  }
  return null;
}

/** 通知是否还能执行「已读/忽略」。 */
export function canMarkRead(notification: Notification): boolean {
  return notification.state === "unread";
}

/** 通知是否还能执行「忽略」。 */
export function canDismiss(notification: Notification): boolean {
  return notification.state !== "dismissed" && notification.state !== "handled";
}

/**
 * 通知时间展示：家庭时区下的相对时间（刚刚 / N 分钟前 / 今天 HH:mm / 昨天 / 月日）。
 *
 * 统一走 `lib/datetime`，不再按页面自拼月日时:分：列表里「1/4 08:00」既不可比，
 * 也与家庭/物品页的格式不一致。非法时间回退原始值，便于发现坏数据而不是显示「刚刚」。
 */
export function notificationTimeText(iso: string, timezone?: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return formatRelativeTime(iso, timezone ? { timeZone: timezone } : {});
}

/**
 * 通知行 meta：只保留两项（类型 + 相对时间）。
 *
 * 未读/已读由行状态与未读强调条表达，不占 meta；已处理/已忽略用状态替代类型，
 * 避免出现「已忽略 · 已处理 · 阅读状态 · 类型 · 时间」五段技术信息。
 */
export function notificationMetaText(notification: Notification, timezone?: string): string {
  const time = notificationTimeText(notification.createdAt, timezone);
  if (notification.state === "handled" || notification.state === "dismissed") {
    return `${notificationStateLabel(notification.state)} · ${time}`;
  }
  const job = jobNotificationTarget(notification);
  if (job !== null) return `${jobTypeLabel(job.jobType)} · ${time}`;
  const event = systemEventType(notification);
  if (event !== null) return `${systemEventLabel(event)} · ${time}`;
  return `${notificationKindLabel(notification.kind)} · ${time}`;
}

/** 提醒规则的一句话说明（阈值由家庭设置决定，不在本页重复维护）。 */
export function reminderDescription(type: ReminderType): string {
  switch (type) {
    case "low_stock":
      return "库存低于阈值时生成提醒，阈值见家庭设置。";
    case "expiring":
      return "物品接近有效期时生成提醒。";
    case "expired":
      return "物品已过有效期时生成提醒。";
    case "inbox":
      return "有物品或收纳盒没有位置时生成提醒。";
    case "borrow_due":
      return "借出物品到期时生成提醒（首版不产生）。";
    case "seasonal":
      return "换季时生成整理提示（首版不产生）。";
  }
}

/** 提醒规则开关属于家庭管理员；成员可查看但不能修改。 */
export function canManageReminders(session: SessionSnapshot | null): boolean {
  return session?.family != null && can(session, "admin");
}

/** 提醒规则是否由服务端标记为可编辑（P1 类型只读展示）。 */
export function reminderEditable(reminder: Reminder): boolean {
  return reminder.type !== "borrow_due" && reminder.type !== "seasonal";
}

/** 写失败可读原因；409 单独提示重新加载。 */
export function describeNotifyError(error: unknown): { text: string; conflict: boolean } {
  if (isAppError(error)) {
    const appError = error as AppError;
    if (appError.status === 409) {
      return { text: "提醒状态已被其他成员更新，已重新加载最新状态。", conflict: true };
    }
    if (appError.status === 403) {
      return { text: "只有家庭管理员可以修改提醒规则。", conflict: false };
    }
    if (appError.status === 404) {
      return { text: "这条提醒已经不存在了，刷新后重试。", conflict: false };
    }
    return { text: appError.title || "操作失败，请稍后重试。", conflict: false };
  }
  if (error instanceof Error && error.message) {
    return { text: error.message, conflict: false };
  }
  return { text: "操作失败，请稍后重试。", conflict: false };
}

/**
 * 面板预览的同对象折叠：同一个模型/任务的多条未读只保留最新一条，并给出条数。
 *
 * 这是 UI 侧降级方案：服务端若投影 `target.modelId`/`occurrences`，折叠按对象与
 * 服务端次数；否则只按预览窗口内的 runId/jobId 折叠，不跨窗口伪造全量计数。
 *
 * @param notifications 预览窗口内的通知（已按服务端倒序）。
 * @returns 折叠后的通知与每组条数；顺序保持首次出现位置。
 */
export function groupTaskNotifications(
  notifications: readonly Notification[],
): { notification: Notification; count: number }[] {
  const groups: { notification: Notification; count: number }[] = [];
  const index = new Map<string, number>();
  for (const notification of notifications) {
    const job = jobNotificationTarget(notification);
    if (job === null) {
      groups.push({ notification, count: 1 });
      continue;
    }
    const key = job.modelId ?? job.runId ?? job.jobId;
    const existing = index.get(key);
    if (existing === undefined) {
      index.set(key, groups.length);
      groups.push({ notification, count: job.occurrences ?? 1 });
      continue;
    }
    // 服务端倒序：先出现的是最新状态；只累加窗口内的条数（不覆盖服务端 occurrences）。
    const group = groups[existing]!;
    group.count = Math.max(group.count + 1, job.occurrences ?? 1);
  }
  return groups;
}
