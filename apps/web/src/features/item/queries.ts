/**
 * 物品查询：详情（ETag/304）、历史分页、位置树、最近录入、待归位/回收站列表与
 * 可绑定模型目录。
 *
 * 约束：页面只经本模块读取；ETag 由 `HttpClient` 与查询层处理，304 时沿用缓存数据。
 * 列表查询把筛选条件放进 `QK.items.list`，互不串缓存。
 */
import { useInfiniteQuery } from "@tanstack/react-query";
import type {
  HistoryResponse,
  ItemListResponse,
  ItemResponse,
  ItemsQuery,
  LocationTreeResponse,
} from "@guiwei/shared";

import { QK, STALE_TIMES, useReadQuery } from "../../data/index";
import type { ModelCatalogListResponse } from "@guiwei/shared";
import { useDataSource } from "../../data/datasource/context";

/** 待归位列表的稳定筛选（不随页面状态改变，仅游标翻页）。 */
const INBOX_QUERY = { inbox: true, limit: 20, sort: "updatedAt" } satisfies ItemsQuery;

/** 回收站列表的稳定筛选（仅 owner/admin 可进入路由）。 */
const TRASH_QUERY = { trash: true, limit: 20, sort: "updatedAt" } satisfies ItemsQuery;

/** 通用物品列表游标查询。 */
function useItemListInfinite(query: ItemsQuery, key: string) {
  const dataSource = useDataSource();
  return useInfiniteQuery({
    queryKey: [...QK.items.list({ key, ...query }), "infinite"],
    initialPageParam: null as string | null,
    staleTime: STALE_TIMES.items,
    queryFn: async ({ pageParam, signal }) => {
      const result = await dataSource.items.list(
        { ...query, ...(pageParam ? { cursor: pageParam } : {}) },
        { signal },
      );
      return result.data as ItemListResponse;
    },
    getNextPageParam: (lastPage) => (lastPage.hasMore ? lastPage.nextCursor : undefined),
  });
}

/**
 * 物品中心列表（客户端 /items）。
 *
 * 筛选参数由 `features/item-center/model` 生成；游标在 pageParam 中，不进查询键，
 * 避免每次翻页都生成新缓存分片。写操作后按 `["items"]` 前缀统一失效。
 */
export function useItemCenterQuery(query: ItemsQuery) {
  const dataSource = useDataSource();
  return useInfiniteQuery({
    queryKey: [...QK.items.list({ key: "center", ...query }), "infinite"],
    initialPageParam: null as string | null,
    staleTime: STALE_TIMES.items,
    queryFn: async ({ pageParam, signal }) => {
      const result = await dataSource.items.list(
        { ...query, ...(pageParam ? { cursor: pageParam } : {}) },
        { signal },
      );
      return result.data as ItemListResponse;
    },
    getNextPageParam: (lastPage) => (lastPage.hasMore ? lastPage.nextCursor : undefined),
  });
}

/** 待归位物品列表（无格位/容器且未删除）。 */
export function useInboxItemsQuery() {
  return useItemListInfinite(INBOX_QUERY, "inbox");
}

/** 回收站物品列表（软删未彻底清理）。 */
export function useTrashItemsQuery() {
  return useItemListInfinite(TRASH_QUERY, "trash");
}

/** 最近录入：添加页入口展示最近更新的少量物品，点击可回看详情。 */
export function useRecentItemsQuery(limit = 3) {
  const params = { limit, sort: "updatedAt" as const };
  return useReadQuery<ItemListResponse>(
    QK.items.list(params),
    (dataSource, options) => dataSource.items.list(params, options),
    { staleTime: STALE_TIMES.items },
  );
}

/** 单个物品详情（带 ETag 条件请求）。 */
export function useItemQuery(itemId: string | undefined) {
  return useReadQuery<ItemResponse>(
    QK.items.detail(itemId ?? ""),
    (dataSource, options) => dataSource.items.get(itemId ?? "", options),
    { staleTime: STALE_TIMES.items, enabled: Boolean(itemId) },
  );
}

/** 位置树：用于位置文案与移动目标（缓存与空间页共享）。 */
export function useLocationTreeQuery() {
  return useReadQuery<LocationTreeResponse>(
    QK.locations.tree({ withContainers: true }),
    (dataSource, options) => dataSource.cabinets.getLocationTree(undefined, options),
    { staleTime: STALE_TIMES.locations },
  );
}

/** 历史分页（游标）：`nextCursor` 为空表示最后页。 */
export function useItemHistoryQuery(itemId: string | undefined) {
  const dataSource = useDataSource();
  return useInfiniteQuery({
    queryKey: [...QK.items.history(itemId ?? ""), "infinite"],
    enabled: Boolean(itemId),
    initialPageParam: null as string | null,
    queryFn: async ({ pageParam, signal }) => {
      const result = await dataSource.items.history(itemId ?? "", { cursor: pageParam ?? undefined, limit: 20 }, { signal });
      return result.data as HistoryResponse;
    },
    getNextPageParam: (lastPage) => (lastPage.hasMore ? lastPage.nextCursor : undefined),
  });
}


/** 物品绑定选择器可用的模型（可见模型的当前发布版本）。 */
export interface BindableModelOption {
  readonly modelId: string;
  readonly name: string;
  readonly scope: "system" | "family";
  /** 当前发布 revision 内容摘要（绑定只能指向当前版本）。 */
  readonly revisionDigest: string;
  readonly coverUrl: string | null;
  readonly category: string | null;
}

/**
 * 读取可绑定的可见模型（系统目录 + 本家庭目录的当前发布版本）。
 *
 * 约束：只读；选择器打开时才请求；绑定必须由用户显式确认，不自动绑定。
 * 关键词按名称/简介经服务端目录过滤，覆盖完整可见目录而不只过滤首屏；关键词进入
 * 查询键，与无关键词的目录缓存互不覆盖。
 *
 * @param enabled 是否请求（选择器未打开时关闭）。
 * @param keyword 目录搜索词；空白按无关键词处理，缺省时保持原有首屏查询行为。
 * @returns 模型候选查询；错误由选择器就地提示。
 */
export function useBindableModelsQuery(enabled: boolean, keyword = "") {
  const q = keyword.trim();
  const scope = q === "" ? { purpose: "item-binding" } : { purpose: "item-binding", q };
  const params = q === "" ? { limit: 100 } : { limit: 100, q };
  return useReadQuery<ModelCatalogListResponse>(
    QK.models.list(scope),
    (dataSource, options) => dataSource.modelLibrary.listCatalog(params, options),
    { staleTime: STALE_TIMES.models, enabled },
  );
}
