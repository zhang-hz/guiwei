// @vitest-environment jsdom
/**
 * 首页组件测试：预置查询缓存 + 内存 DataSource 验证空/非空家庭渲染、权限与路由目标，
 * 并覆盖一次性扫码提示；不触网。视觉可见性与几何由 e2e / 布局审计覆盖。
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, useLocation } from "react-router-dom";
import { CabinetListResponse, HomeSummaryResponse, RoomListResponse } from "@guiwei/shared";

import { createAppQueryClient } from "../data/query/query-client";
import { QK } from "../data/query/query-keys";
import { createMemoryDataSource, createSessionFixture } from "../data/datasource/memory-datasource";
import { DataSourceProvider } from "../data/datasource/context";
import { SessionProvider } from "../app/providers/SessionProvider";
import { ToastProvider } from "../app/providers/ToastProvider";
import { PlatformProvider } from "../platform/PlatformContext";
import { can } from "../features/session/model";
import { HomeScreen } from "./Home";

type TestRole = "owner" | "admin" | "editor" | "viewer";

const ROOMS = RoomListResponse.parse({
  items: [
    {
      id: "room-1",
      name: "书房",
      color: "#7d8f72",
      note: null,
      sortOrder: 1,
      version: 1,
      createdAt: "2026-01-01T00:00:00Z",
      updatedAt: "2026-01-01T00:00:00Z",
    },
  ],
});

const EMPTY_ROOMS = RoomListResponse.parse({ items: [] });
const EMPTY_CABINETS = CabinetListResponse.parse({ items: [] });

/** 空家庭夹具：所有计数为 0，用于验证三步引导替代 0 值仪表盘。 */
function emptySummary() {
  return HomeSummaryResponse.parse({
    recentItems: [],
    counts: {
      rooms: 0,
      cabinets: 0,
      items: 0,
      inboxItems: 0,
      inboxContainers: 0,
      lowStock: 0,
      expiring: 0,
    },
    reminders: [],
    notifications: { unreadCount: 0 },
    ai: { enabled: true, memberAvailable: true, usedThisMonth: 0, quota: 0 },
  });
}

/** 有内容的家庭概览：快捷入口与区块在非空家庭渲染。 */
function contentSummary() {
  return HomeSummaryResponse.parse({
    recentItems: [],
    counts: {
      rooms: 1,
      cabinets: 1,
      items: 2,
      inboxItems: 0,
      inboxContainers: 0,
      lowStock: 0,
      expiring: 0,
    },
    reminders: [],
    notifications: { unreadCount: 0 },
    ai: { enabled: true, memberAvailable: true, usedThisMonth: 0, quota: 0 },
  });
}

/** 提醒夹具：超过 3 条，用于验证首页只渲染前 3 条。 */
function summaryWithReminders() {
  return HomeSummaryResponse.parse({
    ...contentSummary(),
    reminders: Array.from({ length: 4 }, (_, index) => ({
      id: `reminder-${index + 1}`,
      kind: "low_stock",
      title: `提醒 ${index + 1}`,
      body: `说明 ${index + 1}`,
      state: "unread",
      target: { type: "item", id: `item-${index + 1}` },
      createdAt: "2026-01-04T00:00:00Z",
      readAt: null,
    })),
  });
}

/** 创建带预置数据的查询客户端；测试不触网，固定新鲜度避免挂载重取抢占断言。 */
function createTestQueryClient(
  homeSummary: unknown,
  rooms: typeof ROOMS = ROOMS,
) {
  const queryClient = createAppQueryClient({
    persistence: false,
    overrides: { defaultOptions: { queries: { retry: false, staleTime: 60_000 } } },
  });
  queryClient.setQueryData(QK.home.summary, homeSummary);
  queryClient.setQueryData(QK.rooms, rooms);
  queryClient.setQueryData(QK.cabinets.list, EMPTY_CABINETS);
  return queryClient;
}

/** 路由位置探针：只读当前 pathname + search，验证点击后的真实目标。 */
function LocationProbe() {
  const location = useLocation();
  return <span data-testid="location-probe">{`${location.pathname}${location.search}`}</span>;
}

/**
 * 渲染客户端首页（jsdom）。
 *
 * @param homeSummary 首页聚合夹具。
 * @param options.role 会话角色；默认 owner。
 * @param options.rooms 房间列表夹具；默认一间书房。
 */
function renderHomeClient(
  homeSummary: HomeSummaryResponse,
  options: { role?: TestRole; rooms?: typeof ROOMS } = {},
) {
  const queryClient = createTestQueryClient(homeSummary, options.rooms);
  const roomList = options.rooms ?? ROOMS;
  /*
   * 核心资源 staleTime=0，挂载后会后台重取；客户端用例必须让内存 DataSource
   * 返回与预置缓存同源的数据，否则重取失败会把页面切到错误态，掩盖交互断言。
   */
  const dataSource = createMemoryDataSource({
    home: {
      summary: async () => ({ data: homeSummary, etag: null, notModified: false }),
    },
    rooms: {
      list: async () => ({ data: roomList, etag: null, notModified: false }),
    },
    cabinets: {
      list: async () => ({ data: EMPTY_CABINETS, etag: null, notModified: false }),
    },
  });
  return render(
    <MemoryRouter initialEntries={["/"]}>
      <QueryClientProvider client={queryClient}>
        <DataSourceProvider dataSource={dataSource}>
          <PlatformProvider kind="iphone">
            <SessionProvider
              source={{ load: async () => createSessionFixture(options.role ?? "owner") }}
            >
              <ToastProvider>
                <HomeScreen />
                <LocationProbe />
              </ToastProvider>
            </SessionProvider>
          </PlatformProvider>
        </DataSourceProvider>
      </QueryClientProvider>
    </MemoryRouter>,
  );
}

/** SSR 静态渲染首页；会话未加载时与既有测试保持同一渲染路径。 */
function renderHome(homeSummary: unknown, rooms: typeof ROOMS = ROOMS) {
  const queryClient = createTestQueryClient(homeSummary, rooms);
  return renderToStaticMarkup(
    <MemoryRouter initialEntries={["/"]}>
      <QueryClientProvider client={queryClient}>
        <DataSourceProvider dataSource={createMemoryDataSource()}>
          <PlatformProvider kind="iphone">
            <SessionProvider>
              <ToastProvider>
                <HomeScreen />
              </ToastProvider>
            </SessionProvider>
          </PlatformProvider>
        </DataSourceProvider>
      </QueryClientProvider>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  window.localStorage.clear();
});

afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

describe("首页空家庭", () => {
  it("空家庭渲染三步引导（不展示 0 值仪表盘区块）", () => {
    const html = renderHome(emptySummary(), EMPTY_ROOMS);
    expect(html).toContain('data-testid="home-empty-guide"');
    expect(html).toContain("先建一个房间");
    expect(html).toContain("放下第一个柜子");
    expect(html).toContain("添加第一件物品");
    for (const section of [
      "home-recent",
      "home-rooms",
      "home-quick",
      "home-reminders",
      "home-overview",
      "home-stats",
    ]) {
      expect(html, `空家庭不应渲染 ${section}`).not.toContain(`data-testid="${section}"`);
    }
    expect(html).not.toContain("最近归位");
    expect(html).not.toContain("待归位");
    expect(html).not.toContain("管理空间");
  });
});

describe("首页非空家庭", () => {
  it("所有区块（含提醒与总览）都渲染，且不出现管理空间入口", () => {
    const html = renderHome(summaryWithReminders());
    for (const testId of [
      "home-recent",
      "home-rooms",
      "home-quick",
      "home-reminders",
      "home-overview",
      "home-stats",
      "home-models-entry",
      "home-room-card-room-1",
    ]) {
      expect(html, `缺少区块 ${testId}`).toContain(`data-testid="${testId}"`);
    }
    expect(html).toContain("最近归位");
    expect(html).toContain("房间");
    expect(html).toContain("快捷");
    expect(html).toContain("提醒");
    expect(html).toContain("总览");
    expect(html).toContain("全部物品");
    expect(html).toContain("提醒中心");
    expect(html).not.toContain("管理空间");
    expect(html).not.toMatch(/class="[^"]*\bhome-/u);
  });

  it("非空家庭没有房间时只给事实说明，不提供管理入口", () => {
    const summary = HomeSummaryResponse.parse({
      ...contentSummary(),
      counts: {
        rooms: 0,
        cabinets: 0,
        items: 1,
        inboxItems: 0,
        inboxContainers: 0,
        lowStock: 0,
        expiring: 0,
      },
    });
    const html = renderHome(summary, EMPTY_ROOMS);
    expect(html).toContain('data-testid="home-rooms"');
    expect(html).toContain("还没有房间。");
    expect(html).not.toContain("管理空间");
  });
});

describe("首页通知入口", () => {
  it("未读只走页头铃铛；待归位任务行出现且提醒中心不带计数", () => {
    const summary = HomeSummaryResponse.parse({
      ...contentSummary(),
      counts: {
        rooms: 1,
        cabinets: 1,
        items: 2,
        inboxItems: 2,
        inboxContainers: 0,
        lowStock: 0,
        expiring: 0,
      },
      notifications: { unreadCount: 2 },
    });
    const html = renderHome(summary);
    expect(html).not.toContain("待处理");
    expect(html).not.toContain('data-testid="home-alerts"');
    expect(html).toContain('data-testid="notification-bell-trigger"');
    expect(html).toContain("通知，2 条未读");
    // 未读只在页头铃铛与通知面板展示，首页内容流动作不带计数。
    expect(html).not.toContain("提醒中心 · 2");
    expect(html).toContain("提醒中心");
    // 待归位仍是内容流里的任务入口，只出现一次。
    expect(html).toContain('data-testid="home-inbox-row"');
    expect(html).toContain("待归位");
    expect(html).toContain("2 件物品或收纳盒还没有位置");
  });
});

describe("首页找物入口", () => {
  it("搜索行常驻「扫标签找位置」主入口：共享 Button 胶囊包含图标与可见文字", () => {
    const html = renderHome(contentSummary());
    expect(html).toMatch(
      /<span[^>]*class="[^"]*search-scan[^"]*"[^>]*>\s*<button[^>]*data-testid="home-scan-code"/u,
    );
    expect(html.match(/data-testid="home-scan-code"/gu) ?? []).toHaveLength(1);
    const scanButton =
      html.match(/<button[^>]*data-testid="home-scan-code"[^>]*>[\s\S]*?<\/button>/u)?.[0] ?? "";
    expect(scanButton).not.toBe("");
    expect(scanButton).toContain('aria-label="扫标签找位置"');
    expect(scanButton).toContain('class="btn btn--ghost"');
    // 可点元素只有共享 Button 一个：按钮内部不再嵌套第二个按钮。
    expect(scanButton.match(/<button\b/gu) ?? []).toHaveLength(1);
    expect(scanButton).toContain('<span class="search-scan__label">扫标签</span>');
    // 搜索行的横向布局来自共享 Stack；按钮视觉不由页面样式覆盖。
    expect(html).toContain('data-direction="horizontal"');
    expect(html).toContain('data-gap="field"');
  });

  it("首次扫码提示可关闭并按账号记住", async () => {
    renderHomeClient(contentSummary());
    const hint = await screen.findByTestId("home-scan-hint");
    expect(hint.textContent).toContain("点右侧按钮，扫标签找位置");
    fireEvent.click(screen.getByRole("button", { name: "知道了" }));
    await waitFor(() => expect(screen.queryByTestId("home-scan-hint")).toBeNull());
    expect(window.localStorage.getItem("guiwei:scan-hint:usr_fixture")).toBe("1");
  });

  it("点扫码入口进入 /scan/code", async () => {
    renderHomeClient(contentSummary());
    fireEvent.click(screen.getByTestId("home-scan-code"));
    await waitFor(() =>
      expect(screen.getByTestId("location-probe").textContent).toBe("/scan/code"),
    );
  });
});

describe("首页提醒区块", () => {
  it("无提醒时展示两行空态", () => {
    const html = renderHome(contentSummary());
    expect(html).toContain('data-testid="home-reminders"');
    expect(html).toContain("库存充足");
    expect(html).toContain("没有需要处理的提醒");
    expect(html.match(/class="reminder-row"/gu) ?? []).toHaveLength(0);
    expect(html).not.toContain("提醒中心 ·");
    expect(html).toContain("提醒中心");
  });

  it("最多渲染前 3 条提醒", () => {
    const html = renderHome(summaryWithReminders());
    expect(html.match(/class="reminder-row"/gu) ?? []).toHaveLength(3);
    expect(html).toContain("提醒 1");
    expect(html).toContain("说明 3");
    expect(html).not.toContain("提醒 4");
  });
});

describe("首页快捷入口归属", () => {
  it("扫码登录电脑从首页快捷区移出（收到账号页），首页只保留扫标签/扫商品条码", () => {
    const html = renderHome(contentSummary());
    expect(html).not.toContain('data-testid="home-pair-scan"');
    expect(html).not.toContain("扫码登录电脑");
    expect(html).toContain("扫商品条码");
  });

  it("非空家庭用「模型生成」替换「数据导入」", () => {
    const html = renderHome(contentSummary());
    expect(html).toContain('data-testid="home-model-studio"');
    expect(html).toContain("模型生成");
    expect(html).not.toContain("数据导入");
  });

  it("首页底部有独立模型库入口，目标 /models", async () => {
    const html = renderHome(contentSummary());
    expect(html).toContain('data-testid="home-models-entry"');
    expect(html).toContain("模型库");
    expect(html).toContain("系统模型、家庭模型与生成任务");

    renderHomeClient(contentSummary());
    fireEvent.click(screen.getByTestId("home-models-entry"));
    await waitFor(() =>
      expect(screen.getByTestId("location-probe").textContent).toBe("/models"),
    );
  });

  it("模型生成入口只对 editor+ 开放（viewer 不显示）", async () => {
    for (const role of ["viewer", "editor", "admin", "owner"] as const) {
      expect(can(createSessionFixture(role), "editor"), `${role} 的 editor 权限`).toBe(
        role !== "viewer",
      );
    }
    // 角色未就绪（null）时不做提前拒绝，由会话门跳转登录。
    expect(can(null, "editor")).toBe(true);

    renderHomeClient(contentSummary(), { role: "viewer" });
    await waitFor(() => {
      expect(screen.queryByTestId("home-model-studio")).toBeNull();
      const add = screen.getByRole("button", { name: "拍照添加" }) as HTMLButtonElement;
      expect(add.disabled).toBe(true);
    });
    expect(screen.getByTestId("home-models-entry")).toBeTruthy();
  });
});

describe("首页区块与入口目标", () => {
  it("最近归位/快捷/房间/卡片动作保持既有路由目标", async () => {
    renderHomeClient(contentSummary());

    fireEvent.click(screen.getByTestId("home-room-card-room-1"));
    await waitFor(() =>
      expect(screen.getByTestId("location-probe").textContent).toBe("/spaces?room=room-1"),
    );

    fireEvent.click(screen.getByRole("button", { name: "拍照添加" }));
    await waitFor(() => expect(screen.getByTestId("location-probe").textContent).toBe("/add"));

    fireEvent.click(screen.getByRole("button", { name: "扫商品条码" }));
    await waitFor(() => expect(screen.getByTestId("location-probe").textContent).toBe("/scan"));

    fireEvent.click(screen.getByRole("button", { name: "新建柜子" }));
    await waitFor(() =>
      expect(screen.getByTestId("location-probe").textContent).toBe("/new-cabinet"),
    );

    fireEvent.click(screen.getByTestId("home-model-studio"));
    await waitFor(() => expect(screen.getByTestId("location-probe").textContent).toBe("/import"));

    fireEvent.click(screen.getByRole("button", { name: "全部物品" }));
    await waitFor(() => expect(screen.getByTestId("location-probe").textContent).toBe("/items"));

    fireEvent.click(screen.getByRole("button", { name: "提醒中心" }));
    await waitFor(() =>
      expect(screen.getByTestId("location-probe").textContent).toBe("/notifications"),
    );
  });
});
