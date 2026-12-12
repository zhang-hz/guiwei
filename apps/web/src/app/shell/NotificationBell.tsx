/**
 * 壳层通知入口适配器：把通知数据与写命令注入共享布局组件 `components/layout/NotificationBell`。
 *
 * 职责：
 * - 用首页聚合的未读数驱动 badge（唯一计数源；头像不再显示未读 badge）；
 * - 面板打开时才读取最近通知与个人静音偏好，按类型映射为文案/图标/目标深链；
 * - 单条打开 → 标记已读（在线时）→ 关闭面板 → 进入目标页或通知中心；
 * - 全部已读 / 全部清空（二次确认由共享面板组件持有）/ 重试 / 免打扰入口 / 查看全部。
 *
 * 边界：不渲染通知中心页面内容；不新增第二套未读计数；不自动弹面板；
 * 写失败用轻提示说明，面板保留原因与重试，不关闭。
 *
 * 依赖方向：app/shell → features/notify + platform 导航 + components/layout；
 * 不反向被组件层依赖。
 */
import { useMemo, useState } from "react";
import type { NotificationKind } from "@guiwei/shared";

import { isAppError } from "../../data/http/app-error";
import { useSession } from "../providers/SessionProvider";
import { useToast } from "../providers/ToastProvider";
import {
  NotificationBell as NotificationBellView,
  type NotificationPanelState,
  type NotificationPreviewItem,
} from "../../components/layout";
import { useOnlineStatus } from "../../lib/use-online-status";
import { usePlatform } from "../../platform/PlatformContext";
import { usePlatformNavigate } from "../../platform/usePlatformNavigate";
import {
  filterMuted,
  groupTaskNotifications,
  notificationDisplayIcon,
  notificationDisplayTitle,
  notificationMetaText,
  notificationTargetPath,
} from "../../features/notify/model";
import {
  useClearNotificationsMutation,
  useMarkAllNotificationsReadMutation,
  useMarkNotificationReadMutation,
} from "../../features/notify/mutations";
import {
  NOTIFICATION_PREVIEW_LIMIT,
  useNotificationPreviewQuery,
  usePreferencesQuery,
} from "../../features/notify/queries";

/** 偏好未加载时的空静音集合（稳定引用，避免 useMemo 每次重算）。 */
const NO_MUTED_KINDS: readonly NotificationKind[] = [];

/** 壳层通知入口：首页页头渲染；未读数由页面从首页聚合传入。 */
export function NotificationBell({ unread }: { unread: number }) {
  const navigate = usePlatformNavigate();
  const { isPhone } = usePlatform();
  const { session } = useSession();
  const { show } = useToast();
  const online = useOnlineStatus();
  const [open, setOpen] = useState(false);
  const preview = useNotificationPreviewQuery(open);
  const preferences = usePreferencesQuery(open);
  const markRead = useMarkNotificationReadMutation();
  const markAllRead = useMarkAllNotificationsReadMutation();
  const clearNotifications = useClearNotificationsMutation();
  const timezone = session?.user.timezone;

  // 写失败/成功的持久通道在面板内（行内 banner），不用全局 Toast 压在 Sheet/浮层上。
  const [writeError, setWriteError] = useState<string | null>(null);
  const [writeNotice, setWriteNotice] = useState<string | null>(null);
  // 清空失败只回填给确认层（内联、可重试）；不复用面板 banner，避免「重试」连到别的写操作。
  const [clearError, setClearError] = useState<string | null>(null);
  const notifications = preview.data?.items ?? [];
  const mutedKinds = preferences.data?.preferences.notificationPrefs.mutedKinds ?? NO_MUTED_KINDS;
  const visible = useMemo(
    () => filterMuted(notifications, mutedKinds).slice(0, NOTIFICATION_PREVIEW_LIMIT),
    [notifications, mutedKinds],
  );
  // 同对象任务通知折叠为一条（最新状态 + 条数），避免“重试一次多一条”把面板刷满。
  const grouped = useMemo(() => groupTaskNotifications(visible), [visible]);
  const items: NotificationPreviewItem[] = useMemo(
    () =>
      grouped.map(({ notification, count }) => {
        const action = undefined;
        return {
          id: notification.id,
          title: notificationDisplayTitle(notification),
          meta: notificationMetaText(notification, timezone),
          icon: notificationDisplayIcon(notification),
          unread: notification.state === "unread",
          count,
          action,
        };
      }),
    [grouped, online, timezone, show],
  );
  const mutedCount = notifications.length - visible.length;

  const state: NotificationPanelState = !online
    ? "offline"
    : preview.isPending
      ? "loading"
      : preview.isError
        ? "error"
        : items.length === 0
          ? "empty"
          : "ready";

  const close = () => {
    setOpen(false);
    setWriteError(null);
    setWriteNotice(null);
  };
  // 通过 Sheet/浮层自身的关闭路径（遮罩、Esc、关闭钮）收起时同样清掉行内反馈。
  const handleOpenChange = (next: boolean) => {
    setOpen(next);
    if (!next) {
      setWriteError(null);
      setWriteNotice(null);
    }
  };

  const openItem = (item: NotificationPreviewItem) => {
    const notification = notifications.find((entry) => entry.id === item.id);
    close();
    if (notification !== undefined && notification.state === "unread" && online) {
      markRead.mutate(notification.id, {
        onError: () => show("没有标记成功，稍后可在通知中心处理。", { tone: "error" }),
      });
    }
    const target = notification ? notificationTargetPath(notification) : null;
    navigate(target ?? "/notifications");
  };

  const markEverything = () => {
    setWriteError(null);
    markAllRead.mutate(undefined, {
      onSuccess: (result) => {
        setWriteError(null);
        setWriteNotice(
          result.updated > 0 ? `已将 ${result.updated} 条提醒标为已读。` : "没有未读提醒。",
        );
      },
      onError: () => {
        setWriteNotice(null);
        setWriteError("没有标记成功，提示还在，可以重试。");
      },
    });
  };

  const clearEverything = async () => {
    setClearError(null);
    setWriteError(null);
    setWriteNotice(null);
    try {
      const result = await clearNotifications.mutateAsync();
      setWriteNotice(result.deleted > 0 ? `已清空 ${result.deleted} 条提醒。` : "没有可清空的提醒。");
    } catch (error) {
      setClearError(isAppError(error) ? error.title : "没有清空成功，通知还在，可以重试。");
      // 重新抛出交给确认层：失败时保持打开并内联原因，避免用户以为已删除。
      throw error;
    }
  };

  const openPreferences = () => {
    close();
    navigate("/notifications?prefs=1");
  };

  return (
    <NotificationBellView
      unread={unread}
      items={items}
      state={state}
      errorText={preview.isError ? "提醒暂时取不到，稍后重试。" : undefined}
      mutedCount={mutedCount}
      previewLimit={NOTIFICATION_PREVIEW_LIMIT}
      writeError={writeError}
      writeNotice={writeNotice}
      onRetryWrite={markEverything}
      busy={markRead.isPending || markAllRead.isPending || clearNotifications.isPending}
      online={online}
      surface={isPhone ? "sheet" : "popover"}
      open={open}
      onOpenChange={handleOpenChange}
      onOpenItem={openItem}
      onMarkAllRead={markEverything}
      onClearAll={clearEverything}
      clearError={clearError}
      onViewAll={() => {
        close();
        navigate("/notifications");
      }}
      onOpenPreferences={openPreferences}
      onRetry={() => {
        void preview.refetch();
        void preferences.refetch();
      }}
      testId="notification-bell"
    />
  );
}
