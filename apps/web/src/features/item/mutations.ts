/**
 * 物品写操作（feature 层唯一写入口，覆盖详情与添加页）。
 *
 * 约束（data-and-api §6.4/§7.17）：
 * - PATCH/move/split/删除均带 `If-Match: W/"version"`，409 冲突由调用方提示重载；
 * - 创建/移动/拆分/恢复为幂等写；创建由命令层复用同一份表单内容的幂等键；
 * - 成功后按失效矩阵失效详情/列表/历史/位置树/首页/柜体场景；收藏用局部缓存更新避免整页闪烁。
 */
import {
  useMutation,
  useQueryClient,
  type QueryClient,
  type UseMutationResult,
} from "@tanstack/react-query";
import { useRef } from "react";
import type {
  AddPhotosRequest,
  CreateItemRequest,
  PatchItemModelRequest,
  FavoriteRequest,
  FavoriteResponse,
  ItemDeleteResponse,
  ItemMoveResponse,
  ItemPhoto,
  ItemResponse,
  MoveItemRequest,
  PatchItemRequest,
  PhotosResponse,
  SplitItemResponse,
  UpdatePhotoRequest,
} from "@guiwei/shared";

import { useDataSource } from "../../data/datasource/context";
import type { DataSource } from "../../data/datasource/types";
import type { AppError } from "../../data/http/app-error";
import { createIdempotencyKey, isAppError } from "../../data/index";
import {
  invalidateFavoriteWrite,
  invalidateItemWrite,
  invalidateModelWrite,
  invalidatePhotoWrite,
} from "../../data/query/invalidation";
import { QK } from "../../data/query/query-keys";
import type { WritableItemStatus } from "./status";

/** 创建物品（幂等键由调用层复用；位置在请求内单一提交）。 */
export function useCreateItemMutation(): UseMutationResult<
  ItemResponse,
  AppError,
  { input: CreateItemRequest; cabinetId?: string }
> {
  const dataSource = useDataSource();
  const queryClient = useQueryClient();
  // 同一份表单内容在网络/5xx 失败后重试时复用幂等键，避免重复创建；
  // 内容变化或服务端明确拒绝（4xx）后换新键，让用户能修正后重新提交。
  const pendingKey = useRef<{ key: string; fingerprint: string } | null>(null);
  return useMutation({
    mutationFn: async ({ input }) => {
      const fingerprint = JSON.stringify(input);
      if (!pendingKey.current || pendingKey.current.fingerprint !== fingerprint) {
        pendingKey.current = { key: createIdempotencyKey(), fingerprint };
      }
      const result = await dataSource.items.create(input, {
        idempotencyKey: pendingKey.current.key,
      });
      return result.data;
    },
    onSuccess: (response, variables) => {
      pendingKey.current = null;
      // 有柜体位置时一并失效该柜体场景，3D 页面无需等待下次进入才更新。
      void invalidateItemWrite(queryClient, {
        itemId: response.item.id,
        cabinetIds: variables.cabinetId ? [variables.cabinetId] : [],
      });
    },
    onError: (error) => {
      if (isAppError(error) && !error.isNetworkError && error.status < 500) {
        pendingKey.current = null;
      }
    },
  });
}

/** 编辑物品（If-Match）。 */
export function usePatchItemMutation(itemId: string): UseMutationResult<
  ItemResponse,
  AppError,
  { patch: PatchItemRequest; version: number }
> {
  const dataSource = useDataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ patch, version }) =>
      (await dataSource.items.patch(itemId, patch, { ifMatch: version })).data,
    onSuccess: () => {
      void invalidateItemWrite(queryClient, { itemId });
    },
  });
}

/**
 * 更改物品状态（If-Match）。
 *
 * 只接受可写状态；成功后先用响应覆盖详情缓存，再按物品失效矩阵刷新列表/历史/管理台。
 * 409/404/428 主动失效详情，让页面用服务端最新版本重新渲染，避免继续用过期 If-Match 重试。
 */
export function useItemStatusMutation(itemId: string): UseMutationResult<
  ItemResponse,
  AppError,
  { status: WritableItemStatus; version: number }
> {
  const dataSource = useDataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ status, version }) =>
      (await dataSource.items.patch(itemId, { status }, { ifMatch: version })).data,
    onSuccess: (response) => {
      queryClient.setQueryData<ItemResponse>(QK.items.detail(itemId), response);
      void invalidateItemWrite(queryClient, { itemId });
    },
    onError: (error) => {
      if (isAppError(error) && (error.status === 409 || error.status === 404 || error.status === 428)) {
        void queryClient.invalidateQueries({ queryKey: QK.items.all(itemId) });
      }
    },
  });
}

/** 移动位置（格位/收纳盒/待归位）。 */
export function useMoveItemMutation(itemId: string): UseMutationResult<
  ItemMoveResponse,
  AppError,
  { input: MoveItemRequest; version: number }
> {
  const dataSource = useDataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ input, version }) =>
      (await dataSource.items.move(itemId, input, { ifMatch: version })).data,
    onSuccess: () => {
      void invalidateItemWrite(queryClient, { itemId });
    },
  });
}

/** 拆分集合件（库存型物品不可拆分，按钮层已禁用）。 */
export function useSplitItemMutation(itemId: string): UseMutationResult<
  SplitItemResponse,
  AppError,
  { splitCount: number; version: number }
> {
  const dataSource = useDataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ splitCount, version }) =>
      (await dataSource.items.split(itemId, { splitCount }, { ifMatch: version })).data,
    onSuccess: () => {
      void invalidateItemWrite(queryClient, { itemId });
    },
  });
}

/** 收藏切换：返回局部响应，直接更新详情缓存。 */
export function useFavoriteItemMutation(itemId: string): UseMutationResult<
  FavoriteResponse,
  AppError,
  FavoriteRequest
> {
  const dataSource = useDataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input) => (await dataSource.items.favorite(itemId, input)).data,
    onSuccess: (favorite) => {
      queryClient.setQueryData<ItemResponse>(QK.items.detail(itemId), (previous) =>
        previous ? { item: { ...previous.item, isFavorite: favorite.isFavorite, version: favorite.version } } : previous,
      );
      // 收藏筛选列表必须一起失效（`isFavorite` 参与列表过滤），只失效详情会看到旧筛选结果。
      void invalidateFavoriteWrite(queryClient, itemId);
    },
  });
}

/** 软删（回收站，30 天保留）。 */
export function useDeleteItemMutation(itemId: string): UseMutationResult<
  ItemDeleteResponse,
  AppError,
  { version: number }
> {
  const dataSource = useDataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ version }) =>
      (await dataSource.items.remove(itemId, { ifMatch: version })).data,
    onSuccess: () => {
      void invalidateItemWrite(queryClient, { itemId });
    },
  });
}

/** 从回收站恢复。 */
export function useRestoreItemMutation(itemId: string): UseMutationResult<ItemResponse, AppError, void> {
  const dataSource = useDataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () => (await dataSource.items.restore(itemId)).data,
    onSuccess: () => {
      void invalidateItemWrite(queryClient, { itemId });
    },
  });
}

/**
 * 按物品 id 移动（待归位页的快速移动）。
 *
 * 与 `useMoveItemMutation` 的差异：id 在变量里传入，避免在列表循环中调用 hook；
 * 成功后失效物品族、回收站、位置树、首页与管理统计。
 */
export function useMoveItemByIdMutation(): UseMutationResult<
  ItemMoveResponse,
  AppError,
  { itemId: string; input: MoveItemRequest; version: number }
> {
  const dataSource = useDataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ itemId, input, version }) =>
      (await dataSource.items.move(itemId, input, { ifMatch: version })).data,
    onSuccess: (_response, variables) => {
      void invalidateItemWrite(queryClient, { itemId: variables.itemId });
    },
    onError: (error, variables) => {
      // 版本冲突/目标失效时让详情与列表回到服务端最新值；不静默重放移动。
      if (
        isAppError(error) &&
        (error.status === 409 || error.status === 404 || error.status === 428)
      ) {
        void queryClient.invalidateQueries({ queryKey: QK.items.all(variables.itemId) });
      }
    },
  });
}

/** 按物品 id 从回收站恢复（列表行级操作）。 */
export function useRestoreItemByIdMutation(): UseMutationResult<
  ItemResponse,
  AppError,
  { itemId: string }
> {
  const dataSource = useDataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ itemId }) => (await dataSource.items.restore(itemId)).data,
    onSuccess: (_response, variables) => {
      void invalidateItemWrite(queryClient, { itemId: variables.itemId });
    },
  });
}

/** 彻底删除回收站物品（不可恢复；界面二次确认后调用）。 */
export function usePurgeItemByIdMutation(): UseMutationResult<
  void,
  AppError,
  { itemId: string }
> {
  const dataSource = useDataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ itemId }) => {
      await dataSource.items.purge(itemId);
    },
    onSuccess: (_response, variables) => {
      void invalidateItemWrite(queryClient, { itemId: variables.itemId });
    },
  });
}

/* ---------------- 照片：挂接、排序/主图、删除 ---------------- */

/** 用响应照片覆盖详情缓存，避免整页重取时闪白。 */
function applyPhotos(queryClient: QueryClient, itemId: string, photos: ItemPhoto[]): void {
  queryClient.setQueryData<ItemResponse>(QK.items.detail(itemId), (previous) =>
    previous ? { ...previous, item: { ...previous.item, photos } } : previous,
  );
}

/** 挂接已上传的照片文件（幂等：同一 fileId 不重复挂接）。 */
export async function addItemPhotosCommand(
  dataSource: Pick<DataSource, "items">,
  itemId: string,
  fileIds: readonly string[],
  idempotencyKey: string = createIdempotencyKey(),
): Promise<PhotosResponse> {
  const input: AddPhotosRequest = { fileIds: [...fileIds] };
  return (await dataSource.items.addPhotos(itemId, input, { idempotencyKey })).data;
}

/** 更新照片排序或设为主图。 */
export async function updateItemPhotoCommand(
  dataSource: Pick<DataSource, "items">,
  itemId: string,
  photoId: string,
  patch: UpdatePhotoRequest,
): Promise<PhotosResponse> {
  return (await dataSource.items.updatePhoto(itemId, photoId, patch)).data;
}

/** 删除照片（服务端把最小 sortOrder 升为主图）。 */
export async function deleteItemPhotoCommand(
  dataSource: Pick<DataSource, "items">,
  itemId: string,
  photoId: string,
): Promise<PhotosResponse> {
  return (await dataSource.items.deletePhoto(itemId, photoId)).data;
}

/**
 * 物品照片写操作（详情页与编辑流程共用）。
 *
 * 成功后先用响应更新详情缓存，再按失效矩阵刷新列表/管理台/柜体场景；
 * 失败原样抛 `AppError`，由调用方转成可读文案。
 */
export function useItemPhotoMutations(itemId: string) {
  const dataSource = useDataSource();
  const queryClient = useQueryClient();
  const settle = (response: PhotosResponse) => {
    applyPhotos(queryClient, itemId, response.photos);
    void invalidatePhotoWrite(queryClient, itemId);
  };

  const add = useMutation({
    mutationFn: async ({ fileIds }: { fileIds: string[] }) =>
      addItemPhotosCommand(dataSource, itemId, fileIds),
    onSuccess: settle,
  });
  const update = useMutation({
    mutationFn: async ({ photoId, patch }: { photoId: string; patch: UpdatePhotoRequest }) =>
      updateItemPhotoCommand(dataSource, itemId, photoId, patch),
    onSuccess: settle,
  });
  const remove = useMutation({
    mutationFn: async ({ photoId }: { photoId: string }) =>
      deleteItemPhotoCommand(dataSource, itemId, photoId),
    onSuccess: settle,
  });

  return { add, update, remove };
}


/**
 * 绑定/更换物品模型（editor；`If-Match` 来自物品版本）。
 *
 * 约束：物品绑定端点当前仍按旧 revision 序号校验；新生成内容的同事务绑定只能在模型库
 * 「预览确认」中完成。本命令只用于既有绑定字段编辑（颜色/大小/朝向等覆盖参数）。
 */
export function useBindModelToItemMutation(): UseMutationResult<
  ItemResponse,
  AppError,
  { itemId: string; itemVersion: number; patch: PatchItemModelRequest }
> {
  const dataSource = useDataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ itemId, itemVersion, patch }) =>
      (
        await dataSource.items.patchModel(itemId, patch, {
          idempotencyKey: createIdempotencyKey(),
          ifMatch: itemVersion,
        })
      ).data,
    onSuccess: (_response, variables) => {
      void invalidateItemWrite(queryClient, { itemId: variables.itemId });
      void invalidateModelWrite(queryClient, { itemId: variables.itemId });
    },
  });
}
