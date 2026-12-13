import { describe, expect, it } from "vitest";
import type { SearchHit, SearchResponse } from "@guiwei/shared";

import { AppError } from "../../data/http/app-error";
import {
  describeSearchError,
  findPageState,
  firstResultDeepLink,
  hitThumb,
  matchReasonLabel,
  safeDeepLink,
  scoreText,
  searchAiBadge,
  searchModeText,
  searchSuggestions,
  suggestTypeLabel,
} from "./model";

/** 命中夹具（只覆盖视图模型字段）。 */
function hit(overrides: Partial<SearchHit> = {}): SearchHit {
  return {
    itemId: "item-1",
    name: "露营头灯",
    category: "户外 / 照明",
    thumbUrl: "data:image/svg+xml,thumb",
    status: "stored",
    location: {
      roomId: "room-1",
      roomName: "次卧",
      cabinetId: "cab-1",
      cabinetName: "衣柜",
      cellKey: "cell-1",
      containerId: null,
      pathText: "次卧 · 衣柜 · 第 1 层",
    },
    deepLink: "/cabinets/cab-1?focus=item-1",
    score: 0.92,
    matchReason: "name",
    matchedTerms: ["露营"],
    ...overrides,
  };
}

/** 响应夹具。 */
function response(overrides: Partial<SearchResponse> = {}): SearchResponse {
  return {
    items: [hit()],
    nextCursor: null,
    hasMore: false,
    mode: "keyword",
    usedAI: false,
    suggestions: [],
    ...overrides,
  };
}

describe("找物视图模型", () => {
  it("匹配原因与建议来源有中文文案", () => {
    expect(matchReasonLabel("alias")).toBe("别名命中");
    expect(matchReasonLabel("semantic")).toBe("语义匹配");
    expect(matchReasonLabel(null)).toBe("关键词");
    expect(suggestTypeLabel("history")).toBe("最近搜索");
  });

  it("检索模式与 AI 徽标按 usedAI 区分", () => {
    expect(searchModeText("keyword", false)).toBe("关键词匹配");
    expect(searchModeText("hybrid", false)).toBe("AI + 关键词");
    expect(searchAiBadge("keyword", false).tone).toBe("plain");
    expect(searchAiBadge("hybrid", true).tone).toBe("ai");
  });

  it("零结果建议词优先使用服务端值，缺省给通用提示", () => {
    expect(searchSuggestions(response({ suggestions: ["露营灯"] }))).toEqual(["露营灯"]);
    expect(searchSuggestions(response({ mode: "empty" }))).toEqual([
      "试试物品名",
      "试试分类名",
      "直接拍照添加",
    ]);
  });

  it("深链只接受站内绝对路径", () => {
    expect(safeDeepLink(hit())).toBe("/cabinets/cab-1?focus=item-1");
    expect(safeDeepLink(hit({ deepLink: "https://evil.example/x" }))).toBeNull();
    expect(safeDeepLink(hit({ deepLink: "//evil.example/x" }))).toBeNull();
  });

  it("分数展示与缩略图回退", () => {
    expect(scoreText(0.923)).toBe("92%");
    expect(scoreText(4.2)).toBe("4.20");
    expect(scoreText(Number.NaN)).toBe("—");
    expect(hitThumb(hit())).toContain("data:image");
    expect(hitThumb(hit({ thumbUrl: null }))).toBeNull();
  });

  it("检索失败文案区分限流与服务故障", () => {
    expect(
      describeSearchError(new AppError({ code: "RATE_LIMITED", status: 429, title: "限流", detail: "" })),
    ).toContain("太频繁");
    expect(
      describeSearchError(new AppError({ code: "INTERNAL", status: 503, title: "故障", detail: "" })),
    ).toContain("暂时不可用");
  });
});

describe("找物 3D 入口与页面态", () => {
  it("3D 入口取第一个命中的服务端深链（含 focus 定位参数）", () => {
    expect(firstResultDeepLink([hit({ deepLink: "/cabinets/cab-9?focus=item-9&cell=cell-9" })])).toBe(
      "/cabinets/cab-9?focus=item-9&cell=cell-9",
    );
    expect(firstResultDeepLink([])).toBeNull();
  });

  it("第一个结果没有站内深链时不渲染 3D 入口，避免跳错柜体", () => {
    expect(firstResultDeepLink([hit({ deepLink: "https://evil.example/cab" })])).toBeNull();
    expect(firstResultDeepLink([hit({ deepLink: "//evil.example/cab" })])).toBeNull();
  });

  it("零结果、加载与错误态按查询状态裁决", () => {
    const base = {
      hasFamily: true,
      submitted: "护照",
      online: true,
      hasActiveData: false,
      activeLoading: false,
      activeError: false,
      hitCount: 0,
    };
    expect(findPageState({ ...base, activeLoading: true })).toBe("loading");
    expect(findPageState({ ...base, activeError: true })).toBe("error");
    expect(findPageState(base)).toBe("empty");
    expect(findPageState({ ...base, hasActiveData: true, hitCount: 1 })).toBe("ready");
    expect(findPageState({ ...base, hasFamily: false })).toBe("permission-denied");
    expect(findPageState({ ...base, submitted: "" })).toBe("ready");
    expect(findPageState({ ...base, online: false })).toBe("offline-readonly");
  });

  it("后台重取失败且已有旧内容时保持 ready，不整页报错", () => {
    expect(
      findPageState({
        hasFamily: true,
        submitted: "护照",
        online: true,
        hasActiveData: true,
        activeLoading: false,
        activeError: true,
        hitCount: 2,
      }),
    ).toBe("ready");
  });
});
