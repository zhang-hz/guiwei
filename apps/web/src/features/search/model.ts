/**
 * 找物检索视图模型。
 *
 * 职责：命中项的匹配原因/位置/深链文案、检索模式与 AI 徽标、零结果建议词与错误文案。
 * 边界：`pathText`/`deepLink` 由服务端生成，客户端不拼位置路径；`mode=empty` 不伪造命中。
 */
import type { SearchHit, SearchMode, SearchResponse } from "@guiwei/shared";

import { isAppError } from "../../data/http/app-error";

/** 匹配原因中文名；零结果为 null。 */
export function matchReasonLabel(reason: SearchHit["matchReason"]): string {
  switch (reason) {
    case "name":
      return "名称命中";
    case "alias":
      return "别名命中";
    case "pinyin":
      return "拼音命中";
    case "fuzzy":
      return "模糊匹配";
    case "semantic":
      return "语义匹配";
    default:
      return "关键词";
  }
}

/** 检索模式文案；`usedAI=false` 时明确说明只有关键词。 */
export function searchModeText(mode: SearchMode, usedAI: boolean): string {
  if (usedAI || mode === "hybrid") return "AI + 关键词";
  if (mode === "fuzzy") return "模糊匹配";
  if (mode === "empty") return "没有匹配";
  return "关键词匹配";
}

/** AI 徽标：开启/降级两种文案。 */
export function searchAiBadge(mode: SearchMode, usedAI: boolean): { text: string; tone: "ai" | "plain" } {
  if (usedAI || mode === "hybrid") return { text: "AI 已参与理解", tone: "ai" };
  return { text: "仅关键词检索", tone: "plain" };
}

/** 零结果建议词；服务端为空时给通用提示（不伪造具体命中）。 */
export function searchSuggestions(response: SearchResponse | undefined): string[] {
  if (!response) return [];
  if (response.suggestions.length > 0) return response.suggestions;
  return response.mode === "empty" ? ["试试物品名", "试试分类名", "直接拍照添加"] : [];
}

/** 服务端深链只接受站内绝对路径，避免把未知协议交给路由。 */
export function safeDeepLink(hit: SearchHit): string | null {
  if (hit.deepLink.startsWith("/") && !hit.deepLink.startsWith("//")) return hit.deepLink;
  return null;
}

/**
 * 「在 3D 柜子里打开看看」的目标：取第一个命中项的服务端深链。
 *
 * 只使用服务端生成的深链（含 `focus`/`cell` 参数），不在客户端拼柜体路径；
 * 第一条结果没有可用深链时不渲染入口，避免把用户带到错误柜体。
 */
export function firstResultDeepLink(hits: readonly SearchHit[]): string | null {
  const first = hits[0];
  return first ? safeDeepLink(first) : null;
}

/** 找物页面状态；与 PageState 七态词汇一致。 */
export type FindPageState =
  | "loading"
  | "ready"
  | "empty"
  | "error"
  | "offline-readonly"
  | "permission-denied"
  | "conflict";

/** 找物页面态输入：由页面把查询对象归一成布尔值，模型只负责状态裁决。 */
export interface FindPageStateInput {
  /** 会话已就绪但没有家庭（权限不足）。 */
  hasFamily: boolean;
  /** 已提交的检索词；空串表示发现页。 */
  submitted: string;
  online: boolean;
  /** 当前检索路径是否已有可用数据（含缓存/旧内容）。 */
  hasActiveData: boolean;
  /** 首次加载中（无可用内容）。 */
  activeLoading: boolean;
  /** 当前检索路径失败。 */
  activeError: boolean;
  hitCount: number;
}

/**
 * 找物页面态裁决。
 *
 * 关键边界：旧内容存在时，后台重取失败不进入整页 `error`——保留命中卡，
 * 由顶部「同步失败 · 重试」细条提示；只有完全无内容时才渲染错误页。
 */
export function findPageState(input: FindPageStateInput): FindPageState {
  if (!input.hasFamily) return "permission-denied";
  if (input.submitted.length === 0) return "ready";
  if (!input.online && !input.hasActiveData) return "offline-readonly";
  if (!input.hasActiveData) {
    if (input.activeLoading) return "loading";
    if (input.activeError) return "error";
  }
  if (!input.online) return "offline-readonly";
  if (input.hitCount === 0) return "empty";
  return "ready";
}

/** 相关度展示：服务端分数无固定量纲，限制小数位并给出百分比语义。 */
export function scoreText(score: number): string {
  if (!Number.isFinite(score)) return "—";
  return score >= 0 && score <= 1 ? `${Math.round(score * 100)}%` : score.toFixed(2);
}

/** 命中缩略图：优先服务端缩略图，缺失时页面回退图标。 */
export function hitThumb(hit: SearchHit): string | null {
  return hit.thumbUrl;
}

/** 检索失败的可读原因。 */
export function describeSearchError(error: unknown): string {
  if (isAppError(error)) {
    if (error.status === 429) return "搜索太频繁，请稍后再试。";
    if (error.status === 400 || error.status === 422) return "搜索词不合法，换个说法再试。";
    if (error.status >= 500) return "检索服务暂时不可用，请稍后重试。";
    return error.title || "检索失败，请稍后重试。";
  }
  if (error instanceof Error && error.message) return error.message;
  return "检索失败，请稍后重试。";
}

/** 建议词来源文案（历史/别名/物品/分类）。 */
export function suggestTypeLabel(type: "history" | "alias" | "item" | "category"): string {
  switch (type) {
    case "history":
      return "最近搜索";
    case "alias":
      return "别名";
    case "item":
      return "物品";
    case "category":
      return "分类";
  }
}
