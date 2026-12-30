import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { CabinetListResponse, HomeSummaryResponse, RoomListResponse, SessionResponse } from "@guiwei/shared";
import type { ApiRole } from "@guiwei/shared";

import { createAppQueryClient } from "../data/query/query-client";
import { QK } from "../data/query/query-keys";
import { createMemoryDataSource } from "../data/datasource/memory-datasource";
import { DataSourceProvider } from "../data/datasource/context";
import { SessionProvider } from "../app/providers/SessionProvider";
import { ToastProvider } from "../app/providers/ToastProvider";
import { PlatformProvider } from "../platform/PlatformContext";
import { can } from "../features/session/model";
import { HomeScreen } from "./Home";

/** 首页组件测试：用预置查询缓存 + 内存 DataSource 验证空家庭引导与权限禁用，不触网。 */
function renderHome(homeSummary: unknown) {
  const queryClient = createAppQueryClient();
  queryClient.setQueryData(QK.home.summary, homeSummary);
  queryClient.setQueryData(QK.rooms, RoomListResponse.parse({ items: [] }));
  queryClient.setQueryData(QK.cabinets.list, CabinetListResponse.parse({ items: [] }));
  const dataSource = createMemoryDataSource();
  return renderToStaticMarkup(
    <MemoryRouter initialEntries={["/"]}>
      <QueryClientProvider client={queryClient}>
        <DataSourceProvider dataSource={dataSource}>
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

describe("首页空家庭", () => {
  it("空家庭渲染三步引导（不展示 0 值仪表盘）", () => {
    const html = renderHome(
      HomeSummaryResponse.parse({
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
      }),
    );
    expect(html).toContain("先建一个房间");
    expect(html).toContain("放下第一个柜子");
    expect(html).toContain("添加第一件物品");
    // 空家庭不渲染统计/提醒/最近归位等 0 值区块。
    expect(html).not.toContain("最近归位");
    expect(html).not.toContain("待归位");
  });
});

/** 有内容的家庭概览：快捷入口区在非空家庭渲染。 */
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

/** 最小会话夹具：只构造入口可见性需要的角色字段。 */
function sessionWithRole(role: ApiRole) {
  return SessionResponse.parse({
    session: { id: "sess-1", createdAt: "2026-01-01T00:00:00Z", expiresAt: "2026-12-31T00:00:00Z" },
    user: { id: "user-1", loginId: "gmw", displayName: "顾明", timezone: "Asia/Shanghai" },
    family: { id: "fam-1", name: "顾家", role, ownerUserId: "user-1" },
    features: { aiEnabled: true, aiAvailable: true, catalogEnabled: true, modelStudio: true },
  });
}

describe("首页通知入口", () => {
  it("删除不可消除的「待处理」固定条；未读只走页头铃铛 + badge", () => {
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
    expect(html).toContain("home-inbox");
    expect(html).toContain("待归位");
  });
});

describe("首页找物入口", () => {
  it("搜索行常驻「扫标签找位置」主入口：共享 Button 胶囊包含图标与可见文字", () => {
    const html = renderHome(contentSummary());
    expect(html).toContain("home-search");
    expect(html).not.toContain("home-search__scan");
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
    const label =
      scanButton.match(/<span[^>]*class="[^"]*search-scan__label[^"]*"[^>]*>扫标签<\/span>/u)?.[0] ??
      "";
    expect(label).not.toBe("");
    expect(label).not.toContain("aria-hidden");
  });
});

describe("首页提醒区块", () => {
  it("无提醒时展示两行空态，并与快捷共用同一瓦片网格", () => {
    const html = renderHome(contentSummary());
    const reminderGrid =
      html.match(/<div[^>]*data-testid="home-reminder-grid"[^>]*>/u)?.[0] ?? "";
    expect(reminderGrid).toContain('class="tile-grid"');
    expect(html).toContain('data-testid="home-reminder-empty"');
    expect(html).toContain('<span class="stock-empty__title">库存充足</span>');
    expect(html).toContain('<span class="stock-empty__caption">没有需要处理的提醒</span>');
    // 快捷与提醒各一个同一网格类；提醒不再使用页面自绘容器。
    expect(html.match(/class="tile-grid"/gu) ?? []).toHaveLength(2);
    expect(html).not.toContain("stock-card");
  });

  it("提醒行与空态卡同为网格项，最多渲染前 3 条", () => {
    const html = renderHome(summaryWithReminders());
    const reminderGrid =
      html.match(/<div[^>]*data-testid="home-reminder-grid"[^>]*>[\s\S]*?<\/section>/u)?.[0] ??
      "";
    expect(reminderGrid).toContain('class="tile-grid"');
    expect(reminderGrid).not.toContain("home-reminder-empty");
    expect(reminderGrid.match(/class="reminder-row"/gu) ?? []).toHaveLength(3);
    expect(reminderGrid).toContain("提醒 1");
    expect(reminderGrid).toContain("说明 3");
    expect(reminderGrid).not.toContain("提醒 4");
    expect(html).not.toContain("stock-card");
  });
});

describe("首页快捷入口归属", () => {
  it("扫码登录电脑从首页快捷区移出（收到账号页），首页只保留扫标签/扫商品条码", () => {
    const html = renderHome(contentSummary());
    expect(html).not.toContain('data-testid="home-pair-scan"');
    expect(html).not.toContain("扫码登录电脑");
    expect(html).toContain("扫商品条码");
  });

  it("非空家庭用「模型生成」替换「数据导入」，入口目标为 /import", () => {
    const html = renderHome(contentSummary());
    expect(html).toContain('data-testid="home-model-studio"');
    expect(html).toContain('data-to="/import"');
    expect(html).toContain("模型生成");
    expect(html).not.toContain("数据导入");
  });

  it("iPhone 首页底部有独立模型库入口，目标 /models", () => {
    const html = renderHome(contentSummary());
    expect(html).toContain('data-testid="home-models-entry"');
    expect(html).toContain('data-href="/models"');
    expect(html).toContain("模型库");
  });

  it("模型生成入口只对 editor+ 开放（viewer 不显示）", () => {
    expect(can(sessionWithRole("viewer"), "editor")).toBe(false);
    expect(can(sessionWithRole("editor"), "editor")).toBe(true);
    expect(can(sessionWithRole("admin"), "editor")).toBe(true);
    expect(can(sessionWithRole("owner"), "editor")).toBe(true);
    // 角色未就绪（null）时不做提前拒绝，由会话门跳转登录。
    expect(can(null, "editor")).toBe(true);
  });
});
