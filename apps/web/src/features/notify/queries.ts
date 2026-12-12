/**
 * 提醒中心查询：通知游标分页（状态 + 类型筛选）、提醒规则、个人偏好。
 *
 * 约束：页面只经本模块读取；筛选条件进入查询键，切换「全部/未读」或类型不会串缓存。
 * 个人偏好在 `QK.me.preferences` 下，与家庭页共享同一份缓存。
 */
import { useInfiniteQuery } from "@tanstack/react-query";
import type {
  NotificationListResponse,
  PreferencesResponse,
  ReminderListResponse,
} from "@guiwei/shared";

import { QK, STALE_TIMES, useReadQuery } from "../../data/index";
import { useDataSource } from "../../data/datasource/context";
import type { NotificationFilter, NotificationKindFilter } from "./model";

/** 通知面板一次最多展示的最近条数（打开后可直接处理，更多去通知中心）。 */
export const NOTIFICATION_PREVIEW_LIMIT = 6;

/** 通知列表（游标分页）；`unreadCount` 取首页响应，未读徽标不受分页影响。 */
export function useNotificationsQuery(
  filter: NotificationFilter,
  kind: NotificationKindFilter = "all",
) {
  const dataSource = useDataSource();
  const state = filter === "unread" ? "unread" : undefined;
  return useInfiniteQuery({
    queryKey: [...QK.notify.list({ filter, kind }), "infinite"],
    initialPageParam: null as string | null,
    staleTime: STALE_TIMES.notify,
    queryFn: async ({ pageParam, signal }) => {
      const result = await dataSource.notify.list(
        {
          limit: 20,
          ...(state ? { state } : {}),
          ...(kind !== "all" ? { kind } : {}),
          ...(pageParam ? { cursor: pageParam } : {}),
        },
        { signal },
      );
      return result.data as NotificationListResponse;
    },
    getNextPageParam: (lastPage) => (lastPage.hasMore ? lastPage.nextCursor : undefined),
  });
}

/**
 * 通知面板预览（最近 N 条）：只服务页头铃铛的面板，不替代通知中心分页列表。
 *
 * @param enabled 面板打开时才请求；关闭面板不占用通知查询带宽。
 * @returns 最近通知（含 `unreadCount`，但徽标唯一计数源仍是首页聚合）。
 */
export function useNotificationPreviewQuery(enabled = true) {
  return useReadQuery<NotificationListResponse>(
    QK.notify.list({ surface: "bell-panel" }),
    (dataSource, options) => dataSource.notify.list({ limit: NOTIFICATION_PREVIEW_LIMIT }, options),
    { staleTime: STALE_TIMES.notify, enabled },
  );
}

/** 提醒规则列表（家庭级；成员可读）。 */
export function useRemindersQuery() {
  return useReadQuery<ReminderListResponse>(
    QK.notify.reminders,
    (dataSource, options) => dataSource.notify.listReminders(options),
    { staleTime: STALE_TIMES.notify },
  );
}

/**
 * 个人偏好（通知静音类型；成员级，按 `QK.me.preferences` 缓存）。
 *
 * @param enabled 面板按需请求；页面打开时保持默认 true。
 */
export function usePreferencesQuery(enabled = true) {
  return useReadQuery<PreferencesResponse>(
    QK.me.preferences,
    (dataSource, options) => dataSource.family.getPreferences(options),
    { staleTime: STALE_TIMES.family, enabled },
  );
}
