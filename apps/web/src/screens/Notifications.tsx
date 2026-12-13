/**
 * 提醒中心 `/notifications`（真实数据版）。
 *
 * 数据流：`GET /notify/notifications`（游标 + 状态/类型筛选）、`GET /notify/reminders`、
 * `GET /me/preferences`（个人静音）；已读/忽略/全部已读/全部清空/提醒规则/静音偏好经
 * `features/notify/mutations`，成功后按失效矩阵刷新。
 *
 * 行交互：整行点击打开提醒目标；已读/忽略收进行尾 `…` 菜单，避免一行里竖排三个同权动作。
 * meta 只保留「类型 + 相对时间」，未读由左侧强调条表达。
 *
 * 清空：不可逆动作走共享 `ConfirmDialog`（默认焦点在取消），成功后失效通知族与首页徽标，
 * 列表/未读计数/徽标立即回到空态；失败留在页内 inline 反馈，不弹阻塞 Toast。
 *
 * 七态：loading / ready / empty / error / offline-readonly / permission-denied / conflict。
 * 权限：所有成员可读；提醒规则开关仅家庭管理员可改，其余成员看到禁用原因；
 * 个人静音偏好属于成员本人，viewer 也可修改。
 */
import { useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";

import { useSession } from "../app/providers/SessionProvider";
import { PageState } from "../app/states/PageState";
import { ListRow } from "../components/layout/ListRow";
import { ReminderRow } from "../components/layout/ReminderRow";
import { ScreenScaffold } from "../components/layout/ScreenScaffold";
import { Toolbar } from "../components/layout/Toolbar";
import { ChipsScroller } from "../components/layout/ChipsScroller";
import { Segmented } from "../components/layout/Segmented";
import { Switch } from "../components/Overlays";
import { SectionHeader, Stack } from "../components/layout";
import { ConfirmDialog } from "../components/layout/ConfirmDialog";
import { NotifyRowActions } from "../components/screens/NotifyRowActions";
import { Button } from "../components/ui";
import { LinkButton } from "../components/ui/LinkButton";
import { Icon } from "../lib/icons";
import { useOnlineStatus } from "../lib/use-online-status";
import notifyPanels from "../components/screens/NotifyPanels.module.css";
import { usePlatformBack, usePlatformNavigate } from "../platform/usePlatformNavigate";
import { NotificationPreferencesSheet } from "../features/notify/components/NotificationPreferencesSheet";
import {
  NOTIFICATION_KIND_FILTERS,
  canDismiss,
  canManageReminders,
  canMarkRead,
  describeNotifyError,
  filterMuted,
  notificationCategory,
  notificationDisplayIcon,
  notificationDisplayTitle,
  notificationKindLabel,
  notificationMetaText,
  notificationTargetPath,
  notificationTone,
  reminderDescription,
  reminderEditable,
  reminderTypeLabel,
  systemEventLabel,
  systemEventType,
  toggleMutedKind,
  type NotificationFilter,
  type NotificationKindFilter,
  type MutableNotificationKind,
} from "../features/notify/model";
import {
  useClearNotificationsMutation,
  useDismissNotificationMutation,
  useMarkAllNotificationsReadMutation,
  useMarkNotificationReadMutation,
  usePatchNotificationPrefsMutation,
  usePatchReminderMutation,
} from "../features/notify/mutations";
import {
  useNotificationsQuery,
  usePreferencesQuery,
  useRemindersQuery,
} from "../features/notify/queries";
import "../features/notify/notify.css";

/** 页面状态：与 PageState 的七态词汇一致。 */
type NotifyPageState =
  | "loading"
  | "ready"
  | "empty"
  | "error"
  | "offline-readonly"
  | "permission-denied"
  | "conflict";

type Feedback = { tone: "error" | "notice"; text: string };

/** 偏好未加载时的空静音集合（稳定引用，避免 useMemo 每次重算）。 */
const NO_MUTED_KINDS: readonly MutableNotificationKind[] = [];

/** 状态筛选选项（Segmented 的稳定顺序与测试锚点）。 */
const STATUS_FILTERS: readonly { value: NotificationFilter; label: string }[] = [
  { value: "all", label: "全部" },
  { value: "unread", label: "未读" },
];

/** 提醒中心页面。 */
export function NotificationsScreen() {
  const goBack = usePlatformBack("/");
  const navigate = usePlatformNavigate();
  const { session } = useSession();
  const timezone = session?.user.timezone;
  const online = useOnlineStatus();
  const [filter, setFilter] = useState<NotificationFilter>("all");
  const [kindFilter, setKindFilter] = useState<NotificationKindFilter>("all");
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [conflict, setConflict] = useState(false);
  // 清空是不可逆动作：先弹共享确认层，确认前不发起删除请求。
  const [confirmClear, setConfirmClear] = useState(false);
  // 通知面板的「免打扰」入口以 `?prefs=1` 直达偏好 Sheet；页面其余交互不变。
  const [searchParams] = useSearchParams();
  const [preferencesOpen, setPreferencesOpen] = useState(
    () => searchParams.get("prefs") === "1",
  );

  const notifications = useNotificationsQuery(filter, kindFilter);
  const reminders = useRemindersQuery();
  const preferences = usePreferencesQuery();
  const markRead = useMarkNotificationReadMutation();
  const dismiss = useDismissNotificationMutation();
  const markAllRead = useMarkAllNotificationsReadMutation();
  const clearNotifications = useClearNotificationsMutation();
  const patchReminder = usePatchReminderMutation();
  const patchPrefs = usePatchNotificationPrefsMutation();

  const items = useMemo(
    () => notifications.data?.pages.flatMap((page) => page.items) ?? [],
    [notifications.data],
  );
  const unreadCount = notifications.data?.pages[0]?.unreadCount ?? 0;
  const canManage = canManageReminders(session);
  const mutedKinds = preferences.data?.preferences.notificationPrefs.mutedKinds ?? NO_MUTED_KINDS;
  const visibleItems = useMemo(() => filterMuted(items, mutedKinds), [items, mutedKinds]);
  const mutedCount = items.length - visibleItems.length;
  const writeBusy =
    markRead.isPending || dismiss.isPending || markAllRead.isPending || clearNotifications.isPending;
  // 「有通知时」才给清空入口：未读筛选为空但仍有已读/已忽略记录时，切到「全部」即可清空。
  const hasClearableNotifications = items.length > 0 || unreadCount > 0;

  const pageState: NotifyPageState = (() => {
    if (conflict) return "conflict";
    if (session !== null && session.family === null) return "permission-denied";
    if (notifications.isPending && items.length === 0) return "loading";
    if (notifications.isError && items.length === 0) return "error";
    if (!online && items.length === 0) return "error";
    if (items.length === 0) return "empty";
    return "ready";
  })();

  const onWriteError = (error: unknown) => {
    const view = describeNotifyError(error);
    setFeedback({ tone: view.conflict ? "notice" : "error", text: view.text });
    if (view.conflict) {
      setConflict(true);
      void notifications.refetch();
    }
  };

  const markOne = (notificationId: string) => {
    setFeedback(null);
    markRead.mutate(notificationId, {
      onError: onWriteError,
      onSuccess: () => setConflict(false),
    });
  };

  const dismissOne = (notificationId: string) => {
    setFeedback(null);
    dismiss.mutate(notificationId, {
      onError: onWriteError,
      onSuccess: () => setConflict(false),
    });
  };

  const markEverything = () => {
    setFeedback(null);
    markAllRead.mutate(undefined, {
      onError: onWriteError,
      onSuccess: (result) => {
        setConflict(false);
        if (result.updated > 0) {
          setFeedback({ tone: "notice", text: `已将 ${result.updated} 条提醒标为已读。` });
        }
      },
    });
  };

  const clearEverything = async () => {
    setFeedback(null);
    try {
      const result = await clearNotifications.mutateAsync();
      setConfirmClear(false);
      setConflict(false);
      setFeedback({
        tone: "notice",
        text: result.deleted > 0 ? `已清空 ${result.deleted} 条提醒。` : "没有可清空的提醒。",
      });
    } catch (error) {
      // 失败内联在页面上，确认层关闭避免两个错误面叠在一起。
      setConfirmClear(false);
      onWriteError(error);
    }
  };

  const toggleReminder = (reminderId: string, enabled: boolean) => {
    setFeedback(null);
    patchReminder.mutate(
      { reminderId, input: { enabled } },
      {
        onError: onWriteError,
        onSuccess: () => setConflict(false),
      },
    );
  };

  const toggleMuted = (kind: MutableNotificationKind) => {
    setFeedback(null);
    const next = toggleMutedKind(mutedKinds, kind);
    const muting = next.includes(kind);
    patchPrefs.mutate(next, {
      onError: onWriteError,
      onSuccess: () => {
        setFeedback({
          tone: "notice",
          text: muting
            ? `已静音「${notificationKindLabel(kind)}」提醒，只影响你看到的提醒。`
            : `已恢复展示「${notificationKindLabel(kind)}」提醒。`,
        });
      },
    });
  };

  const preferenceError = preferences.isError
    ? "提醒偏好暂时取不到，提醒列表仍可正常使用。"
    : null;

  return (
    <ScreenScaffold
      kind="pushed"
      className="notify-screen"
      title="提醒中心"
      subtitle={unreadCount > 0 ? `${unreadCount} 条未读` : "全部已读"}
      onBack={goBack}
      navRight={
        <Button
          variant="ghost"
          size="sm"
          onClick={() => setPreferencesOpen(true)}
          icon="sliders"
          testId="notifications-preferences"
        >
          偏好
        </Button>
      }
      toolbar={
        <Toolbar label="提醒筛选">
          <div className="notify-toolbar" data-testid="notifications-toolbar">
            <Segmented
              options={STATUS_FILTERS.map((option) => ({
                value: option.value,
                label:
                  option.value === "unread" && unreadCount > 0
                    ? `未读 · ${unreadCount}`
                    : option.label,
              }))}
              value={filter}
              onChange={setFilter}
              testIdPrefix="notifications-filter"
              ariaLabel="通知状态筛选"
            />
            <Stack direction="horizontal" gap="tight" align="center">
              <LinkButton
                tone="accent"
                testId="notifications-mark-all"
                disabled={unreadCount === 0 || markAllRead.isPending || !online}
                onClick={markEverything}
              >
                全部已读
              </LinkButton>
              {hasClearableNotifications && (
                <LinkButton
                  tone="danger"
                  testId="notifications-clear"
                  disabled={clearNotifications.isPending || markAllRead.isPending || !online}
                  onClick={() => {
                    setFeedback(null);
                    setConfirmClear(true);
                  }}
                >
                  全部清空
                </LinkButton>
              )}
            </Stack>
          </div>
          <ChipsScroller label="通知类型筛选" testId="notifications-kind-filters">
            {NOTIFICATION_KIND_FILTERS.map((option) => (
              <button
                key={option.id}
                type="button"
                className="chip chip--plain"
                aria-pressed={kindFilter === option.id}
                data-active={kindFilter === option.id ? "1" : undefined}
                data-testid={`notifications-kind-${option.id}`}
                onClick={() => setKindFilter(option.id)}
              >
                {option.label}
              </button>
            ))}
          </ChipsScroller>
        </Toolbar>
      }
      testId="notifications-scaffold"
    >
      <div className="notify-page" data-testid="notifications-screen" data-state={pageState}>
        {!online && pageState !== "error" && (
          <div data-testid="notifications-offline">
            <PageState
              state="offline-readonly"
              title="离线 · 只读"
              description="显示的是上次同步的提醒；恢复网络后才能标为已读或忽略。"
            />
          </div>
        )}

        {mutedCount > 0 && (
          <div className={notifyPanels.banner} data-testid="notifications-muted-note" role="status">
            <Icon name="sliders" size={14} strokeWidth={2} />
            <span>你有 {mutedCount} 条提醒已按个人偏好静音，只影响你看到的提醒。</span>
            <LinkButton
              tone="accent"
              testId="notifications-muted-manage"
              onClick={() => setPreferencesOpen(true)}
            >
              管理偏好
            </LinkButton>
          </div>
        )}

        {feedback && (
          <div
            className={`inline-feedback inline-feedback--${feedback.tone}`}
            role={feedback.tone === "error" ? "alert" : "status"}
            data-testid="notifications-feedback"
            data-tone={feedback.tone}
          >
            <Icon name={feedback.tone === "error" ? "shield" : "check"} size={14} strokeWidth={2} />
            <span>{feedback.text}</span>
            {conflict && (
              <LinkButton
                tone="accent"
                testId="notifications-reload"
                onClick={() => {
                  setConflict(false);
                  setFeedback(null);
                  void notifications.refetch();
                  void reminders.refetch();
                }}
              >
                重新加载
              </LinkButton>
            )}
          </div>
        )}

        {pageState === "loading" && <PageState state="loading" silent />}

        {pageState === "error" && (
          <PageState
            state="error"
            error={notifications.error ?? reminders.error ?? undefined}
            title={online ? undefined : "当前离线，且没有可用内容"}
            actionLabel="重试"
            onAction={() => {
              void notifications.refetch();
              void reminders.refetch();
            }}
          />
        )}

        {pageState === "empty" && (
          <PageState
            state="empty"
            title={filter === "unread" ? "没有未读提醒" : "还没有提醒"}
            description={
              filter === "unread"
                ? "未读提醒都处理完了，切换到「全部」可以回看历史。"
                : "低库存、临期、待归位或系统事件出现时会自动提醒你。"
            }
            actionLabel={filter === "unread" ? "查看全部" : "回到首页"}
            onAction={() => {
              if (filter === "unread") setFilter("all");
              else goBack();
            }}
          />
        )}

        {pageState === "permission-denied" && (
          <PageState
            state="permission-denied"
            title="当前账号还没有加入家庭"
            description="加入家庭后才能查看提醒。"
            actionLabel="回到首页"
            onAction={goBack}
          />
        )}

        {pageState !== "loading" && pageState !== "error" && pageState !== "empty" && (
          <div className="notify-body">
            {feedback === null && conflict && (
              <PageState
                state="conflict"
                title="提醒状态已被其他成员更新"
                description="已显示最新状态；如需重新读取，点下方重试。"
                actionLabel="重新加载"
                onAction={() => {
                  setConflict(false);
                  void notifications.refetch();
                  void reminders.refetch();
                }}
              />
            )}
            {visibleItems.length === 0 ? (
              <div data-testid="notifications-muted-empty">
                <PageState
                  state="empty"
                  title="当前筛选下都是已静音的提醒"
                  description="静音只影响你看到的提醒；恢复后这些提醒会重新出现在列表里。"
                />
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setPreferencesOpen(true)}
                  testId="notifications-muted-empty-manage"
                >
                  管理偏好
                </Button>
              </div>
            ) : (
              <div className="list-group" data-density="compact" data-testid="notifications-list">
                {visibleItems.map((notification) => {
                  const target = notificationTargetPath(notification);
                  const event = systemEventType(notification);
                  const displayTitle = notificationDisplayTitle(notification);
                  const openTarget = () => {
                    if (target !== null) navigate(target);
                  };
                  return (
                    <ListRow
                      key={notification.id}
                      className={`notify-row${
                        notification.state === "unread" ? " notify-row--unread" : ""
                      }`}
                      testId={`notification-row-${notification.id}`}
                      data-notification-title={notification.title}
                      data-kind={notification.kind}
                      data-category={notificationCategory(notification)}
                      data-state={notification.state}
                      role={target !== null ? "button" : undefined}
                      tabIndex={target !== null ? 0 : undefined}
                      aria-label={target !== null ? `查看提醒：${displayTitle}` : undefined}
                      onClick={target !== null ? openTarget : undefined}
                      onKeyDown={
                        target !== null
                          ? (keyEvent) => {
                              // 行内动作（重试/更多）的键盘事件不得触发行跳转。
                              if (keyEvent.target !== keyEvent.currentTarget) return;
                              if (keyEvent.key !== "Enter" && keyEvent.key !== " ") return;
                              keyEvent.preventDefault();
                              openTarget();
                            }
                          : undefined
                      }
                      leading={
                        <span
                          className={`list-row__icon ${
                            notificationTone(notification.kind) === "warning"
                              ? "list-row__icon--accent"
                              : ""
                          }`}
                        >
                          <Icon name={notificationDisplayIcon(notification)} size={17} strokeWidth={2} />
                        </span>
                      }
                      trailing={
                        <span className="notify-row__actions">
                          <NotifyRowActions
                          canView={target !== null}
                          canMarkRead={canMarkRead(notification)}
                          canDismiss={canDismiss(notification)}
                          busy={writeBusy}
                          offline={!online}
                          onView={openTarget}
                          onMarkRead={() => markOne(notification.id)}
                          onDismiss={() => dismissOne(notification.id)}
                            testIdPrefix={`notification-actions-${notification.id}`}
                          />
                        </span>
                      }
                    >
                      <span className="list-row__title" title={displayTitle}>
                        {notification.state === "unread" && (
                          <span className="notify-row__unread-dot" aria-label="未读" />
                        )}
                        {displayTitle}
                      </span>
                      <span className="list-row__caption" title={notification.body ?? "查看详情"}>
                        {notification.body ??
                          (event ? systemEventLabel(event) : "打开查看详情")}
                      </span>
                      <span className="notify-row__meta t-caption">
                        {notificationMetaText(notification, timezone)}
                      </span>
                    </ListRow>
                  );
                })}
              </div>
            )}

            {notifications.hasNextPage && (
              <Button
                variant="ghost"
                block
                onClick={() => void notifications.fetchNextPage()}
                disabled={notifications.isFetchingNextPage}
                testId="notifications-load-more"
              >
                {notifications.isFetchingNextPage ? "正在加载…" : "加载更早的提醒"}
              </Button>
            )}

            <section className="notify-reminders" data-testid="notifications-reminders">
              <SectionHeader title="提醒规则" />
              <p className="notify-reminders__hint t-caption t-secondary">
                阈值与提醒窗口在「家庭设置」里调整；这里只控制是否接收这类提醒。
              </p>
              {reminders.isPending && <p className="t-caption t-tertiary">正在加载提醒规则…</p>}
              {reminders.isError && (
                <p className="t-caption t-secondary" role="status">
                  提醒规则暂时取不到，通知列表仍可正常使用。
                </p>
              )}
              {(reminders.data?.items ?? []).map((reminder) => {
                const editable = reminderEditable(reminder);
                const disabledReason = !canManage
                  ? "只有家庭管理员可以修改提醒规则"
                  : !editable
                    ? "该类提醒暂不支持"
                    : !online
                      ? "离线时不能修改提醒规则"
                      : null;
                return (
                  <ReminderRow
                    key={reminder.id}
                    testId={`reminder-row-${reminder.type}`}
                    title={reminderTypeLabel(reminder.type)}
                    caption={reminderDescription(reminder.type)}
                    trailing={
                      <Switch
                        checked={reminder.enabled}
                        disabled={disabledReason !== null || patchReminder.isPending}
                        label={`${reminderTypeLabel(reminder.type)}${
                          reminder.enabled ? "已开启" : "已关闭"
                        }`}
                        title={disabledReason ?? undefined}
                        testId={`reminder-toggle-${reminder.type}`}
                        onChange={(next) => toggleReminder(reminder.id, next)}
                      />
                    }
                  />
                );
              })}
              {!canManage && (
                <p className="permission-notice" data-testid="notifications-permission-notice">
                  <Icon name="lock" size={13} strokeWidth={2} />
                  只有家庭管理员可以修改提醒规则；个人静音偏好仍可自行调整。
                </p>
              )}
            </section>
          </div>
        )}

        <ConfirmDialog
          open={confirmClear}
          title="清空全部通知？"
          description="清空后，当前家庭中你能看到的全部提醒（含已读）都会被永久删除，无法恢复。"
          confirmLabel="清空通知"
          cancelLabel="取消"
          tone="danger"
          pending={clearNotifications.isPending}
          portalTarget=".app"
          testId="notifications-clear-confirm"
          onConfirm={clearEverything}
          onCancel={() => setConfirmClear(false)}
        />

        <NotificationPreferencesSheet
          open={preferencesOpen}
          onClose={() => setPreferencesOpen(false)}
          mutedKinds={mutedKinds}
          pending={patchPrefs.isPending}
          error={preferenceError}
          onRetry={() => void preferences.refetch()}
          onToggle={toggleMuted}
        />
      </div>
    </ScreenScaffold>
  );
}
