// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { SearchResponse, AiSearchResponse } from "@guiwei/shared";

import { createAppQueryClient } from "../data/query/query-client";
import { QK } from "../data/query/query-keys";
import { createMemoryDataSource } from "../data/datasource/memory-datasource";
import { DataSourceProvider } from "../data/datasource/context";
import { PlatformProvider } from "../platform/PlatformContext";
import { SessionProvider } from "../app/providers/SessionProvider";
import { AppError } from "../data/http/app-error";
import { FindScreen } from "./Find";

const response = SearchResponse.parse({
  items: [
    {
      itemId: "item-1",
      name: "护照",
      category: "证件",
      thumbUrl: null,
      status: "stored",
      location: {
        roomId: "room-1",
        roomName: "书房",
        cabinetId: "cab-1",
        cabinetName: "抽屉柜",
        cellKey: "cell-1",
        containerId: null,
        pathText: "书房 · 抽屉柜 · 第 2 层",
      },
      deepLink: "/cabinets/cab-1?focus=item-1&cell=cell-1",
      score: 0.94,
      matchReason: "name",
      matchedTerms: ["护照"],
    },
    {
      itemId: "item-2",
      name: "旧护照",
      category: "证件",
      thumbUrl: null,
      status: "stored",
      location: {
        roomId: "room-1",
        roomName: "书房",
        cabinetId: "cab-2",
        cabinetName: "文件柜",
        cellKey: "cell-2",
        containerId: null,
        pathText: "书房 · 文件柜 · 第 1 层",
      },
      deepLink: "/cabinets/cab-2?focus=item-2",
      score: 0.7,
      matchReason: "alias",
      matchedTerms: ["护照"],
    },
  ],
  nextCursor: null,
  hasMore: false,
  mode: "keyword",
  usedAI: false,
  suggestions: [],
});

/** 找到关键词检索的 infinite 缓存键（与 useSearchQuery 保持一致）。 */
function keywordKey(query: string) {
  return [...QK.search.text(query), "infinite"];
}

/** 用预置缓存渲染找物页；不触网。 */
function renderFind({
  path = "/find?q=护照",
  data = response,
  failWith = null,
}: {
  path?: string;
  data?: SearchResponse | null;
  failWith?: AppError | null;
} = {}) {
  // 本文件验证渲染与同步细条分支：预置缓存固定为新近（staleTime>0），避免挂载校验的
  // 乐观 fetching 状态抢占细条断言；「核心资源挂载即校验」策略由数据层测试覆盖。
  const queryClient = createAppQueryClient({
    persistence: false,
    overrides: { defaultOptions: { queries: { retry: false, staleTime: 60_000 } } },
  });
  if (data) {
    const key = keywordKey("护照");
    queryClient.setQueryData(key, { pages: [data], pageParams: [null] });
    if (failWith) {
      // 模拟后台重取失败但旧内容仍在缓存：页面应保留命中卡，由细条提示同步失败。
      queryClient.getQueryCache().find({ queryKey: key })?.setState({
        status: "error",
        fetchStatus: "idle",
        error: failWith,
        errorUpdatedAt: Date.now(),
      });
    }
  }
  const element = (
    <MemoryRouter initialEntries={[path]}>
      <QueryClientProvider client={queryClient}>
        <DataSourceProvider dataSource={createMemoryDataSource()}>
          <PlatformProvider kind="iphone">
            <SessionProvider>
              <FindScreen />
            </SessionProvider>
          </PlatformProvider>
        </DataSourceProvider>
      </QueryClientProvider>
    </MemoryRouter>
  );
  const html = renderToStaticMarkup(element);
  return { html, queryClient, element };
}

describe("找物页 3D 入口", () => {
  it("结果页在命中分组末行渲染「在 3D 柜子里打开看看」，目标取第一个结果的深链", () => {
    const { html } = renderFind();
    expect(html).toContain('data-testid="find-open-3d"');
    expect(html).toContain("在 3D 柜子里打开看看");
    // 命中行：整行点击进详情，行内只有「带我去」；生成模型收进物品详情，不再堆在结果行。
    expect(html).toContain('data-testid="find-result-item-1"');
    expect(html).toContain('data-testid="find-result-deeplink-item-1"');
    expect(html).not.toContain('data-testid="find-result-model-item-1"');
    expect(html).not.toContain('data-testid="find-result-open-item-1"');
    // 3D 入口在命中列表之后（分组末行）。
    const listIndex = html.indexOf('data-testid="find-results"');
    const entryIndex = html.indexOf('data-testid="find-open-3d"');
    expect(entryIndex).toBeGreaterThan(listIndex);
  });

  it("第一个结果缺少站内深链时不渲染 3D 入口，命中卡仍可用", () => {
    const unsafe = SearchResponse.parse({
      ...response,
      items: [{ ...response.items[0], deepLink: "https://evil.example/cabinet" }],
    });
    const { html } = renderFind({ data: unsafe });
    expect(html).not.toContain('data-testid="find-open-3d"');
    expect(html).toContain('data-testid="find-result-item-1"');
  });
});

describe("找物页同步细条", () => {
  it("后台重取失败时保留旧命中卡，并显示「同步失败 · 重试」", async () => {
    const { element } = renderFind({
      failWith: new AppError({ code: "INTERNAL", status: 503, title: "检索服务暂时不可用" }),
    });
    render(element);
    try {
      await waitFor(() =>
        expect(screen.getByTestId("sync-indicator").getAttribute("data-tone")).toBe("failed"),
      );
      expect(screen.getByTestId("find-result-item-1")).toBeTruthy();
      expect(screen.getByTestId("find-open-3d")).toBeTruthy();
      expect(screen.getByTestId("sync-indicator").textContent).toContain("同步失败");
      expect(screen.getByTestId("sync-indicator-retry")).toBeTruthy();
      // 不整页报错：错误面板不出现。
      expect(screen.queryByText("操作没有完成")).toBeNull();
    } finally {
      cleanup();
    }
  });

  it("零命中使用 PageState 空态，建议词与添加物品入口保留", () => {
    const empty = SearchResponse.parse({
      ...response,
      items: [],
      suggestions: ["露营头灯", "护照"],
    });
    const { html } = renderFind({ data: empty });
    expect(html).toContain('data-testid="find-empty"');
    expect(html).toContain('data-testid="find-empty-suggestions"');
    expect(html).toContain("没有找到这件东西");
    expect(html).toContain("添加物品");
    expect(html).not.toContain('data-testid="find-result-');
  });

  it("AI 模式重取失败时保留旧 AI 结果，不切到关键词空态", async () => {
    const aiResponse = AiSearchResponse.parse({
      query: {
        intent: "找护照",
        keywords: ["护照"],
        filters: {},
        confidence: 0.88,
        usedAI: true,
      },
      results: response.items,
      answer: "护照在书房抽屉柜第 2 层。",
      mode: "hybrid",
      fallback: null,
      suggestions: [],
    });
    // 本文件验证渲染与同步细条分支：预置缓存固定为新近（staleTime>0），避免挂载校验的
  // 乐观 fetching 状态抢占细条断言；「核心资源挂载即校验」策略由数据层测试覆盖。
  const queryClient = createAppQueryClient({
    persistence: false,
    overrides: { defaultOptions: { queries: { retry: false, staleTime: 60_000 } } },
  });
    const aiKey = ["ai", "search", "护照"];
    queryClient.setQueryData(aiKey, aiResponse);
    queryClient.getQueryCache().find({ queryKey: aiKey })?.setState({
      status: "error",
      fetchStatus: "idle",
      error: new AppError({ code: "INTERNAL", status: 503, title: "AI 暂时不可用" }),
      errorUpdatedAt: Date.now(),
    });
    render(
      <MemoryRouter initialEntries={["/find?q=护照&mode=ai"]}>
        <QueryClientProvider client={queryClient}>
          <DataSourceProvider dataSource={createMemoryDataSource()}>
            <PlatformProvider kind="iphone">
              <SessionProvider>
                <FindScreen />
              </SessionProvider>
            </PlatformProvider>
          </DataSourceProvider>
        </QueryClientProvider>
      </MemoryRouter>,
    );
    try {
      await waitFor(() =>
        expect(screen.getByTestId("sync-indicator").getAttribute("data-tone")).toBe("failed"),
      );
      expect(screen.getByTestId("find-ai-card")).toBeTruthy();
      expect(screen.getByTestId("find-result-item-1")).toBeTruthy();
      expect(screen.getByText("护照在书房抽屉柜第 2 层。")).toBeTruthy();
      // 不切到关键词空态。
      expect(screen.queryByText("没有找到这件东西")).toBeNull();
    } finally {
      cleanup();
    }
  });
});
