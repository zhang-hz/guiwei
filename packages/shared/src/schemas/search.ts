/**
 * 检索 DTO（data-and-api §7.9）。
 *
 * 职责：关键词/拼音/别名/模糊检索的查询、命中项、响应与建议；
 * 命中项自带完整位置路径与深链，客户端不拼接路径。
 *
 * 权威文档：`docs/architecture/implementation/data-and-api.md` §7.9、§6.5（搜索 limit ≤50）、
 * `docs/architecture/backend/search-and-ai.md`（排序与降级原则）。
 *
 * 约束：检索结果只来自本家庭；`mode=empty` 不伪造结果；`pathText` 由服务端共享函数生成。
 */
import { z } from 'zod';

import '../zod-config.js';

import { ItemStatus, SearchMode } from '../enums.js';
import { BooleanQuery, SORT_WHITELISTS } from './common.js';

/** 检索查询参数（关键词 + 位置/分类/标签/状态/收藏筛选，游标分页 limit ≤50）。 */
export const SearchQuery = z.strictObject({
  /** 关键词（1–200 字符，必填）。 */
  q: z.string().trim().min(1).max(200),
  /** 按房间筛选。 */
  roomId: z.string().optional(),
  /** 按柜体筛选。 */
  cabinetId: z.string().optional(),
  /** 按容器筛选。 */
  containerId: z.string().optional(),
  /** 按分类筛选。 */
  category: z.string().optional(),
  /** 按标签筛选。 */
  tag: z.string().optional(),
  /** 按状态筛选。 */
  status: ItemStatus.optional(),
  /** 只看收藏（成员级）。 */
  favorite: BooleanQuery.optional(),
  /** 每页条数（1–50，默认 20）。 */
  limit: z.coerce.number().int().min(1).max(50).default(20),
  /** 上一页返回的游标。 */
  cursor: z.string().max(512).optional(),
});
/** {@link SearchQuery} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type SearchQuery = z.infer<typeof SearchQuery>;

/** 检索命中项（含完整位置路径、深链与匹配原因）。 */
export const SearchHit = z.object({
  /** 物品 id。 */
  itemId: z.string(),
  /** 物品名称。 */
  name: z.string(),
  /** 分类路径（可空）。 */
  category: z.string().nullable(),
  /** 缩略图 URL（可空）。 */
  thumbUrl: z.string().nullable(),
  /** 物品状态。 */
  status: ItemStatus,
  /** 位置信息（服务端共享函数生成 pathText）。 */
  location: z.object({
    /** 房间 id（可空）。 */
    roomId: z.string().nullable(),
    /** 房间名称（可空）。 */
    roomName: z.string().nullable(),
    /** 柜体 id（可空）。 */
    cabinetId: z.string().nullable(),
    /** 柜体名称（可空）。 */
    cabinetName: z.string().nullable(),
    /** 格位 key（可空）。 */
    cellKey: z.string().nullable(),
    /** 容器 id（可空）。 */
    containerId: z.string().nullable(),
    /** 完整中文位置路径（如「书房 · 抽屉柜 · 第 2 层 · 文件盒」）。 */
    pathText: z.string(),
  }),
  /** 3D 深链（如 `/cabinets/cab?focus=item`）。 */
  deepLink: z.string(),
  /** 相关度分数。 */
  score: z.number(),
  /** 匹配原因；零结果为 null。 */
  matchReason: z.enum(['name', 'alias', 'pinyin', 'fuzzy', 'semantic']).nullable(),
  /** 命中的关键词。 */
  matchedTerms: z.array(z.string()),
});
/** {@link SearchHit} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type SearchHit = z.infer<typeof SearchHit>;

/** 检索响应（含降级 mode 与零结果建议）。 */
export const SearchResponse = z.object({
  /** 命中列表。 */
  items: z.array(SearchHit),
  /** 下一页游标；null 表示没有更多。 */
  nextCursor: z.string().nullable(),
  /** 是否还有更多。 */
  hasMore: z.boolean(),
  /** 检索模式；`empty` 表示零结果。 */
  mode: SearchMode,
  /** 是否使用了 AI 能力（AI 关闭/降级为 false）。 */
  usedAI: z.boolean(),
  /** 零结果或降级时的建议词（≤5）。 */
  suggestions: z.array(z.string()).max(5),
});
/** {@link SearchResponse} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type SearchResponse = z.infer<typeof SearchResponse>;

/** 搜索建议查询参数。 */
export const SuggestQuery = z.strictObject({
  /** 输入前缀（可空；空时返回最近搜索）。 */
  q: z.string().trim().max(100).optional(),
  /** 建议条数（1–10，默认 5）。 */
  limit: z.coerce.number().int().min(1).max(10).default(5),
});
/** {@link SuggestQuery} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type SuggestQuery = z.infer<typeof SuggestQuery>;

/** 搜索建议响应。 */
export const SuggestResponse = z.object({
  /** 建议条目。 */
  suggestions: z.array(
    z.object({
      /** 建议文本。 */
      text: z.string(),
      /** 建议来源：历史 / 别名 / 物品名 / 分类。 */
      type: z.enum(['history', 'alias', 'item', 'category']),
    }),
  ),
});
/** {@link SuggestResponse} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type SuggestResponse = z.infer<typeof SuggestResponse>;

/** 检索排序字段白名单（检索端点固定相关度排序，本常量供后续筛选扩展复用）。 */
export const SEARCH_SORT_FIELDS = SORT_WHITELISTS.items;
