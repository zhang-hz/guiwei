// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClientProvider } from "@tanstack/react-query";
import {
  NotificationListResponse,
  PreferencesResponse,
  ReminderListResponse,
  type Notification,
} from "@guiwei/shared";

import { createAppQueryClient } from "../data/query/query-client";
import { createMemoryDataSource, createSessionFixture } from "../data/datasource/memory-datasource";
import { DataSourceProvider } from "../data/datasource/context";
import { PlatformProvider } from "../platform/PlatformContext";
import { SessionProvider } from "../app/providers/SessionProvider";
import { AppError } from "../data/http/app-error";
import { NotificationsScreen } from "./Notifications";

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
});

/** 通知夹具。 */
function notification(overrides: Partial<Notification> & { id: string }): Notification {
  return {
    kind: "low_stock",
    title: "库存偏低",
    body: null,
    state: "unread",
    target: { type: null, id: null },
    createdAt: "2026-01-04T00:00:00Z",
    readAt: null,
    ...overrides,
  };
}

const SYSTEM_TASK = notification({
  id: "notify-task",
  kind: "system",
  title: "模型生成完成",
  body: "「露营头灯」的 3D 模型已生成。",
  state: "read",
  target: { type: "item", id: "item-1" },
});
const SYSTEM_FAMILY = notification({
  id: "notify-family",
  kind: "system",
  title: "家人已加入",
  body: "「小满」接受了邀请。",
});
const LOW_STOCK = notification({ id: "notify-low", kind: "low_stock", title: "抽纸库存偏低" });

const REMINDERS = ReminderListResponse.parse({
  items: [
    {
      id: "reminder-low",
      type: "low_stock",
      enabled: true,
      lastRunAt: null,
      nextRunAt: null,
      updatedAt: "2026-01-01T00:00:00Z",
    },
  ],
});

/** 渲染提醒中心并注入内存数据源。 */
function renderNotifications({
  notifications = [SYSTEM_TASK, SYSTEM_FAMILY, LOW_STOCK],
  mutedKinds = [] as ("low_stock" | "expiring" | "expired" | "inbox" | "system")[],
  role = "owner",
  failList = false,
  failClear = false,
}: {
  notifications?: Notification[];
  mutedKinds?: ("low_stock" | "expiring" | "expired" | "inbox" | "system")[];
  role?: "owner" | "viewer";
  failList?: boolean;
  failClear?: boolean;
} = {}) {
  // 每个用例独立持有可变副本：清空只影响本次渲染的数据源，不污染模块级夹具。
  const current = [...notifications];
  let prefs = PreferencesResponse.parse({
    preferences: { recentSearches: [], notificationPrefs: { mutedKinds } },
  });
  let attempts = 0;
  const list = vi.fn(async (query: { state?: string; kind?: string }) => {
    attempts += 1;
    if (failList && attempts === 1) {
      throw new AppError({ code: "INTERNAL", status: 500, title: "服务暂时不可用" });
    }
    const filtered = current.filter((entry) => {
      if (query.state && entry.state !== query.state) return false;
      if (query.kind && entry.kind !== query.kind) return false;
      return true;
    });
    return {
      data: NotificationListResponse.parse({
        items: filtered,
        nextCursor: null,
        hasMore: false,
        unreadCount: current.filter((entry) => entry.state === "unread").length,
      }),
      etag: null,
      notModified: false as const,
    };
  });
  const clearAll = vi.fn(async () => {
    if (failClear) {
      throw new AppError({ code: "INTERNAL", status: 500, title: "服务暂时不可用" });
    }
    const deleted = current.length;
    current.splice(0, current.length);
    return { data: { deleted }, etag: null, replayed: false };
  });
  const patchPreferences = vi.fn(async (input: { notificationPrefs?: { mutedKinds: typeof mutedKinds } }) => {
    if (input.notificationPrefs) {
      prefs = PreferencesResponse.parse({
        preferences: { ...prefs.preferences, notificationPrefs: input.notificationPrefs },
      });
    }
    return { data: prefs, etag: null, replayed: false };
  });
  const dataSource = createMemoryDataSource({
    notify: {
      list: list as never,
      listReminders: async () => ({ data: REMINDERS, etag: null, notModified: false as const }),
      markRead: (async () => ({ data: {}, etag: null, replayed: false })) as never,
      dismiss: (async () => ({ data: {}, etag: null, replayed: false })) as never,
      markAllRead: (async () => ({ data: { updated: 0 }, etag: null, replayed: false })) as never,
      clearAll: clearAll as never,
      patchReminder: (async () => ({ data: {}, etag: null, replayed: false })) as never,
    },
    family: {
      getPreferences: async () => ({ data: prefs, etag: null, notModified: false as const }),
      patchPreferences: patchPreferences as never,
    },
  });
  const queryClient = createAppQueryClient({
    persistence: false,
    overrides: { defaultOptions: { queries: { retry: false } } },
  });
  const app = document.createElement("div");
  app.className = "app";
  document.body.appendChild(app);
  render(
    <MemoryRouter initialEntries={["/notifications"]}>
      <QueryClientProvider client={queryClient}>
        <DataSourceProvider dataSource={dataSource}>
          <PlatformProvider kind="iphone">
            <SessionProvider source={{ load: async () => createSessionFixture(role) }}>
              <NotificationsScreen />
            </SessionProvider>
          </PlatformProvider>
        </DataSourceProvider>
      </QueryClientProvider>
    </MemoryRouter>,
    { container: app },
  );
  return { list, patchPreferences, clearAll };
}

describe("提醒中心分类与偏好", () => {
  it("系统事件展示任务/家庭分类，并可只筛选系统事件", async () => {
    const { list } = renderNotifications();
    await screen.findByTestId("notification-row-notify-task");

    expect(screen.getByTestId("notification-row-notify-task").textContent).toContain("任务完成");
    expect(screen.getByTestId("notification-row-notify-family").textContent).toContain("家人加入");
    expect(screen.getByTestId("notification-row-notify-family").getAttribute("data-category")).toBe(
      "family",
    );
    expect(screen.getByTestId("notifications-kind-system").textContent).toBe("系统事件");

    fireEvent.click(screen.getByTestId("notifications-kind-system"));
    await waitFor(() =>
      expect(list).toHaveBeenLastCalledWith(
        expect.objectContaining({ kind: "system" }),
        expect.anything(),
      ),
    );
    await waitFor(() => expect(screen.queryByTestId("notification-row-notify-low")).toBeNull());
    expect(screen.getByTestId("notification-row-notify-task")).toBeTruthy();
  });

  it("个人静音即时保存，列表按偏好过滤并给出提示", async () => {
    const { patchPreferences } = renderNotifications();
    await screen.findByTestId("notifications-preferences");

    fireEvent.click(screen.getByTestId("notifications-preferences"));
    await screen.findByTestId("notifications-preferences-sheet");
    fireEvent.click(screen.getByTestId("notify-pref-toggle-low_stock"));

    await waitFor(() =>
      expect(patchPreferences).toHaveBeenCalledWith({
        notificationPrefs: { mutedKinds: ["low_stock"] },
      }),
    );
    fireEvent.click(screen.getByTestId("notifications-preferences-close"));
    await waitFor(() => expect(screen.queryByTestId("notification-row-notify-low")).toBeNull());
    expect(screen.getByTestId("notifications-muted-note").textContent).toContain("1 条提醒");
  });

  it("全部提醒都被静音时展示可恢复的说明而不是空态", async () => {
    renderNotifications({ notifications: [SYSTEM_TASK, SYSTEM_FAMILY], mutedKinds: ["system"] });
    const empty = await screen.findByTestId("notifications-muted-empty");
    expect(empty.textContent).toContain("当前筛选下都是已静音的提醒");
  });

  it("viewer 可读列表，但家庭提醒规则开关禁用并给原因", async () => {
    renderNotifications({ role: "viewer" });
    await screen.findByTestId("notifications-permission-notice");
    expect(screen.getByTestId("notification-row-notify-task")).toBeTruthy();
    expect((screen.getByTestId("reminder-toggle-low_stock") as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByTestId("notifications-preferences") as HTMLButtonElement).disabled).toBe(false);
  });

  it("列表加载失败展示错误态并可重试", async () => {
    renderNotifications({ failList: true });
    const screenRoot = await screen.findByTestId("notifications-screen");
    await waitFor(() => expect(screenRoot.getAttribute("data-state")).toBe("error"));
    expect(screen.getByText("重试")).toBeTruthy();
  });
});

describe("提醒中心全部清空", () => {
  it("确认后清空：删除数量反馈，列表/未读数立即回到空态", async () => {
    const { clearAll } = renderNotifications();
    await screen.findByTestId("notification-row-notify-task");

    fireEvent.click(screen.getByTestId("notifications-clear"));
    const dialog = await screen.findByTestId("notifications-clear-confirm");
    expect(dialog.textContent).toContain("清空全部通知？");
    expect(dialog.textContent).toContain("无法恢复");
    // 破坏性动作默认焦点在「取消」，避免误按 Enter 直接清空。
    const cancel = screen.getByTestId("notifications-clear-confirm-cancel");
    await waitFor(() => expect(document.activeElement).toBe(cancel));

    fireEvent.click(screen.getByTestId("notifications-clear-confirm-confirm"));
    await waitFor(() => expect(clearAll).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(screen.getByTestId("notifications-screen").getAttribute("data-state")).toBe("empty"),
    );
    expect(screen.queryByTestId("notification-row-notify-task")).toBeNull();
    expect(screen.getByTestId("notifications-feedback").textContent).toContain("已清空 3 条提醒。");
  });

  it("取消确认不发起清空，列表保持不变", async () => {
    const { clearAll } = renderNotifications();
    await screen.findByTestId("notification-row-notify-task");

    fireEvent.click(screen.getByTestId("notifications-clear"));
    await screen.findByTestId("notifications-clear-confirm");
    fireEvent.click(screen.getByTestId("notifications-clear-confirm-cancel"));

    await waitFor(() => expect(screen.queryByTestId("notifications-clear-confirm")).toBeNull());
    expect(clearAll).not.toHaveBeenCalled();
    expect(screen.getByTestId("notification-row-notify-task")).toBeTruthy();
  });

  it("清空失败：确认层关闭并在页内给 inline 错误，列表保留", async () => {
    renderNotifications({ failClear: true });
    await screen.findByTestId("notification-row-notify-task");

    fireEvent.click(screen.getByTestId("notifications-clear"));
    await screen.findByTestId("notifications-clear-confirm");
    fireEvent.click(screen.getByTestId("notifications-clear-confirm-confirm"));

    const feedback = await screen.findByTestId("notifications-feedback");
    expect(feedback.getAttribute("data-tone")).toBe("error");
    expect(feedback.textContent).toContain("服务暂时不可用");
    expect(screen.queryByTestId("notifications-clear-confirm")).toBeNull();
    expect(screen.getByTestId("notification-row-notify-task")).toBeTruthy();
  });

  it("没有通知时不提供清空入口", async () => {
    renderNotifications({ notifications: [] });
    await screen.findByTestId("notifications-screen");
    expect(screen.queryByTestId("notifications-clear")).toBeNull();
  });
});
