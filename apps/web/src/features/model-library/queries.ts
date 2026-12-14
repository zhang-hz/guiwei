/**
 * 模型库读查询：目录、工作台、详情、revision manifest、target/run/batch 与环境级状态。
 *
 * 职责：把 `ModelLibraryApi` 的读方法包装为 TanStack Query hooks，统一查询键、游标分页与
 * Run 轮询；页面与组件只消费 hook 结果，不直接调用 DataSource。
 *
 * 边界：不发起写操作、不做失效（由 `mutations.ts` 统一编排）；不复制服务端过滤语义。
 *
 * 依赖方向：`data/index`（QK/DataSource/useReadQuery）、`features/model-library` 的 URL 状态与
 * 视图模型；禁止依赖页面/管理台壳层。
 *
 * 关键不变量：
 * - 目录与工作台用游标分页（`initialPageParam=null`），参数变化生成新键；
 * - run 轮询只在 queued/running 时继续，终态停止；详情页可手动重试；
 * - 工作台任一行有活跃生成时每 4s 重取；阶段批量查询与 Run 面板共享同一份 query options；
 * - 详情/目录键只来自 `QK`，不手写数组键。
 *
 * 权威文档：`docs/architecture/implementation/frontend.md` §12.1；查询键规则见 §6.1。
 */
import { useMemo } from "react";
import {
  useInfiniteQuery,
  useQueries,
  useQuery,
  type InfiniteData,
  type QueryKey,
  type UseQueryOptions,
} from "@tanstack/react-query";
import type {
  ModelBatchDetailView,
  ModelBatchListResponse,
  ModelCatalogListResponse,
  ModelLibraryDetail,
  ModelLibraryHealthView,
  ModelLibraryStateView,
  ModelReferencesView,
  ModelRevisionListResponse,
  ModelRevisionManifest,
  ModelRunView,
  ModelTargetListResponse,
  WorkbenchModelListResponse,
} from "@guiwei/shared";

import {
  QK,
  STALE_TIMES,
  useDataSource,
  useOnlineStatus,
  useReadQuery,
  type DataSource,
} from "../../data/index";
import type { ModelCatalogQuery, ModelLibraryScope, WorkbenchQuery } from "@guiwei/shared";

import { MODEL_RUN_POLL_MS } from "./view-model";
import type { ModelLibraryUrlState } from "./url-state";

/** 模型库列表默认每页条数（服务端默认 20、上限 100）。 */
const MODEL_LIBRARY_PAGE_SIZE = 20;

/** 工作台活跃生成轮询间隔：任一行有活跃 Run 时 4s 重取；离线不轮询。 */
const MODEL_WORKBENCH_POLL_MS = 4_000;

/** 目录查询参数：筛选 + 服务端游标（游标在 pageParam 中，不进查询键）。 */
function catalogParams(state: ModelLibraryUrlState): ModelCatalogQuery {
  return {
    limit: MODEL_LIBRARY_PAGE_SIZE,
    ...(state.scope === "" ? {} : { scope: state.scope as ModelLibraryScope }),
    ...(state.q === "" ? {} : { q: state.q }),
    ...(state.category === "" ? {} : { category: state.category }),
    ...(state.tag === "" ? {} : { tag: state.tag }),
  };
}

/** 工作台查询参数：作用域/派生状态。 */
function workbenchParams(state: ModelLibraryUrlState): WorkbenchQuery {
  return {
    limit: MODEL_LIBRARY_PAGE_SIZE,
    ...(state.scope === "" ? {} : { scope: state.scope as ModelLibraryScope }),
    ...(state.status === "" ? {} : { status: state.status }),
  };
}

/**
 * 目录列表（游标加载更多）。
 *
 * @param state 当前 URL 状态（作用域/搜索/分类/标签）。
 */
export function useModelCatalogQuery(state: ModelLibraryUrlState) {
  const dataSource = useDataSource();
  const params = catalogParams(state);
  return useInfiniteQuery({
    queryKey: [...QK.models.list(params), "infinite"],
    initialPageParam: null as string | null,
    staleTime: STALE_TIMES.models,
    queryFn: async ({ pageParam, signal }) => {
      const result = await dataSource.modelLibrary.listCatalog(
        { ...params, ...(pageParam === null ? {} : { cursor: pageParam }) },
        { signal },
      );
      return result.data as ModelCatalogListResponse;
    },
    getNextPageParam: (lastPage) => (lastPage.hasMore ? lastPage.nextCursor : undefined),
  });
}

/**
 * 工作台模型列表（游标加载更多；viewer 不挂载）。
 *
 * @param state 当前 URL 状态（作用域/状态）。
 * @param enabled 额外开关（无写权限时关闭请求）。
 */
export function useWorkbenchQuery(state: ModelLibraryUrlState, enabled = true) {
  const dataSource = useDataSource();
  const online = useOnlineStatus();
  const params = workbenchParams(state);
  return useInfiniteQuery<
    WorkbenchModelListResponse,
    Error,
    InfiniteData<WorkbenchModelListResponse>,
    QueryKey,
    string | null
  >({
    queryKey: [...QK.models.workbench(params), "infinite"],
    initialPageParam: null as string | null,
    staleTime: STALE_TIMES.models,
    enabled,
    // 工作台只要有一行处于活跃生成就每 4s 重取，让行内阶段跟上内容链；离线不轮询。
    refetchInterval: (query) => {
      if (!online) return false;
      const data = query.state.data as { pages: WorkbenchModelListResponse[] } | undefined;
      const active = data?.pages.some((page) => page.items.some((row) => row.activeRun !== null));
      return active ? MODEL_WORKBENCH_POLL_MS : false;
    },
    queryFn: async ({ pageParam, signal }) => {
      const result = await dataSource.modelLibrary.listWorkbench(
        { ...params, ...(pageParam === null ? {} : { cursor: pageParam }) },
        { signal },
      );
      return result.data as WorkbenchModelListResponse;
    },
    getNextPageParam: (lastPage) => (lastPage.hasMore ? lastPage.nextCursor : undefined),
  });
}

/** 模型详情（`manageable` 决定管理动作）。 */
export function useModelDetailQuery(modelId: string | null) {
  return useReadQuery<ModelLibraryDetail>(
    QK.model.detail(modelId ?? ""),
    (dataSource, options) => dataSource.modelLibrary.getModel(modelId ?? "", options),
    { staleTime: STALE_TIMES.models, enabled: Boolean(modelId) },
  );
}

/** 工作台 revision 列表（审核状态；管理者）。 */
export function useModelRevisionsQuery(modelId: string | null, enabled = true, reviewStatus?: string) {
  return useReadQuery<ModelRevisionListResponse>(
    QK.model.revisions(modelId ?? "", reviewStatus === undefined ? undefined : { reviewStatus }),
    (dataSource, options) =>
      dataSource.modelLibrary.listRevisions(
        modelId ?? "",
        {
          limit: MODEL_LIBRARY_PAGE_SIZE,
          ...(reviewStatus === undefined ? {} : { reviewStatus: reviewStatus as never }),
        },
        options,
      ),
    { staleTime: STALE_TIMES.models, enabled: enabled && Boolean(modelId) },
  );
}

/**
 * 精确 revision manifest（内容寻址、不可变）。
 *
 * @param modelId 模型 id。
 * @param contentDigest revision 摘要；null 表示不请求。
 */
export function useRevisionManifestQuery(modelId: string | null, contentDigest: string | null) {
  return useReadQuery<ModelRevisionManifest>(
    QK.model.revision(modelId ?? "", contentDigest ?? ""),
    (dataSource, options) =>
      dataSource.modelLibrary.getRevision(modelId ?? "", contentDigest ?? "", options),
    {
      staleTime: Number.POSITIVE_INFINITY,
      enabled: Boolean(modelId) && Boolean(contentDigest),
    },
  );
}

/** target 列表（工作台摘要与「已有活跃 target」判定）。 */
export function useModelTargetsQuery(modelId: string | null, enabled = true) {
  return useReadQuery<ModelTargetListResponse>(
    QK.model.targets(modelId ?? ""),
    (dataSource, options) =>
      dataSource.modelLibrary.listTargets(modelId ?? "", { limit: MODEL_LIBRARY_PAGE_SIZE }, options),
    { staleTime: STALE_TIMES.models, enabled: enabled && Boolean(modelId) },
  );
}

/** 删除前置引用清单（打开删除确认时读取）。 */
export function useModelReferencesQuery(modelId: string | null, enabled: boolean) {
  return useReadQuery<ModelReferencesView>(
    QK.model.references(modelId ?? ""),
    (dataSource, options) => dataSource.modelLibrary.getReferences(modelId ?? "", options),
    { staleTime: STALE_TIMES.models, enabled: enabled && Boolean(modelId) },
  );
}

/**
 * Run 读查询的共享 options：queued/running 每 1.5s 重取，终态停止；离线时暂停。
 *
 * 同一份 options 同时服务单 Run 面板与工作台批量阶段读取，保证轮询/缓存/304 语义一致。
 */
function runQueryOptions(
  dataSource: DataSource,
  runId: string | null,
  online: boolean,
): UseQueryOptions<ModelRunView, Error> {
  return {
    queryKey: QK.model.run(runId ?? ""),
    enabled: Boolean(runId),
    staleTime: 0,
    refetchInterval: (query) => {
      const run = query.state.data as ModelRunView | undefined;
      if (!run) return MODEL_RUN_POLL_MS;
      const active = run.status === "queued" || run.status === "running";
      return active && online ? MODEL_RUN_POLL_MS : false;
    },
    queryFn: async ({ signal }) => {
      const result = await dataSource.modelLibrary.getRun(runId ?? "", { signal });
      if (result.notModified) throw new Error("Run 查询不应返回 304");
      return result.data;
    },
  };
}

/**
 * Run 投影轮询：queued/running 每 1.5s 重取，终态停止；离线时暂停。
 *
 * @param runId Run id；null 表示未打开 Run 面板。
 */
export function useRunQuery(runId: string | null) {
  const dataSource = useDataSource();
  const online = useOnlineStatus();
  return useQuery<ModelRunView>(runQueryOptions(dataSource, runId, online));
}

/**
 * 批量读取 Run 阶段（工作台行/首页提示条用）。
 *
 * 对去重后的 id 并发同一 Run 查询；返回 `runId → stage`，没有阶段的结果省略。
 * 空数组不产生请求。查询与 Run 面板共享键与轮询策略，避免两套缓存。
 *
 * @param runIds 需要读取阶段的 Run id（允许重复）。
 * @returns 只读阶段映射。
 */
export function useRunStages(runIds: readonly string[]): ReadonlyMap<string, string> {
  const dataSource = useDataSource();
  const online = useOnlineStatus();
  const uniqueIds = useMemo(() => {
    const seen = new Set<string>();
    const ids: string[] = [];
    for (const runId of runIds) {
      if (runId.length === 0 || seen.has(runId)) continue;
      seen.add(runId);
      ids.push(runId);
    }
    return ids;
  }, [runIds]);
  const results = useQueries({
    queries: uniqueIds.map((runId) => runQueryOptions(dataSource, runId, online)),
  });
  return useMemo(() => {
    const stages = new Map<string, string>();
    uniqueIds.forEach((runId, index) => {
      const stage = results[index]?.data?.stage;
      if (stage !== undefined && stage !== "") stages.set(runId, stage);
    });
    return stages;
  }, [uniqueIds, results]);
}

/** 批次详情（状态由 target 汇总）。 */
export function useBatchQuery(batchId: string | null) {
  return useReadQuery<ModelBatchDetailView>(
    QK.model.batch(batchId ?? ""),
    (dataSource, options) => dataSource.modelLibrary.getBatch(batchId ?? "", options),
    { staleTime: STALE_TIMES.models, enabled: Boolean(batchId) },
  );
}

/** 批次列表（工作台顶部批次入口）。 */
export function useBatchListQuery(modelId?: string) {
  return useReadQuery<ModelBatchListResponse>(
    QK.model.batchList(modelId === undefined ? undefined : { modelId }),
    (dataSource, options) =>
      dataSource.modelLibrary.listBatches(
        { limit: MODEL_LIBRARY_PAGE_SIZE, ...(modelId === undefined ? {} : { modelId }) },
        options,
      ),
    { staleTime: STALE_TIMES.models },
  );
}

/** 环境级状态（管理员；RuntimeProfile/目录版本/计数）。 */
export function useLibraryStateQuery(enabled: boolean) {
  return useReadQuery<ModelLibraryStateView>(
    QK.admin.library.state,
    (dataSource, options) => dataSource.modelLibrary.getLibraryState(options),
    { staleTime: STALE_TIMES.admin, enabled },
  );
}

/** 环境级健康视图（管理员只读）。 */
export function useLibraryHealthQuery(enabled: boolean) {
  return useReadQuery<ModelLibraryHealthView>(
    QK.admin.library.health,
    (dataSource, options) => dataSource.modelLibrary.getLibraryHealth(options),
    { staleTime: STALE_TIMES.admin, enabled },
  );
}
