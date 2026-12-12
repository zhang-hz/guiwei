/**
 * 家庭商品目录写命令（扫码入口复用 `POST/PATCH /catalog/family-products`）。
 *
 * 约束：
 * - 创建带幂等键；同一份内容重试复用，成功/明确失败后释放；
 * - 成功后就地更新扫码解析缓存（回填结果卡），并失效商品目录列表；
 * - 不新增端点，不在这里拼商品字段（校验/转换在 `catalog-form`）。
 */
import { useRef } from "react";
import { useMutation, useQueryClient, type UseMutationResult } from "@tanstack/react-query";
import type {
  CatalogProductResponse,
  FamilyProductPatchRequest,
  FamilyProductRequest,
} from "@guiwei/shared";
import { createIdempotencyKey, isAppError } from "../../data/index";
import { QK } from "../../data/query/query-keys";
import { useDataSource } from "../../data/datasource/context";

/** 写入成功后失效 `QK.catalog.all`：商品列表与所有条码解析（含当前条码）一起重取。 */
async function invalidateCatalogWrite(queryClient: ReturnType<typeof useQueryClient>) {
  await queryClient.invalidateQueries({ queryKey: QK.catalog.all });
}

/** 新建家庭商品（编辑权限；幂等）。 */
export function useCreateFamilyProductMutation(): UseMutationResult<
  CatalogProductResponse,
  unknown,
  FamilyProductRequest
> {
  const dataSource = useDataSource();
  const queryClient = useQueryClient();
  // 同一份内容的重试必须复用同一个幂等键；内容变化才换新键。
  const pending = useRef<{ key: string; fingerprint: string } | null>(null);
  return useMutation({
    mutationFn: async (input) => {
      const fingerprint = JSON.stringify(input);
      if (!pending.current || pending.current.fingerprint !== fingerprint) {
        pending.current = { key: createIdempotencyKey(), fingerprint };
      }
      return (
        await dataSource.catalog.createFamilyProduct(input, {
          idempotencyKey: pending.current.key,
        })
      ).data;
    },
    onSuccess: () => {
      pending.current = null;
      void invalidateCatalogWrite(queryClient);
    },
    onError: (error) => {
      if (isAppError(error) && !error.isNetworkError && error.status < 500) {
        pending.current = null;
      }
    },
  });
}

/** 编辑家庭商品（编辑权限；If-Match 版本必填）。 */
export function usePatchFamilyProductMutation(): UseMutationResult<
  CatalogProductResponse,
  unknown,
  { productId: string; version: number; patch: FamilyProductPatchRequest }
> {
  const dataSource = useDataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ productId, version, patch }) =>
      (await dataSource.catalog.patchFamilyProduct(productId, patch, { ifMatch: version })).data,
    onSuccess: () => {
      void invalidateCatalogWrite(queryClient);
    },
  });
}

/**
 * 停用家庭商品（软停用 status=deprecated；If-Match 版本必填）。
 *
 * 停用只影响后续条码解析与建议来源，不删除条目、不影响已创建物品；
 * 合并/批量治理为 P1 边界，本模块不提供。
 */
export function useDeprecateFamilyProductMutation(): UseMutationResult<
  void,
  unknown,
  { productId: string; version: number }
> {
  const dataSource = useDataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ productId, version }) => {
      await dataSource.catalog.deprecateFamilyProduct(productId, { ifMatch: version });
    },
    onSuccess: () => {
      void invalidateCatalogWrite(queryClient);
    },
  });
}
