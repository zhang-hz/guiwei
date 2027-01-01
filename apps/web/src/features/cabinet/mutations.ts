/**
 * 柜体场景写操作：收纳盒创建/修改/删除/叠放/移动，柜体复制与删除。
 *
 * 约束（data-and-api §6.4/§7.17）：
 * - PATCH / 放置 / 移动 / 删除带 `If-Match: W/"version"`，版本来自场景或容器 DTO；
 * - 创建收纳盒、移动容器为幂等写，由数据层补齐幂等键；
 * - 容量只展示，本模块与服务端都不会因超出容量拒绝写入；
 * - 成功后按失效矩阵失效柜体前缀（场景与格位详情）、容器列表、位置树与首页。
 */
import { useMutation, useQueryClient, type UseMutationResult } from "@tanstack/react-query";
import { useRef } from "react";
import type {
  CabinetDeleteResponse,
  CabinetPatchRequest,
  CabinetResponse,
  CabinetStructure,
  CabinetWriteRequest,
  ContainerMoveResponse,
  ContainerResponse,
  CreateContainerRequest,
  CreateContainerResponse,
  MoveContainerRequest,
  PatchContainerRequest,
  PlacementRequest,
  StructureApplyRequest,
  StructureApplyResponse,
  StructureValidateResponse,
} from "@guiwei/shared";

import { useDataSource } from "../../data/datasource/context";
import type { DataSource } from "../../data/datasource/types";
import type { AppError } from "../../data/http/app-error";
import { createIdempotencyKey, isAppError } from "../../data/index";
import {
  invalidateCabinetWrite,
  invalidateContainerWrite,
} from "../../data/query/invalidation";

/**
 * 新建柜子的命令实现（无 React 依赖，便于单测真实 id 与请求形状）。
 *
 * @param dataSource 注入的数据源。
 * @param input 共享契约的创建请求（含结构）。
 * @param idempotencyKey 同一次提交重试复用的幂等键。
 * @returns 服务端返回的柜体 DTO（页面据此跳转真实 `/cabinets/:id`）。
 */
export async function createCabinetCommand(
  dataSource: Pick<DataSource, "cabinets">,
  input: CabinetWriteRequest,
  idempotencyKey: string,
): Promise<CabinetResponse["cabinet"]> {
  return (await dataSource.cabinets.create(input, { idempotencyKey })).data.cabinet;
}

/**
 * 新建柜子（幂等；`If-Match` 不适用）。
 *
 * 幂等键按「同一份请求内容」复用：网络/5xx 失败重试不会重复建柜；
 * 内容变化或服务端 4xx 明确拒绝后换新键，让用户可以修正后重新提交。
 */
export function useCreateCabinetMutation(): UseMutationResult<
  CabinetResponse,
  AppError,
  { input: CabinetWriteRequest }
> {
  const dataSource = useDataSource();
  const queryClient = useQueryClient();
  const pendingKey = useRef<{ key: string; fingerprint: string } | null>(null);
  return useMutation({
    mutationFn: async ({ input }) => {
      const fingerprint = JSON.stringify(input);
      if (!pendingKey.current || pendingKey.current.fingerprint !== fingerprint) {
        pendingKey.current = { key: createIdempotencyKey(), fingerprint };
      }
      const cabinet = await createCabinetCommand(
        dataSource,
        input,
        pendingKey.current.key,
      );
      return { cabinet };
    },
    onSuccess: (response) => {
      pendingKey.current = null;
      void invalidateCabinetWrite(queryClient, { cabinetIds: [response.cabinet.id] });
    },
    onError: (error) => {
      if (isAppError(error) && !error.isNetworkError && error.status < 500) {
        pendingKey.current = null;
      }
    },
  });
}

/** 编辑柜子属性（名称/房间/模板）；`If-Match` 来自柜体 `version`。 */
export function usePatchCabinetMutation(): UseMutationResult<
  CabinetResponse,
  AppError,
  { cabinetId: string; patch: CabinetPatchRequest; version: number }
> {
  const dataSource = useDataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ cabinetId, patch, version }) =>
      (await dataSource.cabinets.patch(cabinetId, patch, { ifMatch: version })).data,
    onSuccess: (response) => {
      void invalidateCabinetWrite(queryClient, { cabinetIds: [response.cabinet.id] });
    },
  });
}

/** 应用新结构（幂等 + `If-Match`）；成功后服务端负责格位迁移。 */
export function useApplyCabinetStructureMutation(): UseMutationResult<
  StructureApplyResponse,
  AppError,
  { cabinetId: string; input: StructureApplyRequest; version: number }
> {
  const dataSource = useDataSource();
  const queryClient = useQueryClient();
  const pendingKey = useRef<{ key: string; fingerprint: string } | null>(null);
  return useMutation({
    mutationFn: async ({ cabinetId, input, version }) => {
      const fingerprint = JSON.stringify({ cabinetId, input, version });
      if (!pendingKey.current || pendingKey.current.fingerprint !== fingerprint) {
        pendingKey.current = { key: createIdempotencyKey(), fingerprint };
      }
      return (
        await dataSource.cabinets.applyStructure(cabinetId, input, {
          ifMatch: version,
          idempotencyKey: pendingKey.current.key,
        })
      ).data;
    },
    onSuccess: (_response, variables) => {
      pendingKey.current = null;
      void invalidateCabinetWrite(queryClient, { cabinetIds: [variables.cabinetId] });
    },
    onError: (error) => {
      if (isAppError(error) && !error.isNetworkError && error.status < 500) {
        pendingKey.current = null;
      }
    },
  });
}

/** 创建收纳盒（幂等）；成功后返回新容器与所在格位。 */
export function useCreateContainerMutation(
  cabinetId: string,
): UseMutationResult<
  CreateContainerResponse,
  AppError,
  { cellKey: string; input: CreateContainerRequest }
> {
  const dataSource = useDataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ cellKey, input }) =>
      (await dataSource.cells.createContainer(cellKey, input)).data,
    onSuccess: () => {
      void invalidateContainerWrite(queryClient, { cabinetIds: [cabinetId] });
    },
  });
}

/** 修改收纳盒（名称/类型/颜色/容量/隔板；If-Match 必填）。 */
export function usePatchContainerMutation(
  cabinetId: string,
): UseMutationResult<
  ContainerResponse,
  AppError,
  { containerId: string; patch: PatchContainerRequest; version: number }
> {
  const dataSource = useDataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ containerId, patch, version }) =>
      (await dataSource.containers.patch(containerId, patch, { ifMatch: version })).data,
    onSuccess: () => {
      void invalidateContainerWrite(queryClient, { cabinetIds: [cabinetId] });
    },
  });
}

/** 调整单个容器叠放坐标（If-Match 必填；容量不参与裁决）。 */
export function usePlaceContainerMutation(
  cabinetId: string,
): UseMutationResult<
  ContainerResponse,
  AppError,
  { containerId: string; placement: PlacementRequest; version: number }
> {
  const dataSource = useDataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ containerId, placement, version }) =>
      (await dataSource.containers.patchPlacement(containerId, placement, { ifMatch: version }))
        .data,
    onSuccess: () => {
      void invalidateContainerWrite(queryClient, { cabinetIds: [cabinetId] });
    },
  });
}

/** 整体移动容器（含子容器与物品；幂等 + If-Match）。 */
export function useMoveContainerMutation(
  cabinetId: string,
): UseMutationResult<
  ContainerMoveResponse,
  AppError,
  { containerId: string; input: MoveContainerRequest; version: number }
> {
  const dataSource = useDataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ containerId, input, version }) =>
      (await dataSource.containers.move(containerId, input, { ifMatch: version })).data,
    onSuccess: () => {
      void invalidateContainerWrite(queryClient, { cabinetIds: [cabinetId] });
    },
  });
}

/** 删除容器（软删进回收站；内容物按策略上移或进待归位，永不删物品）。 */
export function useDeleteContainerMutation(
  cabinetId: string,
): UseMutationResult<
  void,
  AppError,
  { containerId: string; version: number; strategy: "move_to_parent" | "inbox" }
> {
  const dataSource = useDataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ containerId, version, strategy }) => {
      // 共享契约有 ContainerDeleteResponse（movedItems/movedContainers），
      // 但 DataSource 契约目前按 `WriteResult<void>` 收口，响应体不可达；移动数由调用方按场景计数展示。
      await dataSource.containers.remove(containerId, { strategy }, { ifMatch: version });
    },
    onSuccess: () => {
      void invalidateContainerWrite(queryClient, { cabinetIds: [cabinetId] });
    },
  });
}

/** 复制柜子（只复制结构与属性）。 */
export function useCopyCabinetMutation(cabinetId: string): UseMutationResult<
  CabinetResponse,
  AppError,
  void
> {
  const dataSource = useDataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () => (await dataSource.cabinets.copy(cabinetId)).data,
    onSuccess: () => {
      void invalidateCabinetWrite(queryClient, { cabinetIds: [cabinetId] });
    },
  });
}

/** 删除柜子（物品/容器进入待归位，绝不级联删除；If-Match 必填）。 */
export function useDeleteCabinetMutation(cabinetId: string): UseMutationResult<
  CabinetDeleteResponse,
  AppError,
  { version: number }
> {
  const dataSource = useDataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ version }) =>
      (await dataSource.cabinets.remove(cabinetId, { strategy: "inbox" }, { ifMatch: version }))
        .data,
    onSuccess: () => {
      void invalidateCabinetWrite(queryClient, { cabinetIds: [cabinetId] });
    },
  });
}

/**
 * 结构编辑预检（不落库）：返回字段错误、格位 diff 与迁移影响。
 *
 * 与结构 apply 共用同一套服务端校验；管理台/后续 PC 编辑器在确认应用前先调用它，
 * 把「会移动多少物品/容器、有哪些软约束警告」展示给用户，避免直接 apply 造成意外迁移。
 */
export function useValidateCabinetStructureMutation(): UseMutationResult<
  StructureValidateResponse,
  AppError,
  { cabinetId: string; version: number; structure: CabinetStructure }
> {
  const dataSource = useDataSource();
  return useMutation({
    mutationFn: async ({ cabinetId, version, structure }) =>
      (await dataSource.cabinets.validateStructure(cabinetId, { structure, version })).data,
  });
}
