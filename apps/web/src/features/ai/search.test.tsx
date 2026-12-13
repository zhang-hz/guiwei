import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { QueryClientProvider } from "@tanstack/react-query";
import { AiSearchResponse } from "@guiwei/shared";

import { AppError } from "../../data/http/app-error";
import { createMemoryDataSource } from "../../data/datasource/memory-datasource";
import { DataSourceProvider } from "../../data/datasource/context";
import { createAppQueryClient } from "../../data/query/query-client";
import { QK } from "../../data/query/query-keys";
import { PlatformProvider } from "../../platform/PlatformContext";
import { SessionProvider } from "../../app/providers/SessionProvider";
import { FindScreen } from "../../screens/Find";
import {
  aiSearchAnswer,
  aiSearchBadge,
  aiSearchFailure,
  aiSearchKeywords,
  aiSearchModeText,
  isRealAiSearch,
} from "./search";

const hit = {
  itemId: "item-passport",
  name: "护照",
  category: "证件",
  thumbUrl: null,
  status: "stored" as const,
  location: {
    roomId: "room-hall",
    roomName: "玄关",
    cabinetId: "cab-hall",
    cabinetName: "鞋柜",
    cellKey: "cell-2",
    containerId: null,
    pathText: "玄关 · 鞋柜 · 第 2 层",
  },
  deepLink: "/cabinets/cab-hall?focus=item-passport",
  score: 0.92,
  matchReason: "semantic" as const,
  matchedTerms: ["护照"],
};

const hybrid = AiSearchResponse.parse({
  query: {
    intent: "找证件",
    keywords: ["护照", "证件", "护照"],
    filters: {},
    confidence: 0.88,
    usedAI: true,
  },
  results: [hit],
  answer: "护照在玄关鞋柜第 2 层。",
  mode: "hybrid",
  fallback: null,
  suggestions: [],
});

/** 旧服务端可能返回的 200 降级响应：必须被视为无效，不得展示为 AI 结果。 */
const degraded = AiSearchResponse.parse({
  query: {
    intent: "关键词检索",
    keywords: ["护照"],
    filters: {},
    confidence: 0,
    usedAI: false,
  },
  results: [hit],
  answer: null,
  mode: "keyword",
  fallback: "keyword",
  suggestions: ["证件", "旅行"],
});

/** 渲染找物页；只预置查询缓存，不触网。 */
function renderFind(entry: string, aiResponse: AiSearchResponse) {
  const client = createAppQueryClient({ persistence: false });
  const query = new URLSearchParams(entry.split("?")[1] ?? "").get("q") ?? "";
  client.setQueryData(QK.ai.search(query), aiResponse);
  const dataSource = createMemoryDataSource({
    search: {
      suggest: async () => ({
        data: { suggestions: [] },
        etag: null,
        notModified: false as const,
      }),
    },
  });
  return renderToStaticMarkup(
    <MemoryRouter initialEntries={[entry]}>
      <QueryClientProvider client={client}>
        <DataSourceProvider dataSource={dataSource}>
          <PlatformProvider kind="iphone">
            <SessionProvider>
              <FindScreen />
            </SessionProvider>
          </PlatformProvider>
        </DataSourceProvider>
      </QueryClientProvider>
    </MemoryRouter>,
  );
}

describe("AI 找物视图模型", () => {
  it("AI 参与时显示 ai 徽标，答案为空时不伪造", () => {
    expect(isRealAiSearch(hybrid)).toBe(true);
    expect(aiSearchBadge(hybrid)).toEqual({ tone: "ai", text: "AI 已理解并参与检索" });
    expect(aiSearchAnswer(hybrid)).toBe("护照在玄关鞋柜第 2 层。");
    expect(aiSearchAnswer({ ...hybrid, answer: "   " })).toBeNull();
    expect(aiSearchModeText("hybrid")).toBe("语义 + 关键词");
  });

  it("usedAI=false / fallback 非空的 200 响应不是真实 AI 结果", () => {
    expect(isRealAiSearch(degraded)).toBe(false);
    expect(aiSearchBadge(degraded)).toEqual({ tone: "plain", text: "AI 结果无效 · 未采用" });
  });

  it("关键词去重、去空并限制展示数量", () => {
    expect(aiSearchKeywords(hybrid)).toEqual(["护照", "证件"]);
  });

  it("AI 请求失败原因可读，且只提供用户可选的替代路径", () => {
    const forbidden = aiSearchFailure(
      new AppError({ code: "FORBIDDEN", status: 403, title: "无权限", requestId: "req-1" }),
    );
    expect(forbidden.message).toContain("没有 AI 找物权限");
    expect(forbidden).toMatchObject({ retryable: false, requestId: "req-1" });

    const unavailable = aiSearchFailure(
      new AppError({
        code: "AI_UNAVAILABLE",
        status: 503,
        title: "AI_UNAVAILABLE",
        detail: "AI 找物未开启",
        requestId: "req-2",
      }),
    );
    expect(unavailable.message).toBe("AI 找物未开启");
    expect(unavailable).toMatchObject({ retryable: true, requestId: "req-2" });

    const offline = aiSearchFailure(
      new AppError({ code: "INTERNAL", status: 0, title: "断网" }),
    );
    expect(offline.message).toContain("无法连接");
    expect(offline.message).not.toContain("已改用");
  });
});

describe("AI 找物结果渲染", () => {
  it("展示 AI 答案、意图关键词、命中卡与深链", () => {
    const html = renderFind("/find?q=%E6%8A%A4%E7%85%A7%E5%9C%A8%E5%93%AA&mode=ai", hybrid);
    expect(html).toContain('data-testid="find-ai-card"');
    expect(html).toContain('data-testid="find-ai-answer"');
    expect(html).toContain("护照在玄关鞋柜第 2 层。");
    expect(html).toContain("AI 已理解并参与检索");
    expect(html).toContain("护照");
    expect(html).toContain('data-testid="find-result-item-passport"');
    expect(html).toContain('data-testid="find-result-deeplink-item-passport"');
  });

  it("旧 200 降级响应显示明确错误，不展示关键词结果、不自动切换路径", () => {
    const html = renderFind("/find?q=%E6%8A%A4%E7%85%A7&mode=ai", degraded);
    expect(html).toContain('data-testid="find-ai-error"');
    expect(html).toContain("AI 找物没有完成");
    expect(html).toContain("AI 找物没有得到有效结果");
    expect(html).toContain("改用关键词搜索");
    expect(html).not.toContain('data-testid="find-ai-card"');
    expect(html).not.toContain('data-testid="find-result-item-passport"');
    expect(html).not.toContain("已改用关键词检索");
  });
});
