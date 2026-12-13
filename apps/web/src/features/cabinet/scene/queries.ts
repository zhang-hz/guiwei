/**
 * 柜体场景查询：完整/摘要场景（ETag 条件读）、格位详情、柜内物品摘要与位置树。
 *
 * 契约说明：
 * - `GET /cabinets/:id/scene` 的查询参数是 `detail=summary|full`（共享 `SceneQuery`）；
 *   `withContainers` 属于位置树查询（`LocationsQuery`），由 `useSceneLocationTreeQuery` 承担；
 * - 场景响应带内容哈希 ETag（服务端覆盖柜体/房间/格位/容器/物品内容）：命中 304 时沿用
 *   本地上一次数据，避免 3D 场景重建闪白；
 * - **条件读安全规则**：查询已被写操作失效（`isInvalidated`）时不再携带旧 ETag，强制一次
 *   200 全量；否则若服务端 ETag 覆盖不全，会拿到 304 并复用旧场景（304 旧数据根因）。
 *   场景条件缓存由数据层 `conditional-scene-cache` 持有，失效矩阵负责在写后清空；
 * - 格位详情没有 ETag，按柜体缓存前缀挂在 `["cabinet", id, ...]` 下，随柜体写整组失效。
 */
import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import type {
  CellDetailResponse,
  ItemListResponse,
  LocationTreeResponse,
  SceneResponse,
  SceneSummaryResponse,
  SceneDetail,
} from "@guiwei/shared";

import { QK, STALE_TIMES, useReadQuery } from "../../../data/index";
import { useDataSource } from "../../../data/datasource/context";
import type { ReadOptions, ReadResult } from "../../../data/http/types";
import { peekSceneConditionalCache, rememberScene } from "../../../data/query/conditional-scene-cache";

// 兼容旧调用方/测试的再导出：条件缓存已下沉到数据层，失效矩阵统一清理。
export { clearSceneConditionalCache } from "../../../data/query/conditional-scene-cache";

/** 完整场景查询：3D 页面主数据源，ETag/304 不替换数据、不触发场景重建。 */
export function useCabinetSceneQuery(
  cabinetId: string | undefined,
  detail: SceneDetail = "full",
): UseQueryResult<SceneResponse> {
  const dataSource = useDataSource();
  return useQuery({
    queryKey: QK.cabinets.scene(cabinetId ?? "", detail),
    enabled: Boolean(cabinetId),
    staleTime: STALE_TIMES.scene,
    queryFn: async ({ signal, client, queryKey }) => {
      const id = cabinetId ?? "";
      // 被写操作失效过的查询不允许带旧 ETag：一次强制 200，避免服务端 ETag 漏内容时复用旧场景。
      const invalidated = client.getQueryState(queryKey)?.isInvalidated === true;
      const cachedEntry = invalidated
        ? undefined
        : detail === "full"
          ? peekSceneConditionalCache(id, "full")
          : peekSceneConditionalCache(id, "summary");
      const conditionalData = cachedEntry?.data as SceneResponse | undefined;
      const result = await dataSource.cabinets.getScene(
        id,
        { detail },
        { signal, etag: cachedEntry?.etag ?? null },
      );
      if (result.notModified) {
        // 304 只表示内容未变：优先用条件缓存；查询缓存兜底，仍缺失则显式失败，不返回空场景。
        const cached =
          conditionalData ?? client.getQueryData<SceneResponse>(QK.cabinets.scene(id, detail));
        if (!cached) throw new Error("场景条件读返回 304，但本地没有可复用的场景数据");
        return cached;
      }
      if (detail === "full") {
        rememberScene(id, "full", { etag: result.etag, data: result.data });
      } else {
        rememberScene(id, "summary", {
          etag: result.etag,
          data: result.data as unknown as SceneSummaryResponse,
        });
      }
      return result.data;
    },
  });
}

/**
 * 摘要场景查询：列表/概览消费，不含物品与容器明细。
 *
 * @remarks `CabinetsApi.getScene` 的返回类型当前只声明完整场景；摘要响应是共享契约中的
 * `SceneSummaryResponse`（字段为完整场景的子集），这里按契约做一次显式收窄，避免复制 HTTP 层。
 */
export function useCabinetSceneSummaryQuery(
  cabinetId: string | undefined,
): UseQueryResult<SceneSummaryResponse> {
  const dataSource = useDataSource();
  return useQuery({
    queryKey: QK.cabinets.scene(cabinetId ?? "", "summary"),
    enabled: Boolean(cabinetId),
    staleTime: STALE_TIMES.scene,
    queryFn: async ({ signal, client, queryKey }) => {
      const id = cabinetId ?? "";
      const invalidated = client.getQueryState(queryKey)?.isInvalidated === true;
      const conditional = invalidated ? undefined : peekSceneConditionalCache(id, "summary");
      const result = (await dataSource.cabinets.getScene(
        id,
        { detail: "summary" },
        { signal, etag: conditional?.etag ?? null },
      )) as unknown as ReadResult<SceneSummaryResponse>;
      if (result.notModified) {
        if (!conditional) throw new Error("摘要场景条件读返回 304，但本地没有可复用的摘要");
        return conditional.data;
      }
      rememberScene(id, "summary", { etag: result.etag, data: result.data });
      return result.data;
    },
  });
}

/** 格位详情：点击格位时读取服务端最新容量与顶层容器；键挂在柜体前缀下参与整组失效。 */
export function useCellDetailQuery(
  cabinetId: string | undefined,
  cellKey: string | undefined,
): UseQueryResult<CellDetailResponse> {
  const queryKey = [...QK.cabinets.detail(cabinetId ?? ""), "cell", cellKey ?? ""];
  return useReadQuery<CellDetailResponse>(
    queryKey,
    (source, options: ReadOptions) => source.cells.get(cellKey ?? "", options),
    { staleTime: STALE_TIMES.cabinets, enabled: Boolean(cabinetId && cellKey) },
  );
}

/** 柜内物品摘要：补充分类、库存与收藏等场景 DTO 不含的展示字段（单页上限 100）。 */
export function useCabinetItemsQuery(
  cabinetId: string | undefined,
): UseQueryResult<ItemListResponse> {
  const params = { cabinetId: cabinetId ?? "", limit: 100 as const, sort: "updatedAt" as const };
  return useReadQuery<ItemListResponse>(
    QK.items.list(params),
    (source, options) => source.items.list(params, options),
    { staleTime: STALE_TIMES.items, enabled: Boolean(cabinetId) },
  );
}

/** 位置树：跨柜体移动目标；`withContainers` 控制是否带容器摘要。 */
export function useSceneLocationTreeQuery(
  withContainers = true,
): UseQueryResult<LocationTreeResponse> {
  const params = { withContainers };
  return useReadQuery<LocationTreeResponse>(
    QK.locations.tree(params),
    (source, options) => source.cabinets.getLocationTree(params, options),
    { staleTime: STALE_TIMES.locations },
  );
}

/** 供测试/类型检查引用的读结果形状。 */
export type SceneReadResult = ReadResult<SceneResponse>;
