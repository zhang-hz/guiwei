// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import {
  CabinetListResponse,
  HomeSummaryResponse,
  RoomListResponse,
  type CabinetListResponse as CabinetListResponseDto,
} from "@guiwei/shared";

import { createAppQueryClient } from "../data/query/query-client";
import { QK } from "../data/query/query-keys";
import { createMemoryDataSource } from "../data/datasource/memory-datasource";
import { DataSourceProvider } from "../data/datasource/context";
import { PlatformProvider } from "../platform/PlatformContext";
import { SessionProvider } from "../app/providers/SessionProvider";
import { AppError } from "../data/http/app-error";
import { SpacesScreen } from "./Spaces";

const rooms = RoomListResponse.parse({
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

const cabinets: CabinetListResponseDto = CabinetListResponse.parse({
  items: [
    {
      id: "cab-1",
      roomId: "room-1",
      name: "文件柜",
      template: "wardrobe",
      structure: {
        schema: "guiwei.cabinet/2",
        generatorVersion: 1,
        template: "wardrobe",
        dimsCm: { w: 120, h: 200, d: 50 },
        sections: [
          {
            id: "s1",
            widthRatio: 1,
            rows: [{ id: "r1", heightRatio: 1, kind: "shelf", slots: 2 }],
          },
        ],
        doors: { type: "hinged", count: 2, handle: "edge" },
        material: { carcass: "cream", front: "cream", handle: "metal" },
        options: { showBackPanel: true, skirtingCm: 0 },
      },
      structureRevision: 1,
      generatorVersion: 1,
      version: 1,
      coverFileId: null,
      sortOrder: 1,
      note: null,
      deletedAt: null,
      createdAt: "2026-01-01T00:00:00Z",
      updatedAt: "2026-01-01T00:00:00Z",
    },
  ],
});

const summary = HomeSummaryResponse.parse({
  recentItems: [],
  counts: { rooms: 1, cabinets: 1, items: 2, inboxItems: 0, inboxContainers: 0, lowStock: 0, expiring: 0 },
  reminders: [],
  notifications: { unreadCount: 0 },
  ai: { enabled: true, memberAvailable: true, usedThisMonth: 0, quota: 0 },
});

/** 用预置缓存渲染空间页；failWith 模拟后台重取失败但旧内容仍在。 */
function primeClient({
  withData = true,
  failWith = null,
  inboxItems = 0,
}: {
  withData?: boolean;
  failWith?: AppError | null;
  inboxItems?: number;
} = {}) {
  // 本文件验证页面渲染与同步细条分支：预置缓存固定为新近（staleTime>0），避免挂载校验的
  // 乐观 fetching 状态抢占细条断言；「核心资源挂载即校验」策略由数据层测试覆盖。
  const queryClient = createAppQueryClient({
    persistence: false,
    overrides: { defaultOptions: { queries: { retry: false, staleTime: 60_000 } } },
  });
  if (withData) {
    queryClient.setQueryData(
      QK.home.summary,
      HomeSummaryResponse.parse({ ...summary, counts: { ...summary.counts, inboxItems } }),
    );
    queryClient.setQueryData(QK.rooms, rooms);
    queryClient.setQueryData(QK.cabinets.list, cabinets);
    if (failWith) {
      queryClient.getQueryCache().find({ queryKey: QK.rooms })?.setState({
        status: "error",
        fetchStatus: "idle",
        error: failWith,
        errorUpdatedAt: Date.now(),
      });
    }
  }
  return queryClient;
}

/** 渲染成静态 HTML（SSR 快照断言）。 */
function renderSpaces(options: Parameters<typeof primeClient>[0] = {}) {
  const queryClient = primeClient(options);
  return renderToStaticMarkup(
    <MemoryRouter initialEntries={["/spaces"]}>
      <QueryClientProvider client={queryClient}>
        <DataSourceProvider dataSource={createMemoryDataSource()}>
          <PlatformProvider kind="iphone">
            <SessionProvider>
              <Routes>
                <Route path="/spaces" element={<SpacesScreen />} />
              </Routes>
            </SessionProvider>
          </PlatformProvider>
        </DataSourceProvider>
      </QueryClientProvider>
    </MemoryRouter>,
  );
}

/** 当前地址探针：断言房间卡点击不改变 URL。 */
function LocationProbe() {
  const location = useLocation();
  return <span data-testid="location-probe">{`${location.pathname}${location.search}`}</span>;
}

/** 挂载真实组件（交互断言）。 */
function mountSpaces(options: Parameters<typeof primeClient>[0] = {}) {
  const queryClient = primeClient(options);
  return render(
    <MemoryRouter initialEntries={["/spaces"]}>
      <QueryClientProvider client={queryClient}>
        <DataSourceProvider dataSource={createMemoryDataSource()}>
          <PlatformProvider kind="iphone">
            <SessionProvider>
              <LocationProbe />
              <Routes>
                <Route path="/spaces" element={<SpacesScreen />} />
              </Routes>
            </SessionProvider>
          </PlatformProvider>
        </DataSourceProvider>
      </QueryClientProvider>
    </MemoryRouter>,
  );
}

describe("空间页下拉刷新与同步细条", () => {
  it("渲染真实房间与柜子，并挂载下拉刷新容器", () => {
    const html = renderSpaces();
    expect(html).toContain('data-testid="spaces-screen"');
    expect(html).toContain("data-pull-phase");
    expect(html).toContain("书房");
    expect(html).toContain("文件柜");
    // 核心可变资源 staleTime=0：预置缓存已过期，首帧即进入挂载校验，细条显示非阻塞「同步中」。
    expect(html).toContain('data-testid="sync-indicator"');
    expect(html).toContain('data-tone="syncing"');
  });

  it("房间/柜体卡与工具区都有模型入口（REQ-0281）", () => {
    const html = renderSpaces();
    expect(html).toContain('data-testid="spaces-model-tool"');
    expect(html).toContain('data-href="/import"');
    expect(html).toContain('data-testid="spaces-room-model-room-1"');
    expect(html).toContain('data-testid="spaces-cabinet-model-cab-1"');
    // 模型按钮与柜体卡是兄弟节点，避免按钮嵌套按钮。
    expect(html.indexOf('class="spaces-cabinet"')).toBeLessThan(
      html.indexOf('data-testid="spaces-cabinet-model-cab-1"'),
    );
  });

  it("柜子卡提供快捷「收纳盒」入口（与模型按钮并列，不嵌套主卡）", () => {
    const html = renderSpaces();
    expect(html).toContain('data-testid="spaces-cabinet-add-container-cab-1"');
    expect(html.indexOf('data-testid="spaces-cabinet-add-container-cab-1"')).toBeLessThan(
      html.indexOf('data-testid="spaces-cabinet-model-cab-1"'),
    );
  });

  it("后台重取失败时保留房间/柜子旧内容，并显示「同步失败」细条", async () => {
    mountSpaces({
      failWith: new AppError({ code: "INTERNAL", status: 503, title: "服务暂时不可用" }),
    });
    try {
      await waitFor(() =>
        expect(screen.getByTestId("sync-indicator").getAttribute("data-tone")).toBe("failed"),
      );
      expect(screen.getAllByText("书房").length).toBeGreaterThan(0);
      expect(screen.getAllByText("文件柜").length).toBeGreaterThan(0);
      expect(screen.getByTestId("sync-indicator").textContent).toContain("同步失败");
      expect(screen.getByTestId("sync-indicator-retry")).toBeTruthy();
      // 未整页报错。
      expect(screen.queryByText("操作没有完成")).toBeNull();
    } finally {
      cleanup();
    }
  });

  it("没有缓存时渲染静默骨架，不出现整页加载文案，也不显示同步细条", () => {
    const html = renderSpaces({ withData: false });
    expect(html).toContain('data-silent="1"');
    expect(html).not.toContain("正在加载空间");
    expect(html).not.toContain('data-testid="sync-indicator"');
  });
});

describe("概览摘要卡", () => {
  it("标题、统计与收件箱入口在同一张卡内，标题不再落在卡外", () => {
    const html = renderSpaces({ inboxItems: 2 });

    // panel 变体：整块（标题 + 正文）共用一个卡片表面。
    expect(html).toContain('data-testid="spaces-overview"');
    expect(html).toContain('data-variant="panel"');
    expect(html).toContain('data-testid="spaces-stats"');
    expect(html).toContain('data-testid="spaces-inbox-action"');
    // 标题在卡片结构内部（head 与 body 同级），不是独立的卡外 section-header。
    expect(html).toMatch(/data-testid="spaces-overview"[^>]*>[\s\S]*card-section__head[\s\S]*card-section__body/u);
  });

  it("没有待归位时不渲染收件箱入口，统计里的待归位为 0 件", () => {
    const html = renderSpaces({ inboxItems: 0 });

    expect(html).not.toContain('data-testid="spaces-inbox-action"');
    expect(html).toContain("0 件");
  });
});

describe("房间卡就地定位", () => {
  it("点房间卡只滚动并给出定位反馈，不改变 URL、不跳「房间管理」", async () => {
    const proto = Element.prototype as Element & { scrollIntoView?: (options?: ScrollIntoViewOptions) => void };
    const original = proto.scrollIntoView;
    const scrollIntoView = vi.fn();
    proto.scrollIntoView = scrollIntoView;
    try {
      mountSpaces();
      const roomCard = screen.getByTestId("spaces-room-card-room-1");
      fireEvent.click(roomCard);

      expect(scrollIntoView).toHaveBeenCalledTimes(1);
      expect(scrollIntoView.mock.calls[0]?.[0]).toMatchObject({ behavior: "smooth", block: "start" });
      // 同页定位不产生导航：地址仍是 /spaces。
      expect(screen.getByTestId("location-probe").textContent).toBe("/spaces");
      // 读屏播报与描边类作为可见反馈。
      await waitFor(() =>
        expect(screen.getByTestId("spaces-room-focus-status").textContent).toContain("已定位到「书房」"),
      );
      await waitFor(() => {
        const group = document.getElementById("spaces-room-room-1");
        expect(group?.querySelector(".focus-flash")).not.toBeNull();
      });
    } finally {
      proto.scrollIntoView = original;
      cleanup();
    }
  });
});
