/**
 * 柜体页写操作编排：权限闸门、错误文案、成功后场景刷新。
 *
 * 边界：本 hook 只负责命令与反馈；Sheet 的开关、选中项与编辑器字段由页面状态 hook 管理。
 * 容量只展示：任何写操作都不因容量超出被拦截。
 */
import { useMemo, useState } from "react";
import type { UseQueryResult } from "@tanstack/react-query";
import type {
  ContainerResponse,
  CreateContainerResponse,
  PatchContainerRequest,
  SceneResponse,
} from "@guiwei/shared";

import { isAppError } from "../../data/http/app-error";
import type { Container } from "../../data/model";
import { useSplitItemMutation } from "../item/mutations";
import {
  createContainerRequestFromDraft,
  type ContainerDraft,
} from "./container-draft";
import {
  useCopyCabinetMutation,
  useCreateContainerMutation,
  useDeleteCabinetMutation,
  useDeleteContainerMutation,
  useMoveContainerMutation,
  usePatchContainerMutation,
  usePlaceContainerMutation,
} from "./mutations";
import type { CabinetSceneModel, SceneContainer } from "./scene/adapter";
import { toPlacementInput } from "./scene/adapter";
import { describeCabinetWriteError } from "./scene/view-model";

/** 页面内联反馈（与 toast 并存：错误保留在页面，成功只走 toast）。 */
export interface CabinetFeedback {
  tone: "error" | "notice";
  text: string;
}

/** 写操作用到的上下文。 */
export interface CabinetActionOptions {
  cabinetId: string;
  model: CabinetSceneModel | null;
  sceneQuery: UseQueryResult<SceneResponse>;
  canWrite: boolean;
  collectionItemId: string | null;
  collectionItemQuantity: number;
  collectionItemVersion: number | null;
  onToast: (text: string) => void;
}

/** 收纳盒可编辑字段；`capacityPoints` 对应 PATCH 契约，`null` 表示恢复类型默认。 */
export interface ContainerUpdatePatch extends Partial<Container> {
  capacityPoints?: number | null;
}

/** 柜体页写操作集合。 */
export function useCabinetActions(options: CabinetActionOptions) {
  const {
    cabinetId,
    model,
    sceneQuery,
    canWrite,
    collectionItemId,
    collectionItemQuantity,
    collectionItemVersion,
    onToast,
  } = options;
  const [feedback, setFeedback] = useState<CabinetFeedback | null>(null);
  const createContainerMutation = useCreateContainerMutation(cabinetId);
  const patchContainerMutation = usePatchContainerMutation(cabinetId);
  const placeContainerMutation = usePlaceContainerMutation(cabinetId);
  const moveContainerMutation = useMoveContainerMutation(cabinetId);
  const deleteContainerMutation = useDeleteContainerMutation(cabinetId);
  const copyCabinetMutation = useCopyCabinetMutation(cabinetId);
  const deleteCabinetMutation = useDeleteCabinetMutation(cabinetId);
  const splitItemMutation = useSplitItemMutation(collectionItemId ?? "");

  const readOnly = useMemo(
    () => !canWrite,
    [canWrite],
  );

  const refuse = (): false => {
    setFeedback({ tone: "error", text: "只读成员不能修改柜体，先请编辑成员操作" });
    return false;
  };

  const report = (error: unknown): void => {
    const text = describeCabinetWriteError(error);
    const conflict = isAppError(error) && (error.status === 409 || error.code === "CONFLICT");
    setFeedback({ tone: conflict ? "notice" : "error", text });
    if (conflict) void sceneQuery.refetch();
  };

  const refreshScene = async (): Promise<void> => {
    await sceneQuery.refetch();
  };

  const createContainer = async (
    draft: ContainerDraft,
  ): Promise<CreateContainerResponse | null> => {
    if (!canWrite) {
      refuse();
      return null;
    }
    try {
      const response = await createContainerMutation.mutateAsync({
        cellKey: draft.cellKey,
        input: createContainerRequestFromDraft(draft),
      });
      await refreshScene();
      setFeedback(null);
      onToast(`已创建「${draft.name}」`);
      return response;
    } catch (error) {
      report(error);
      return null;
    }
  };

  const updateContainer = async (
    containerId: string,
    patch: ContainerUpdatePatch,
    options: { refresh?: boolean } = {},
  ): Promise<boolean> => {
    if (!canWrite) {
      refuse();
      return false;
    }
    const target: SceneContainer | undefined = model?.containers.find(
      (container) => container.id === containerId,
    );
    if (!target) {
      setFeedback({ tone: "error", text: "收纳盒已经不在场景里，刷新后再试" });
      return false;
    }
    try {
      let response: ContainerResponse | null = null;
      if (patch.placement) {
        response = await placeContainerMutation.mutateAsync({
          containerId,
          placement: toPlacementInput(patch.placement),
          version: target.version,
        });
      }
      const attributePatch: PatchContainerRequest = {};
      if (patch.name !== undefined) attributePatch.name = patch.name;
      if (patch.color !== undefined) attributePatch.color = patch.color;
      if (patch.capacityPoints !== undefined) attributePatch.capacityPoints = patch.capacityPoints;
      if (patch.compartments !== undefined) {
        attributePatch.compartments = patch.compartments as unknown as Record<string, unknown>;
      }
      if (Object.keys(attributePatch).length > 0) {
        response = await patchContainerMutation.mutateAsync({
          containerId,
          patch: attributePatch,
          version: response?.container.version ?? target.version,
        });
      }
      if (options.refresh !== false) await refreshScene();
      setFeedback(null);
      return true;
    } catch (error) {
      report(error);
      return false;
    }
  };

  const moveContainer = async (containerId: string, cellKey: string): Promise<boolean> => {
    if (!canWrite) return refuse();
    const target = model?.containers.find((container) => container.id === containerId);
    if (!target) {
      setFeedback({ tone: "error", text: "收纳盒已经不在场景里，刷新后再试" });
      return false;
    }
    try {
      await moveContainerMutation.mutateAsync({
        containerId,
        input: { to: { cellKey } },
        version: target.version,
      });
      await refreshScene();
      setFeedback(null);
      return true;
    } catch (error) {
      report(error);
      return false;
    }
  };

  const deleteContainer = async (
    containerId: string,
    strategy: "move_to_parent" | "inbox" = "move_to_parent",
  ): Promise<{ strategy: "move_to_parent" | "inbox"; movedItems: number; movedContainers: number } | null> => {
    if (!canWrite) {
      refuse();
      return null;
    }
    const target = model?.containers.find((container) => container.id === containerId);
    if (!target) {
      setFeedback({ tone: "error", text: "收纳盒已经不在场景里，刷新后再试" });
      return null;
    }
    try {
      await deleteContainerMutation.mutateAsync({
        containerId,
        version: target.version,
        strategy,
      });
      await refreshScene();
      setFeedback(null);
      // 服务端删除响应带 movedItems/movedContainers，但 DataSource 契约当前丢弃响应体；
      // 用场景里的直接计数给出可核对的结果说明（进度文档记录该缺口）。
      return {
        strategy,
        movedItems: target.itemCount,
        movedContainers: target.childCount,
      };
    } catch (error) {
      report(error);
      return null;
    }
  };

  const copyCabinet = async (): Promise<string | null> => {
    if (!canWrite) {
      refuse();
      return null;
    }
    try {
      const response = await copyCabinetMutation.mutateAsync();
      onToast("已复制柜子（物品需重新放入）");
      return response.cabinet.id;
    } catch (error) {
      report(error);
      return null;
    }
  };

  const deleteCabinet = async (): Promise<boolean> => {
    if (!canWrite) return refuse();
    const version = sceneQuery.data?.cabinet.version;
    if (!version) {
      setFeedback({ tone: "error", text: "柜体信息还没加载好，请稍后重试" });
      return false;
    }
    try {
      await deleteCabinetMutation.mutateAsync({ version });
      return true;
    } catch (error) {
      report(error);
      return false;
    }
  };

  /** 把一组集合件拆成独立记录：源记录保留 1 件，其余生成新记录。 */
  const splitCollectionItem = async (): Promise<number | null> => {
    if (!canWrite) {
      refuse();
      return null;
    }
    if (!collectionItemId || collectionItemVersion === null) {
      setFeedback({ tone: "notice", text: "正在读取物品信息，稍后再试" });
      return null;
    }
    const splitCount = Math.max(1, Math.round(collectionItemQuantity) - 1);
    try {
      const response = await splitItemMutation.mutateAsync({
        splitCount,
        version: collectionItemVersion,
      });
      await refreshScene();
      setFeedback(null);
      return response.newItems.length + 1;
    } catch (error) {
      report(error);
      return null;
    }
  };

  return {
    feedback,
    setFeedback,
    readOnly,
    refreshScene,
    createContainer,
    updateContainer,
    moveContainer,
    deleteContainer,
    copyCabinet,
    deleteCabinet,
    splitCollectionItem,
    splitPending: splitItemMutation.isPending,
  };
}

/** 写操作集合的形状。 */
export type CabinetActions = ReturnType<typeof useCabinetActions>;
