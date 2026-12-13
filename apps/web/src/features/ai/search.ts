/**
 * AI 找物（自然语言）接入。
 *
 * 职责：调用 `POST /ai/search` 并把真实 AI 结果映射为徽标与说明；结果命中项复用检索
 * `SearchHit`，位置路径与深链全部来自服务端。
 *
 * 契约（`docs/architecture/implementation/ai-results-contract.md`）：
 * - 成功必须是真实 AI 结果：`query.usedAI=true`、`fallback=null`；零命中（`mode=empty`）也是
 *   合法 AI 结果，不伪造命中；
 * - 失败必须是明确错误（Problem 错误码/原因/requestId）；页面**不得**自动切换关键词检索；
 * - 「改用关键词搜索」只能由用户点击触发，并由页面持续标注“已退出 AI 能力”。
 */
import { useQuery } from "@tanstack/react-query";
import type { AiSearchResponse, SearchMode } from "@guiwei/shared";

import { useDataSource } from "../../data/datasource/context";
import { AppError, isAppError } from "../../data/http/app-error";
import { QK, STALE_TIMES } from "../../data/index";

/** AI 找物失败标题；具体原因由 Problem 错误补充。 */
export const AI_SEARCH_FAILED_NOTICE = "AI 找物没有完成。";

/** 用户点击「改用关键词搜索」后的持续标注（必须可见）。 */
export const AI_KEYWORD_EXIT_NOTICE =
  "已退出 AI 能力，使用关键词搜索；以下结果是普通关键词匹配，未使用 AI。";

/** AI 找物失败详情。 */
export interface AiSearchFailure {
  /** 面向用户的可读原因。 */
  message: string;
  /** 稳定错误码（Problem.code）。 */
  code: string;
  /** 服务端 requestId；网络失败时可为空。 */
  requestId: string | null;
  /** 是否建议重试。 */
  retryable: boolean;
  /** 限流/配额建议等待秒数。 */
  retryAfterSeconds: number | null;
}

/** AI 找物徽标。 */
export interface AiSearchBadge {
  tone: "ai" | "plain";
  text: string;
}

/**
 * 判断响应是否为真实 AI 结果。
 *
 * @param response 服务端 `AiSearchResponse`。
 * @returns 仅 `query.usedAI=true` 且 `fallback=null` 时为 true；旧服务端降级响应一律视为无效。
 */
export function isRealAiSearch(response: AiSearchResponse): boolean {
  return response.query.usedAI === true && response.fallback === null;
}

/** 徽标：只有真实 AI 结果才显示「AI 已参与」；无效结果明确标为未采用。 */
export function aiSearchBadge(response: AiSearchResponse): AiSearchBadge {
  if (!isRealAiSearch(response)) {
    return { tone: "plain", text: "AI 结果无效 · 未采用" };
  }
  return { tone: "ai", text: "AI 已理解并参与检索" };
}

/** 检索模式文案（复用 SearchMode 词汇，避免页面自行拼装）。 */
export function aiSearchModeText(mode: SearchMode): string {
  switch (mode) {
    case "hybrid":
      return "语义 + 关键词";
    case "fuzzy":
      return "模糊匹配";
    case "keyword":
      return "关键词";
    case "empty":
      return "无匹配";
  }
}

/** AI 意图关键词：去重后最多 6 个，空数组时不渲染。 */
export function aiSearchKeywords(response: AiSearchResponse): string[] {
  return [...new Set(response.query.keywords.map((keyword) => keyword.trim()).filter(Boolean))].slice(
    0,
    6,
  );
}

/** 一句话答案：服务端为空就返回 null，不由前端拼“找到 N 件”冒充 AI 答案。 */
export function aiSearchAnswer(response: AiSearchResponse): string | null {
  const answer = response.answer?.trim();
  return answer ? answer : null;
}

/** 把 AI 请求失败归一为可展示的原因；不生成“已改用关键词”之类的自动降级文案。 */
export function aiSearchFailure(error: unknown): AiSearchFailure {
  if (isAppError(error)) {
    const requestId = error.requestId ?? null;
    const retryAfterSeconds = error.retryAfter ?? null;
    if (error.status === 403) {
      return {
        message: "当前成员没有 AI 找物权限；请联系家庭管理员授予。",
        code: error.code,
        requestId,
        retryable: false,
        retryAfterSeconds,
      };
    }
    if (error.status === 429 && error.code === "QUOTA_EXCEEDED") {
      return {
        message: "AI 找物额度已用完；下个周期重置后恢复。",
        code: error.code,
        requestId,
        retryable: false,
        retryAfterSeconds,
      };
    }
    if (error.status === 429) {
      const wait = retryAfterSeconds !== null ? `约 ${retryAfterSeconds} 秒后` : "稍后";
      return {
        message: `AI 找物请求太频繁；请${wait}再试。`,
        code: error.code,
        requestId,
        retryable: true,
        retryAfterSeconds,
      };
    }
    if (error.status === 0) {
      return {
        message: "AI 服务暂时无法连接；请检查网络后重试。",
        code: error.code,
        requestId,
        retryable: true,
        retryAfterSeconds,
      };
    }
    if (error.status === 503 || error.status === 422) {
      return {
        message:
          error.detail?.trim() ||
          `AI 找物暂不可用（${error.status}）；可以重试，或由你选择改用关键词搜索。`,
        code: error.code,
        requestId,
        retryable: true,
        retryAfterSeconds,
      };
    }
    return {
      message: error.detail?.trim() || "AI 找物没有完成，请稍后重试。",
      code: error.code,
      requestId,
      retryable: error.status >= 500,
      retryAfterSeconds,
    };
  }
  return {
    message: AI_SEARCH_FAILED_NOTICE,
    code: "INTERNAL",
    requestId: null,
    retryable: true,
    retryAfterSeconds: null,
  };
}

/**
 * AI 找物查询；空查询不发起请求。
 *
 * @remarks 200 但没有真实 AI 结果属于契约违规：转成 `AI_UNAVAILABLE` 错误，页面不会把关键词
 * 结果伪装成 AI 结果，也不会自动切换检索路径。
 */
export function useAiSearchQuery(q: string) {
  const dataSource = useDataSource();
  const keyword = q.trim();
  return useQuery({
    queryKey: QK.ai.search(keyword),
    enabled: keyword.length > 0,
    staleTime: STALE_TIMES.search,
    queryFn: async ({ signal }) => {
      const result = await dataSource.ai.search({ q: keyword, limit: 20 }, { signal });
      const data = result.data as AiSearchResponse;
      if (!isRealAiSearch(data)) {
        throw new AppError({
          code: "AI_UNAVAILABLE",
          status: 503,
          title: "AI 结果无效",
          detail: "服务端没有返回真实 AI 结果（usedAI=false 或 fallback 非空）；请重试或改用手动关键词搜索。",
        });
      }
      return data;
    },
  });
}
