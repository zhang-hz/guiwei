/**
 * 房间命令封装（feature 层唯一写入口）。
 *
 * 约束（frontend §10.1 / data-and-api §6.4）：
 * - 版本化写带 `If-Match`（来自 `Room.version`），冲突 409 保留草稿并提示重载；
 * - 成功后按失效矩阵失效房间/位置树/首页/管理台统计；
 * - 页面只调用本模块，不直接 fetch。
 */
import { useMutation, useQueryClient, type UseMutationResult } from "@tanstack/react-query";
import type { ReorderRequest, RoomListResponse, RoomPatchRequest, RoomResponse, RoomWriteRequest } from "@guiwei/shared";

import { useDataSource } from "../../data/datasource/context";
import type { AppError } from "../../data/http/app-error";
import { invalidateRoomWrite } from "../../data/query/invalidation";
import { QK } from "../../data/query/query-keys";

/** 新建房间。 */
export function useCreateRoomMutation(): UseMutationResult<RoomResponse, AppError, RoomWriteRequest> {
  const dataSource = useDataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input) => (await dataSource.rooms.create(input)).data,
    onSuccess: () => {
      void invalidateRoomWrite(queryClient);
    },
  });
}

/** 修改房间；`version` 来自 `Room.version`。 */
export function usePatchRoomMutation(): UseMutationResult<
  RoomResponse,
  AppError,
  { roomId: string; patch: RoomPatchRequest; version: number }
> {
  const dataSource = useDataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ roomId, patch, version }) =>
      (await dataSource.rooms.patch(roomId, patch, { ifMatch: version })).data,
    onSuccess: () => {
      void invalidateRoomWrite(queryClient);
    },
  });
}

/** 删除房间：非空时服务端返回 409 `ROOM_NOT_EMPTY`，不静默级联。 */
export function useDeleteRoomMutation(): UseMutationResult<void, AppError, { roomId: string }> {
  const dataSource = useDataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ roomId }) => {
      await dataSource.rooms.remove(roomId);
    },
    onSuccess: () => {
      void invalidateRoomWrite(queryClient);
    },
  });
}

/** 整组重排房间；成功后以响应更新列表缓存。 */
export function useReorderRoomsMutation(): UseMutationResult<RoomListResponse, AppError, ReorderRequest> {
  const dataSource = useDataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input) => (await dataSource.rooms.reorder(input)).data,
    onSuccess: (data) => {
      queryClient.setQueryData(QK.rooms, data);
      void invalidateRoomWrite(queryClient);
    },
  });
}
