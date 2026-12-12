/**
 * DEV 预览检索夹具（仅 DEV）。
 *
 * 用途：`/find` 在没有后端时验证命中卡（pathText/deepLink/thumbUrl/score/matchReason）、
 * 游标、零结果建议词与 AI 降级徽标；命中项与首页/物品夹具使用同一批物品 id。
 *
 * 边界：只做关键词/别名匹配，不实现拼音与向量检索；`mode=empty` 时绝不伪造命中。
 */
import { SearchResponse, SuggestResponse, type SearchHit, type SearchResponse as SearchResponseType } from "@guiwei/shared";

import type { SearchApi } from "../types";

/** 内联缩略图（与物品夹具同源，避免图片请求 404）。 */
const THUMB =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='96' height='96'%3E%3Crect width='96' height='96' rx='16' fill='%23c9805c'/%3E%3Ccircle cx='48' cy='44' r='18' fill='%23f4e9d8'/%3E%3Crect x='30' y='64' width='36' height='8' rx='4' fill='%23f4e9d8'/%3E%3C/svg%3E";

/** 预览命中描述：名称/别名/位置与深链。 */
interface PreviewSearchEntry {
  hit: SearchHit;
  keywords: string[];
  aliases: string[];
}

const ENTRIES: PreviewSearchEntry[] = [
  {
    hit: {
      itemId: "item-preview-camping",
      name: "露营头灯",
      category: "户外 / 照明",
      thumbUrl: THUMB,
      status: "stored",
      location: {
        roomId: "room-bedroom",
        roomName: "次卧",
        cabinetId: "cab-bedroom-wardrobe",
        cabinetName: "次卧衣柜",
        cellKey: null,
        containerId: "box-cab-bedroom-wardrobe",
        pathText: "次卧 · 次卧衣柜 · 第 1 层 · 露营装备盒",
      },
      deepLink: "/cabinets/cab-bedroom-wardrobe?focus=item-preview-camping",
      score: 0.92,
      matchReason: "name",
      matchedTerms: ["露营头灯"],
    },
    keywords: ["露营", "头灯", "照明", "户外", "灯"],
    aliases: ["头灯", "手电"],
  },
  {
    hit: {
      itemId: "item-preview-passport",
      name: "护照",
      category: "证件 / 旅行",
      thumbUrl: null,
      status: "stored",
      location: {
        roomId: null,
        roomName: null,
        cabinetId: null,
        cabinetName: null,
        cellKey: null,
        containerId: null,
        pathText: "待归位",
      },
      deepLink: "/items/item-preview-passport",
      score: 0.85,
      matchReason: "name",
      matchedTerms: ["护照"],
    },
    keywords: ["护照", "证件", "旅行", "签证"],
    aliases: ["通行证", "本子"],
  },
  {
    hit: {
      itemId: "item-preview-mug",
      name: "保温杯",
      category: "厨房 / 饮用",
      thumbUrl: null,
      status: "stored",
      location: {
        roomId: "room-hall",
        roomName: "玄关",
        cabinetId: "cab-hall-shoe",
        cabinetName: "玄关鞋柜",
        cellKey: null,
        containerId: null,
        pathText: "玄关 · 玄关鞋柜",
      },
      deepLink: "/cabinets/cab-hall-shoe?focus=item-preview-mug",
      score: 0.78,
      matchReason: "fuzzy",
      matchedTerms: ["保温杯"],
    },
    keywords: ["保温杯", "杯子", "厨房", "喝水"],
    aliases: ["水杯", "随行杯"],
  },
];

/** 创建预览检索端口；`searchAi` 控制是否返回 AI 参与标记。 */
export function createPreviewSearchApi(options: { searchAi: boolean }): Pick<SearchApi, "search" | "suggest"> {
  return {
    async search(query) {
      const keyword = query.q.trim();
      const matches = ENTRIES.filter((entry) => {
        const haystack = [entry.hit.name, entry.hit.category ?? "", ...entry.keywords, ...entry.aliases]
          .join(" ")
          .toLowerCase();
        return keyword
          .toLowerCase()
          .split(/\s+/u)
          .filter(Boolean)
          .some((term) => haystack.includes(term));
      }).map((entry) => ({
        ...entry.hit,
        matchReason: entry.hit.name.includes(keyword)
          ? ("name" as const)
          : entry.aliases.includes(keyword)
            ? ("alias" as const)
            : ("fuzzy" as const),
        matchedTerms: [keyword],
      }));

      const response: SearchResponseType = SearchResponse.parse({
        items: matches,
        nextCursor: null,
        hasMore: false,
        mode: matches.length === 0 ? "empty" : options.searchAi ? "hybrid" : "keyword",
        usedAI: options.searchAi && matches.length > 0,
        suggestions:
          matches.length === 0
            ? ["露营头灯", "护照", "保温杯", "旅行充电器"]
            : [],
      });
      return { data: response, etag: null, notModified: false as const };
    },

    async suggest(query) {
      const keyword = query.q?.trim().toLowerCase() ?? "";
      const candidates = [
        { text: "上次露营用的头灯在哪", type: "history" as const },
        { text: "护照放哪了", type: "history" as const },
        { text: "露营头灯", type: "item" as const },
        { text: "户外 / 照明", type: "category" as const },
        { text: "随行杯", type: "alias" as const },
      ];
      const filtered = keyword
        ? candidates.filter((candidate) => candidate.text.toLowerCase().includes(keyword))
        : candidates;
      return {
        data: SuggestResponse.parse({ suggestions: filtered.slice(0, query.limit ?? 5) }),
        etag: null,
        notModified: false as const,
      };
    },
  };
}
