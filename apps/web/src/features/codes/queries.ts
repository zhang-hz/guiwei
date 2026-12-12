/**
 * 标签码读查询：实体标签行、实体列表/汇总、码详情与扫码解析。
 *
 * 约束：
 * - 页面只经本模块读取；查询键统一来自 `QK.codes`；
 * - 实体行查询不持久化（离线只显示会话内缓存）；
 * - 解析结果 `codes.resolve` 是唯一允许离线持久化的标签查询键（键级谓词在持久化层）。
 */
import { useInfiniteQuery } from "@tanstack/react-query";
import type {
  CodeDetailView,
  CodeResolveResponse,
  CodesQuery,
  CodesSummaryQuery,
  CodesSummaryView,
  LabelEntityListResponse,
  LabelEntityType,
  LabelEntityView,
} from "@guiwei/shared";

import { useDataSource } from "../../data/datasource/context";
import { QK, STALE_TIMES, useReadQuery } from "../../data/index";
import type { ReadOptions } from "../../data/http/types";

/** 实体标签行的稳定筛选（每个实体最多一行）。 */
function entityQuery(entityType: LabelEntityType, entityId: string): CodesQuery {
  return { entityType, entityId, limit: 1 };
}

/**
 * 单个实体的标签行（物品/收纳盒详情 E2/E3）。
 *
 * @param entityType 实体类型。
 * @param entityId 实体 id；为空时禁用查询。
 * @returns 查询结果，`data.items[0]` 为标签实体行（可能不存在）。
 */
export function useEntityLabelQuery(
  entityType: LabelEntityType,
  entityId: string | undefined,
) {
  const query = entityQuery(entityType, entityId ?? "");
  return useReadQuery<LabelEntityListResponse>(
    QK.codes.byEntity(entityType, entityId ?? ""),
    (dataSource, options: ReadOptions) => dataSource.codes.list(query, options),
    { staleTime: STALE_TIMES.items, enabled: Boolean(entityId) },
  );
}

/** 从实体行查询结果取第一行（无数据返回 undefined）。 */
export function firstEntityRow(
  data: LabelEntityListResponse | undefined,
): LabelEntityView | undefined {
  return data?.items?.[0];
}

/** 标签中心/批量页实体列表（游标分页；筛选参数进查询键）。 */
export function useCodesPageQuery(query: Omit<CodesQuery, "cursor">) {
  const dataSource = useDataSource();
  return useInfiniteQuery({
    queryKey: [...QK.codes.list(query), "infinite"],
    initialPageParam: null as string | null,
    staleTime: STALE_TIMES.items,
    queryFn: async ({ pageParam, signal }) => {
      const result = await dataSource.codes.list(
        { ...query, ...(pageParam ? { cursor: pageParam } : {}) },
        { signal },
      );
      return result.data as LabelEntityListResponse;
    },
    getNextPageParam: (lastPage) => (lastPage.hasMore ? lastPage.nextCursor : undefined),
  });
}

/** 标签中心摘要（实体口径分桶 + 码口径）。 */
export function useCodesSummaryQuery(params: CodesSummaryQuery = {}) {
  return useReadQuery<CodesSummaryView>(
    QK.codes.summary(params),
    (dataSource, options) => dataSource.codes.summary(params, options),
    { staleTime: STALE_TIMES.items },
  );
}

/** 码口径详情（绑定历史 + 最近记录 + 生效模板）。 */
export function useCodeDetailQuery(codeId: string | undefined) {
  return useReadQuery<CodeDetailView>(
    QK.codes.detail(codeId ?? ""),
    (dataSource, options) => dataSource.codes.get(codeId ?? "", options),
    { staleTime: STALE_TIMES.items, enabled: Boolean(codeId) },
  );
}

/**
 * 扫码/手输解析（服务端权威；本地预检通过后才提交）。
 *
 * @param code 本地预检解析出的 canonical 17 位码串（查询键只用它，保证可安全持久化）。
 * @param raw 扫码原文（可选；只进请求体，不进查询键）。服务端会重新解析 origin/路径。
 */
export function useCodeResolveQuery(code: string | null, raw?: string | null) {
  const body = raw ? { raw } : { code: code ?? "" };
  return useReadQuery<CodeResolveResponse>(
    QK.codes.resolve(code ?? ""),
    (dataSource, options) => dataSource.codes.resolve(body, options),
    { staleTime: STALE_TIMES.items, enabled: Boolean(code) },
  );
}
