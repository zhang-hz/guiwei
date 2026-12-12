/**
 * 检索服务：索引管线（IndexService）+ 关键词查询（SearchService）。
 *
 * 职责：
 * - IndexService：`search.index.item` → items 投影读取器 → `item_search_index` upsert/删除（itemVersion 幂等）；
 * - SearchService：只查索引 → 经 items 投影补水 status/结构化 location/deepLink/thumb → 组装 `SearchHit`；
 *   过滤（房间/柜子/容器/分类/标签/状态）、相关度排序、游标分页、建议词；
 * - AI hybrid 端口：把 `SearchService` 结果映射为 `AiSearchPort`（替换 API 组合根空实现）。
 *
 * 权威文档：`data-and-api.md` §7.9、§7.10；`search-and-ai.md`；ADR-161。
 */
import {
  SearchResponse,
  type ItemStatus,
  type SearchHit,
  type SearchQuery,
  type SearchResponse as SearchResponseType,
} from '@guiwei/shared';
import type { SqlExecutor } from '../../db/query.js';
import type { UnitOfWork } from '../../db/uow.js';
import type { FamilyScope } from '../../db/scope.js';
import type { FavoriteItemReader, ItemProjectionReader, ItemSearchProjection } from '../items/projection.js';
import {
  decodeSearchCursor,
  encodeSearchCursor,
  removeIndexItem,
  selectIndexedRows,
  selectSuggestions,
  upsertIndexItem,
  type SearchSuggestion,
} from './repository.js';

/** 每页最大候选窗口（limit ≤50，留 3 倍做过滤后窗口）。 */
const CANDIDATE_WINDOW = 150;

/** 索引服务选项。 */
export interface IndexServiceOptions {
  /** items 投影读取器（Worker 组合根注入）。 */
  readonly items: ItemProjectionReader;
}

/** 索引管线服务。 */
export class IndexService {
  private readonly items: ItemProjectionReader;

  public constructor(options: IndexServiceOptions) {
    this.items = options.items;
  }

  /**
   * 重建单个物品索引（`search.index.item` 幂等）。
   *
   * @param executor 事务执行器（家庭作用域）。
   * @param familyId 家庭 id。
   * @param itemId 物品 id。
   * @param expectedVersion 入队时版本（用于旧事件不回退；缺省按当前投影）。
   * @returns 动作：upserted/removed/skipped。
   */
  public async reindexItem(
    executor: SqlExecutor,
    familyId: string,
    itemId: string,
    expectedVersion?: number,
  ): Promise<'upserted' | 'removed' | 'skipped'> {
    const projection = await this.items.get(familyId, itemId);
    if (projection === null) {
      await removeIndexItem(executor, familyId, itemId, expectedVersion ?? 1);
      return 'removed';
    }
    if (expectedVersion !== undefined && expectedVersion < projection.itemVersion) {
      return 'skipped';
    }
    if (projection.deletedAt !== null) {
      await removeIndexItem(executor, familyId, itemId, projection.itemVersion);
      return 'removed';
    }
    await upsertIndexItem(executor, familyId, {
      itemId: projection.itemId,
      name: projection.name,
      categoryPath: projection.categoryPath,
      tags: projection.tags,
      noteText: projection.noteText,
      locationPath: projection.location.pathText,
      itemVersion: projection.itemVersion,
      deletedAt: null,
    });
    return 'upserted';
  }

  /**
   * 批量重算（重建骨架；items 侧尚无从家庭列举全部 id 的公开 API，调用方传 ids）。
   *
   * @returns 各动作计数。
   */
  public async reindexBatch(
    executor: SqlExecutor,
    familyId: string,
    itemIds: readonly string[],
  ): Promise<{ upserted: number; removed: number; skipped: number }> {
    const counts = { upserted: 0, removed: 0, skipped: 0 };
    for (const itemId of itemIds) {
      const action = await this.reindexItem(executor, familyId, itemId);
      counts[action] += 1;
    }
    return counts;
  }
}

/** 检索服务选项。 */
export interface SearchServiceOptions {
  readonly uow: UnitOfWork;
  /** items 投影读取器（生产 API 组合根注入）。 */
  readonly projections: ItemProjectionReader;
  /** 成员收藏读取端口（favorite=1 过滤；未注入时按投影家庭级 favorite 兜底）。 */
  readonly favorites?: FavoriteItemReader;
}

/** 检索服务。 */
export class SearchService {
  private readonly uow: UnitOfWork;
  private readonly projections: ItemProjectionReader;
  private readonly favorites: FavoriteItemReader | undefined;

  public constructor(options: SearchServiceOptions) {
    this.uow = options.uow;
    this.projections = options.projections;
    this.favorites = options.favorites;
  }

  /**
   * 家庭作用域内关键词检索（命中补水 + 过滤 + 游标分页 + 建议词）。
   *
   * @param scope 家庭作用域。
   * @param query 共享 `SearchQuery`。
   * @returns 共享 `SearchResponse`；零结果 mode=empty，不伪造。
   */
  public async search(scope: FamilyScope, query: SearchQuery): Promise<SearchResponseType> {
    const offset = decodeSearchCursor(query.cursor);
    const rows = await this.uow.run(scope, { requestId: 'search.query' }, async (tx) =>
      selectIndexedRows(tx, scope.familyId, query.q, CANDIDATE_WINDOW),
    );
    if (rows.length === 0) {
      const suggestions = await this.uow.run(scope, { requestId: 'search.suggest' }, async (tx) =>
        selectSuggestions(tx, scope.familyId, query.q),
      );
      return { items: [], nextCursor: null, hasMore: false, mode: 'empty', usedAI: false, suggestions: suggestions.map((suggestion) => suggestion.text) };
    }
    const projections = await this.projections.getMany(
      scope.familyId,
      rows.map((row) => row.item_id),
    );
    // 成员级收藏（ADR-145）：候选窗口内批量查询后过滤，不把成员收藏写入家庭级索引。
    const favoriteSet =
      query.favorite === true && this.favorites !== undefined
        ? await this.favorites.getFavoritedItemIds(
            scope.familyId,
            scope.memberId,
            rows.map((row) => row.item_id),
          )
        : undefined;
    const hits: Array<{ hit: SearchHit; updatedAt: Date }> = [];
    rows.forEach((row, index) => {
      const projection = projections[index] ?? null;
      if (projection === null || projection.deletedAt !== null) {
        return;
      }
      if (!this.matchesFilters(projection, query, favoriteSet)) {
        return;
      }
      hits.push({ hit: toSearchHit(projection, row.score, query.q), updatedAt: row.updated_at });
    });
    const page = hits.slice(offset, offset + query.limit);
    const nextOffset = offset + page.length;
    const hasMore = nextOffset < hits.length;
    const suggestions =
      hits.length === 0
        ? await this.uow.run(scope, { requestId: 'search.suggest' }, async (tx) =>
            selectSuggestions(tx, scope.familyId, query.q),
          )
        : [];
    return {
      items: page.map((entry) => entry.hit),
      nextCursor: hasMore ? encodeSearchCursor(nextOffset) : null,
      hasMore,
      mode: hits.length === 0 ? 'empty' : 'keyword',
      usedAI: false,
      suggestions: suggestions.map((suggestion) => suggestion.text),
    };
  }

  /**
   * 建议词（`GET /search/suggest`）。
   *
   * @param scope 家庭作用域。
   * @param q 前缀/关键词。
   * @returns ≤5 条建议。
   */
  public async suggest(scope: FamilyScope, q: string, limit = 5): Promise<ReadonlyArray<SearchSuggestion>> {
    return this.uow.run(scope, { requestId: 'search.suggest' }, async (tx) =>
      selectSuggestions(tx, scope.familyId, q, limit),
    );
  }

  /** 过滤（索引只存路径文本，结构化 id/状态/标签/收藏过滤按投影/成员收藏端口执行；候选窗口内过滤）。 */
  private matchesFilters(
    projection: ItemSearchProjection,
    query: SearchQuery,
    favoriteSet?: ReadonlySet<string>,
  ): boolean {
    if (query.status !== undefined && projection.status !== query.status) return false;
    if (query.category !== undefined && !(projection.categoryPath ?? '').includes(query.category)) return false;
    if (query.tag !== undefined && !projection.tags.includes(query.tag)) return false;
    if (query.roomId !== undefined && projection.location.roomId !== query.roomId) return false;
    if (query.cabinetId !== undefined && projection.location.cabinetId !== query.cabinetId) return false;
    if (query.containerId !== undefined && projection.location.containerId !== query.containerId) return false;
    if (query.favorite === true) {
      if (favoriteSet !== undefined) {
        return favoriteSet.has(projection.itemId);
      }
      // 未注入成员收藏端口时按投影家庭级聚合兜底（生产 API 已注入 createFavoriteItemReader）。
      return projection.favorite === true;
    }
    if (query.favorite === false) {
      if (favoriteSet !== undefined) {
        return !favoriteSet.has(projection.itemId);
      }
      return projection.favorite !== true;
    }
    return true;
  }
}

/** 投影 + 分数 → `SearchHit`（matchReason 依据名称/检索文本命中推断）。 */
function toSearchHit(projection: ItemSearchProjection, score: number, q: string): SearchHit {
  const lowerName = projection.name.toLowerCase();
  const lowerQuery = q.toLowerCase();
  const matchReason: SearchHit['matchReason'] = lowerName === lowerQuery
    ? 'name'
    : lowerName.includes(lowerQuery)
      ? 'name'
      : 'fuzzy';
  return {
    itemId: projection.itemId,
    name: projection.name,
    category: projection.categoryPath,
    thumbUrl: projection.thumbUrl,
    status: projection.status as ItemStatus,
    location: {
      roomId: projection.location.roomId,
      roomName: projection.location.roomName,
      cabinetId: projection.location.cabinetId,
      cabinetName: projection.location.cabinetName,
      cellKey: projection.location.cellKey,
      containerId: projection.location.containerId,
      pathText: projection.location.pathText,
    },
    deepLink: projection.deepLink,
    score,
    matchReason,
    matchedTerms: q
      .split(/[\s,，。.;；]+/u)
      .map((term) => term.trim())
      .filter((term) => term.length > 0)
      .slice(0, 8),
  };
}

/** 创建索引服务。 */
export function createIndexService(options: IndexServiceOptions): IndexService {
  return new IndexService(options);
}

/** 创建检索服务。 */
export function createSearchService(options: SearchServiceOptions): SearchService {
  return new SearchService(options);
}

/** 供路由/集成测试复用的 DTO 校验器导出。 */
export { SearchResponse };
