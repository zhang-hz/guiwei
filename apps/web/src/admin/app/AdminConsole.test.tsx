// @vitest-environment jsdom
/**
 * 管理台壳层结构（E2E 锚点契约）。
 *
 * 用静态渲染固定 docs/architecture/implementation/admin-console.md §8 的锚点：
 * 根节点/当前视图、16 个侧栏导航、唯一滚动根、标题行、状态栏、命令/密度/帮助/导出按钮。
 * 涉及数据查询的壳层依赖用模块 mock 隔离（本测试只验证结构与路径，不验证网络）。
 */
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter, Route, Routes } from "react-router-dom";

vi.mock("../../features/admin/queries", () => ({
  useAdminStatsQuery: () => ({
    data: { counts: { lowStock: 3 } },
    isFetching: false,
    dataUpdatedAt: 0,
  }),
}));

import { SessionProvider } from "../../app/providers/SessionProvider";
import { PlatformProvider } from "../../platform/PlatformContext";
import { AdminConsole } from "./AdminConsole";

function renderAdmin(path: string): string {
  return renderToStaticMarkup(
    <MemoryRouter initialEntries={[path]}>
      <PlatformProvider kind="desktop">
        <SessionProvider>
          <Routes>
            <Route path="/admin" element={<AdminConsole />}>
              <Route index element={<div data-testid="admin-view-overview" />} />
              <Route path="items" element={<div data-testid="admin-view-items" />} />
            </Route>
          </Routes>
        </SessionProvider>
      </PlatformProvider>
    </MemoryRouter>,
  );
}

function countOccurrences(haystack: string, needle: string): number {
  return haystack.split(needle).length - 1;
}

describe("管理台壳层结构", () => {
  it("根节点带 admin-console / data-view，标题行与面包屑齐全", () => {
    const html = renderAdmin("/admin");
    expect(html).toContain('data-testid="admin-console"');
    expect(html).toContain('data-view="overview"');
    expect(html).toContain('data-testid="admin-header"');
    expect(html).toContain('data-testid="admin-breadcrumb"');
    expect(html).toContain('data-testid="admin-view-title"');
    expect(html).toContain("总览");
  });

  it("16 个侧栏导航项都带 admin-nav-<id> 锚点且使用 /admin 绝对路径", () => {
    const html = renderAdmin("/admin");
    // 组锚点是 admin-nav-group-*，这里只统计导航项本身。
    const navItemCount = html.match(/data-testid="admin-nav-(?!group-)/gu)?.length ?? 0;
    expect(navItemCount).toBe(16);
    for (const id of ["overview", "items", "low-stock", "cabinets", "containers", "catalog", "models", "exchange", "members", "ops-center", "jobs", "audit", "storage", "settings"]) {
      expect(html).toContain(`data-testid="admin-nav-${id}"`);
    }
    expect(html).toContain('href="/admin/items"');
    expect(html).toContain('href="/admin/exchange"');
    expect(html).toContain('href="/admin/ops/center"');
    // 发行链入口拆除：侧栏不再有第二个 download 图标语义的导航项。
    expect(html).not.toContain('href="/admin/library"');
    expect(html).not.toContain("发行链与运行时");
    expect(html).toContain('href="/admin/ops/jobs"');
    expect(html).not.toContain('href="/items"');
    // 低库存徽标来自统计查询（mock：3），0 不渲染。
    expect(html).toMatch(/data-testid="admin-nav-low-stock"[\s\S]{0,500}?>3</);
  });

  it("唯一滚动根：data-scroll-root 只出现一次", () => {
    const html = renderAdmin("/admin");
    expect(countOccurrences(html, "data-scroll-root")).toBe(1);
  });

  it("全局动作锚点：命令、密度、帮助、导出、返回客户端", () => {
    const html = renderAdmin("/admin");
    expect(html).toContain('data-testid="admin-command-open"');
    expect(html).toContain('data-testid="admin-density"');
    expect(html).toContain('data-testid="admin-toolbar-help"');
    expect(html).toContain('data-testid="admin-export"');
    expect(html).toContain('data-testid="admin-back-to-client"');
    // 视图未注册 export 命令时导出按钮禁用并可解释。
    const exportButton = html.match(/<button[^>]*data-testid="admin-export"[^>]*>/u)?.[0] ?? "";
    expect(exportButton).toContain("disabled");
    expect(html).toContain("当前视图没有可导出的内容");
  });

  it("状态栏三区锚点：计数、同步状态、快捷键提示", () => {
    const html = renderAdmin("/admin");
    expect(html).toContain('data-testid="admin-statusbar"');
    expect(html).toContain('data-testid="admin-status-count"');
    expect(html).toContain('data-testid="admin-status-sync"');
    expect(html).toContain("选行");
    expect(html).toContain("快捷键");
  });

  it("视图切换由路由决定 data-view，并渲染子路由内容", () => {
    const overview = renderAdmin("/admin");
    expect(overview).toContain('data-testid="admin-view-overview"');
    const items = renderAdmin("/admin/items");
    expect(items).toContain('data-view="items"');
    expect(items).toContain('data-testid="admin-view-items"');
    expect(items).toContain('data-testid="admin-view-title"');
  });

  it("窄窗口提示存在（<1024 时由 CSS 显示，DOM 始终渲染）", () => {
    const html = renderAdmin("/admin");
    expect(html).toContain('data-testid="admin-desktop-required"');
  });

  it("G 序列等待态默认不出现", () => {
    expect(renderAdmin("/admin")).not.toContain('data-testid="admin-sequence-hint"');
  });
});
