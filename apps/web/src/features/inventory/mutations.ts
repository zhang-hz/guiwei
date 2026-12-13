/**
 * 库存与批次写命令（feature 层唯一写入口）。
 *
 * 约束（data-and-api §7.7/§7.17）：
 * - 取用/补货/盘点必须带 `If-Match: W/"<inventory.version>"` 与幂等键；
 * - 网络/5xx 失败后用户重试复用同一幂等键，4xx（含 409）后换新键；
 * - 成功后先用响应更新详情/库存缓存，再按失效矩阵失效详情、库存、批次、FEFO、首页、
 *   提醒与管理统计；409 时主动重取，让页面展示服务端最新数量。
 */
import { useMutation, useQueryClient, type QueryClient, type UseMutationResult } from "@tanstack/react-query";
import { useRef } from "react";
import type {
  InventoryResponse,
  ItemResponse,
  LotListResponse,
  PatchInventoryRequest,
  PatchLotRequest,
  StockAdjustRequest,
  StockMutationResponse,
  StockRestockRequest,
  StockTakeRequest,
} from "@guiwei/shared";

import type { DataSource } from "../../data/datasource/types";
import { useDataSource } from "../../data/datasource/context";
import type { AppError } from "../../data/http/app-error";
import { createIdempotencyKey, isAppError } from "../../data/index";
import { invalidateInventoryWrite, invalidateLotWrite } from "../../data/query/invalidation";
import { QK } from "../../data/query/query-keys";

/** 库存写请求的联合类型（动作与输入成对出现，避免调用点传错请求体）。 */
export type StockActionRequest =
  | { kind: "take"; input: StockTakeRequest }
  | { kind: "restock"; input: StockRestockRequest }
  | { kind: "adjust"; input: StockAdjustRequest };

/** 三种库存写动作。 */
export type StockActionKind = StockActionRequest["kind"];

/**
 * 执行一次库存写（不依赖 React，供 mutation hook 与测试复用）。
 *
 * @param dataSource 数据源。
 * @param itemId 物品 id。
 * @param action 动作与请求体。
 * @param version 库存当前版本（If-Match）。
 * @param idempotencyKey 幂等键；同一次用户重试必须复用。
 */
export async function executeStockAction(
  dataSource: DataSource,
  itemId: string,
  action: StockActionRequest,
  version: number,
  idempotencyKey: string,
): Promise<StockMutationResponse> {
  const options = { ifMatch: version, idempotencyKey };
  switch (action.kind) {
    case "take":
      return (await dataSource.inventory.take(itemId, action.input, options)).data;
    case "restock":
      return (await dataSource.inventory.restock(itemId, action.input, options)).data;
    case "adjust":
      return (await dataSource.inventory.adjust(itemId, action.input, options)).data;
  }
}

/** 修改低库存阈值（If-Match 库存版本；阈值只影响派生提醒）。 */
export async function executeThresholdPatch(
  dataSource: DataSource,
  itemId: string,
  input: PatchInventoryRequest,
  version: number,
): Promise<InventoryResponse> {
  return (await dataSource.inventory.patch(itemId, input, { ifMatch: version })).data;
}

/**
 * 用库存写响应更新本地缓存。
 *
 * 先局部写入可避免整页重取闪烁；随后仍会按失效矩阵重取，服务端始终是权威。
 */
export function applyStockResponse(
  queryClient: QueryClient,
  itemId: string,
  response: StockMutationResponse,
): void {
  queryClient.setQueryData<InventoryResponse>(QK.items.inventory(itemId), {
    inventory: response.inventory,
  });
  queryClient.setQueryData<ItemResponse>(QK.items.detail(itemId), (previous) =>
    previous ? { item: response.item } : previous,
  );
}

/** 库存写是否应复用当前幂等键：网络/5xx 保留，4xx 丢弃。 */
export function shouldReuseStockIdempotencyKey(error: unknown): boolean {
  return !isAppError(error) || error.isNetworkError || error.status >= 500;
}

/** 库存写 mutation 的公共装配（幂等键 + 缓存更新 + 失效）。 */
function useStockActionMutation<K extends StockActionKind>(
  itemId: string,
  kind: K,
): UseMutationResult<
  StockMutationResponse,
  AppError,
  {
    input: K extends "take"
      ? StockTakeRequest
      : K extends "restock"
        ? StockRestockRequest
        : StockAdjustRequest;
    version: number;
  }
> {
  const dataSource = useDataSource();
  const queryClient = useQueryClient();
  const pendingKey = useRef<{ key: string; fingerprint: string } | null>(null);

  return useMutation({
    mutationFn: async ({ input, version }) => {
      const fingerprint = `${kind}:${version}:${JSON.stringify(input)}`;
      if (!pendingKey.current || pendingKey.current.fingerprint !== fingerprint) {
        pendingKey.current = { key: createIdempotencyKey(), fingerprint };
      }
      return executeStockAction(
        dataSource,
        itemId,
        { kind, input } as StockActionRequest,
        version,
        pendingKey.current.key,
      );
    },
    onSuccess: (response) => {
      pendingKey.current = null;
      applyStockResponse(queryClient, itemId, response);
      void invalidateInventoryWrite(queryClient, itemId);
    },
    onError: (error) => {
      if (!shouldReuseStockIdempotencyKey(error)) pendingKey.current = null;
      if (isAppError(error) && (error.status === 409 || error.status === 428)) {
        // 版本冲突/缺失：重取最新库存与批次，页面据此展示新的可操作版本。
        void queryClient.invalidateQueries({ queryKey: QK.items.all(itemId) });
        void queryClient.invalidateQueries({ queryKey: QK.items.lots(itemId) });
      }
    },
  });
}

/** 取用（有批次时服务端按 FEFO 自动分配）。 */
export function useTakeStockMutation(itemId: string) {
  return useStockActionMutation(itemId, "take");
}

/** 补货（可附带批次号/到期日，服务端并入或新建批次）。 */
export function useRestockStockMutation(itemId: string) {
  return useStockActionMutation(itemId, "restock");
}

/** 盘点（有批次时必须提供 `lotCounts` 明细，且合计等于 remaining）。 */
export function useAdjustStockMutation(itemId: string) {
  return useStockActionMutation(itemId, "adjust");
}

/** 修改低库存阈值。 */
export function useThresholdMutation(itemId: string): UseMutationResult<
  InventoryResponse,
  AppError,
  { lowThreshold: number | null; version: number }
> {
  const dataSource = useDataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ lowThreshold, version }) =>
      executeThresholdPatch(dataSource, itemId, { lowThreshold }, version),
    onSuccess: (response) => {
      queryClient.setQueryData<InventoryResponse>(QK.items.inventory(itemId), response);
      void invalidateInventoryWrite(queryClient, itemId);
    },
    onError: (error) => {
      if (isAppError(error) && (error.status === 409 || error.status === 428)) {
        void queryClient.invalidateQueries({ queryKey: QK.items.all(itemId) });
      }
    },
  });
}

/* ---------------- 批次维护（批次号/到期日/备注、删除空批次） ---------------- */

/**
 * 编辑批次（If-Match=批次当前版本）。
 *
 * 批次号/到期日/备注均为可选；数量调整走盘点（批次数量变更会破坏库存合计一致性，
 * 服务端只接受盘点路径）。成功后失效物品族与库存/批次/FEFO 派生读。
 */
export function usePatchLotMutation(itemId: string): UseMutationResult<
  LotListResponse,
  AppError,
  { lotId: string; patch: PatchLotRequest; version: number }
> {
  const dataSource = useDataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ lotId, patch, version }) =>
      (await dataSource.lots.patch(itemId, lotId, patch, { ifMatch: version })).data,
    onSuccess: (response) => {
      queryClient.setQueryData<LotListResponse>(QK.items.lots(itemId), response);
      void invalidateLotWrite(queryClient, itemId);
    },
  });
}

/** 删除批次（If-Match=批次当前版本；数量 >0 的批次由服务端拒绝）。 */
export function useRemoveLotMutation(itemId: string): UseMutationResult<
  LotListResponse,
  AppError,
  { lotId: string; version: number }
> {
  const dataSource = useDataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ lotId, version }) =>
      (await dataSource.lots.remove(itemId, lotId, { ifMatch: version })).data,
    onSuccess: (response) => {
      queryClient.setQueryData<LotListResponse>(QK.items.lots(itemId), response);
      void invalidateLotWrite(queryClient, itemId);
    },
  });
}
