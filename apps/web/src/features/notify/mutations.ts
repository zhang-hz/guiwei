/**
 * 提醒中心写操作：已读 / 忽略 / 全部已读 / 全部清空 / 提醒规则开关 / 个人静音偏好。
 *
 * 约束：通知是成员级动作，不改家庭级读；提醒规则属于家庭管理员；个人静音只影响本人视图。
 * 成功后失效通知族与首页未读徽标，页面不手工清缓存。
 */
import { useMutation, useQueryClient, type UseMutationResult } from "@tanstack/react-query";
import type {
  ClearNotificationsResponse,
  NotificationResponse,
  PreferencesResponse,
  ReadAllResponse,
  ReminderPatchRequest,
  ReminderResponse,
} from "@guiwei/shared";

import { QK } from "../../data/query/query-keys";
import { useDataSource } from "../../data/datasource/context";
import type { AppError } from "../../data/http/app-error";
import { invalidateNotifyWrite } from "../../data/query/invalidation";
import type { MutableNotificationKind } from "./model";

/** 标记单条通知已读。 */
export function useMarkNotificationReadMutation(): UseMutationResult<
  NotificationResponse,
  AppError,
  string
> {
  const dataSource = useDataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (notificationId) => (await dataSource.notify.markRead(notificationId)).data,
    onSuccess: () => {
      void invalidateNotifyWrite(queryClient);
    },
  });
}

/** 忽略单条通知（进入免打扰窗口，不再作为未读）。 */
export function useDismissNotificationMutation(): UseMutationResult<
  NotificationResponse,
  AppError,
  string
> {
  const dataSource = useDataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (notificationId) => (await dataSource.notify.dismiss(notificationId)).data,
    onSuccess: () => {
      void invalidateNotifyWrite(queryClient);
    },
  });
}

/** 全部已读。 */
export function useMarkAllNotificationsReadMutation(): UseMutationResult<
  ReadAllResponse,
  AppError,
  void
> {
  const dataSource = useDataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () => (await dataSource.notify.markAllRead()).data,
    onSuccess: () => {
      void invalidateNotifyWrite(queryClient);
    },
  });
}

/**
 * 全部清空（删除当前家庭中本人可见的通知）。
 *
 * @remarks 成功后失效通知族与首页未读徽标：列表、未读计数与徽标立即回到空态；
 * 服务端返回 `deleted`（重复清空为 0），页面据此给一句事实反馈，不伪造成功。
 */
export function useClearNotificationsMutation(): UseMutationResult<
  ClearNotificationsResponse,
  AppError,
  void
> {
  const dataSource = useDataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () => (await dataSource.notify.clearAll()).data,
    onSuccess: () => {
      void invalidateNotifyWrite(queryClient);
    },
  });
}

/** 提醒规则开关（家庭管理员）。 */
export function usePatchReminderMutation(): UseMutationResult<
  ReminderResponse,
  AppError,
  { reminderId: string; input: ReminderPatchRequest }
> {
  const dataSource = useDataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ reminderId, input }) =>
      (await dataSource.notify.patchReminder(reminderId, input)).data,
    onSuccess: () => {
      void invalidateNotifyWrite(queryClient);
    },
  });
}

/**
 * 个人静音偏好（`PATCH /me/preferences { notificationPrefs.mutedKinds }`）。
 *
 * 只改本人展示；返回完整偏好后写入缓存，并失效通知列表让服务端过滤口径生效。
 */
export function usePatchNotificationPrefsMutation(): UseMutationResult<
  PreferencesResponse,
  AppError,
  MutableNotificationKind[]
> {
  const dataSource = useDataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (mutedKinds) =>
      (await dataSource.family.patchPreferences({ notificationPrefs: { mutedKinds } })).data,
    onSuccess: (response) => {
      queryClient.setQueryData(QK.me.preferences, response);
      void queryClient.invalidateQueries({ queryKey: QK.notify.all });
    },
  });
}
