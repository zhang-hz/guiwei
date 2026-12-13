/**
 * DEV 预览通知与提醒规则夹具（仅 DEV）。
 *
 * 用途：`/notifications` 与首页提醒卡在没有后端时也能验证列表、未读徽标、
 * 已读/忽略/全部已读、提醒规则开关与七态。
 *
 * 边界：状态只存在内存；`dismissed` 只改展示状态，不模拟免打扰窗口与后续扫描。
 */
import {
  ClearNotificationsResponse,
  NotificationListResponse,
  NotificationResponse,
  ReadAllResponse,
  ReminderListResponse,
  ReminderResponse,
  type Notification,
  type NotificationsQuery,
  type Reminder,
} from "@guiwei/shared";

import { AppError } from "../../http/app-error";
import type { NotifyApi } from "../types";

/** 相对当前时间的时间戳：让预览里的相对时间（刚刚/N 分钟前/今天/昨天）真实可读。 */
function minutesAgo(minutes: number): string {
  return new Date(Date.now() - minutes * 60_000).toISOString();
}

/** 预览通知的创建时间：从「4 分钟前」到「6 天前」覆盖相对时间各档。 */
const NOTIFICATION_TIME = minutesAgo(4);
const READ_TIME = minutesAgo(3);
const REMINDER_TIME = minutesAgo(60 * 24 * 10);

/** 预览通知列表的开关：`?notifications=empty|error` 用于七态截图与人工验证。 */
function notificationMode(): string | null {
  if (typeof window === "undefined") return null;
  return new URLSearchParams(window.location.search).get("notifications");
}

/** 创建预览通知端口。 */
export function createPreviewNotifyApi(): Pick<
  NotifyApi,
  "list" | "markRead" | "dismiss" | "markAllRead" | "clearAll" | "listReminders" | "patchReminder"
> {
  const notifications: Notification[] = [
    {
      id: "notify-preview-inbox",
      kind: "inbox",
      title: "有 2 件物品待归位",
      body: "护照与旅行充电器还没有指定位置",
      state: "unread",
      target: { type: "item", id: "item-preview-passport" },
      createdAt: NOTIFICATION_TIME,
      readAt: null,
    },
    {
      id: "notify-preview-low",
      kind: "low_stock",
      title: "露营头灯库存偏低",
      body: "只剩 3 节，低于阈值 4 节",
      state: "unread",
      target: { type: "item", id: "item-preview-camping" },
      createdAt: minutesAgo(35),
      readAt: null,
    },
    {
      id: "notify-preview-expiring",
      kind: "expiring",
      title: "1 件物品临近有效期",
      body: "电池将在 14 天后过期",
      state: "read",
      target: { type: "item", id: "item-preview-camping" },
      createdAt: minutesAgo(60 * 3),
      readAt: READ_TIME,
    },
    {
      id: "notify-preview-task-done",
      kind: "system",
      title: "模型生成完成",
      body: "「露营头灯」的 3D 模型已生成，可以预览并绑定。",
      state: "read",
      target: { type: "item", id: "item-preview-camping" },
      createdAt: minutesAgo(60 * 26),
      readAt: READ_TIME,
    },
    {
      id: "notify-preview-task-failed",
      kind: "system",
      title: "导出任务失败",
      body: "家庭数据导出未完成，稍后会自动重试。",
      state: "unread",
      target: { type: null, id: null },
      createdAt: minutesAgo(60 * 50),
      readAt: null,
    },
    {
      id: "notify-preview-family-join",
      kind: "system",
      title: "家人已加入",
      body: "「小满」接受了邀请，现在是家庭的只读成员。",
      state: "unread",
      target: { type: null, id: null },
      createdAt: minutesAgo(60 * 24 * 4),
      readAt: null,
    },
    {
      id: "notify-preview-role-change",
      kind: "system",
      title: "成员角色已变更",
      body: "「林太」从只读成员调整为管理员。",
      state: "read",
      target: { type: null, id: null },
      createdAt: minutesAgo(60 * 24 * 6),
      readAt: READ_TIME,
    },
  ];

  const reminders: Reminder[] = [
    {
      id: "reminder-low-stock",
      type: "low_stock",
      enabled: true,
      lastRunAt: minutesAgo(60),
      nextRunAt: new Date(Date.now() + 60 * 60_000).toISOString(),
      updatedAt: REMINDER_TIME,
    },
    {
      id: "reminder-inbox",
      type: "inbox",
      enabled: true,
      lastRunAt: minutesAgo(60),
      nextRunAt: new Date(Date.now() + 60 * 60_000).toISOString(),
      updatedAt: REMINDER_TIME,
    },
    {
      id: "reminder-expiring",
      type: "expiring",
      enabled: false,
      lastRunAt: null,
      nextRunAt: null,
      updatedAt: REMINDER_TIME,
    },
  ];

  const unreadCount = (): number =>
    notifications.filter((notification) => notification.state === "unread").length;

  const requireNotification = (id: string): Notification => {
    const found = notifications.find((notification) => notification.id === id);
    if (!found) {
      throw new Error(`通知 ${id} 不存在`);
    }
    return found;
  };

  return {
    async list(query?: NotificationsQuery) {
      const mode = notificationMode();
      if (mode === "error") {
        throw new AppError({
          code: "INTERNAL",
          status: 500,
          title: "提醒暂时取不到",
          detail: "预览：用 ?notifications=error 模拟读取失败。",
        });
      }
      if (mode === "empty") {
        return {
          data: NotificationListResponse.parse({
            items: [],
            nextCursor: null,
            hasMore: false,
            unreadCount: 0,
          }),
          etag: null,
          notModified: false as const,
        };
      }
      const filtered = notifications.filter((notification) => {
        if (query?.state && notification.state !== query.state) return false;
        if (query?.kind && notification.kind !== query.kind) return false;
        return true;
      });
      return {
        data: NotificationListResponse.parse({
          items: filtered,
          nextCursor: null,
          hasMore: false,
          unreadCount: unreadCount(),
        }),
        etag: null,
        notModified: false as const,
      };
    },

    async markRead(notificationId) {
      const notification = requireNotification(notificationId);
      notification.state = "read";
      notification.readAt = READ_TIME;
      return {
        data: NotificationResponse.parse({ notification }),
        etag: null,
        replayed: false,
      };
    },

    async dismiss(notificationId) {
      const notification = requireNotification(notificationId);
      notification.state = "dismissed";
      return {
        data: NotificationResponse.parse({ notification }),
        etag: null,
        replayed: false,
      };
    },

    async markAllRead() {
      let updated = 0;
      for (const notification of notifications) {
        if (notification.state === "unread") {
          notification.state = "read";
          notification.readAt = READ_TIME;
          updated += 1;
        }
      }
      return { data: ReadAllResponse.parse({ updated }), etag: null, replayed: false };
    },

    async clearAll() {
      const deleted = notifications.length;
      notifications.splice(0, notifications.length);
      return {
        data: ClearNotificationsResponse.parse({ deleted }),
        etag: null,
        replayed: false,
      };
    },

    async listReminders() {
      return {
        data: ReminderListResponse.parse({ items: reminders }),
        etag: null,
        notModified: false as const,
      };
    },

    async patchReminder(reminderId, input) {
      const reminder = reminders.find((entry) => entry.id === reminderId);
      if (!reminder) throw new Error(`提醒 ${reminderId} 不存在`);
      if (input.enabled !== undefined) reminder.enabled = input.enabled;
      reminder.updatedAt = READ_TIME;
      return {
        data: ReminderResponse.parse({ reminder }),
        etag: null,
        replayed: false,
      };
    },
  };
}
