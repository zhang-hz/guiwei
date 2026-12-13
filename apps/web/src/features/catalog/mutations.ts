/**
 * 商品目录写命令：家庭商品创建/编辑/停用与第三方缓存硬删除。
 *
 * 约束：
 * - 创建带幂等键；同一份内容重试复用，成功/明确失败后释放；
 * - 版本化写使用商品 `version` 作为 If-Match；缺失时服务端 428，客户端不补默认值；
 * - 第三方缓存删除只接受 `scope='third_party_cache'`，成功后失效 `catalog` 域根；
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
import { createIdempotencyKey, invalidateCatalogWrite, isAppError } from "../../data/index";
import { useDataSource } from "../../data/datasource/context";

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

/**
 * 硬删除第三方缓存商品（管理；If-Match 版本必填）。
 *
 * @returns 删除 mutation；入参为商品 id 与当前 `version`。
 *
 * @remarks 仅 `scope='third_party_cache'` 可删除；成功后失效目录列表与条码解析，
 * 已创建物品仍使用创建时的快照，家庭商品属于独立作用域，都不受影响。
 * 下一次解析会重新请求第三方来源，因此删除动作本身不触发外呼。
 */
export function useDeleteThirdPartyProductMutation(): UseMutationResult<
  void,
  unknown,
  { productId: string; version: number }
> {
  const dataSource = useDataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ productId, version }) => {
      await dataSource.catalog.deleteThirdPartyProduct(productId, { ifMatch: version });
    },
    onSuccess: () => {
      void invalidateCatalogWrite(queryClient);
    },
  });
}
