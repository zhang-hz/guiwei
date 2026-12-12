/**
 * 物品编辑的保存编排（页面共用）。
 *
 * 职责：把「提交 → 409 → 读取服务端当前版本 → 保留我的修改（重放一次）」包装成
 * 页面可直接消费的状态；具体重放语义在 `edit-command.ts` 的纯命令里。
 *
 * 约束：
 * - 只重放一次；重放仍冲突时重新进入冲突态，由用户再决定；
 * - 失败不丢草稿：草稿由调用方持有，本 hook 只暴露错误与冲突信息；
 * - 成功后由调用方决定跳转（详情页关闭弹层，编辑页回物品详情）。
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { ItemDTO, ItemResponse, PatchItemRequest } from "@guiwei/shared";

import { useDataSource } from "../../data/datasource/context";
import { invalidateItemWrite } from "../../data/query/invalidation";
import { QK } from "../../data/query/query-keys";
import {
  itemConflictView,
  submitItemPatch,
  type ItemConflictView,
} from "./edit-command";

/** 冲突态：服务端当前物品 + 将要重放的 PATCH + 可读视图。 */
export interface ItemEditConflictState {
  server: ItemDTO;
  patch: PatchItemRequest;
  view: ItemConflictView;
}

/** 一次编辑提交的结局。 */
export type ItemEditSaveOutcome = "saved" | "conflict" | "error";

/** 以服务端物品为基底构造 PATCH（重放时保证以最新版本为准）。 */
export type ItemPatchBuilder = (base: ItemDTO) => PatchItemRequest;

export function useItemEditSave(
  itemId: string,
  options: {
    onSaved: (item: ItemDTO) => void;
    /** 409 冲突时通知页面（页面据此给出可读提示；冲突条仍由本 hook 暴露）。 */
    onConflict?: (server: ItemDTO, view: ItemConflictView) => void;
  },
) {
  const dataSource = useDataSource();
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [conflict, setConflict] = useState<ItemEditConflictState | null>(null);
  const onSavedRef = useRef(options.onSaved);
  useEffect(() => {
    onSavedRef.current = options.onSaved;
  }, [options.onSaved]);
  const onConflictRef = useRef(options.onConflict);
  useEffect(() => {
    onConflictRef.current = options.onConflict;
  }, [options.onConflict]);
  const builderRef = useRef<ItemPatchBuilder | null>(null);

  const run = useCallback(
    async (
      build: ItemPatchBuilder,
      base: ItemDTO,
      version: number,
      replayAttempted: boolean,
    ): Promise<ItemEditSaveOutcome> => {
      builderRef.current = build;
      setBusy(true);
      setError(null);
      const outcome = await submitItemPatch(dataSource, itemId, build, base, version);
      setBusy(false);
      if (outcome.ok) {
        setConflict(null);
        // 保存成功后立即刷新详情缓存：编辑页会跳回详情，若只依赖后台 refetch 会短暂显示旧值。
        queryClient.setQueryData<ItemResponse>(QK.items.detail(itemId), { item: outcome.item });
        // 统一走失效矩阵：物品中心/待归位/柜内列表、位置树、3D 场景、标签与管理台一并刷新；
        // 只失效 `["item", id]` 会让编辑后的列表仍显示旧名称/旧位置。
        void invalidateItemWrite(queryClient, { itemId });
        onSavedRef.current(outcome.item);
        return "saved";
      }
      if (outcome.kind === "conflict") {
        const patch = build(outcome.server);
        const view = itemConflictView(outcome.server, patch, { replayAttempted });
        // 把服务端最新版本写回详情缓存：关闭弹层后再次编辑不会继续用过期版本。
        queryClient.setQueryData<ItemResponse>(QK.items.detail(itemId), { item: outcome.server });
        setConflict({ server: outcome.server, patch, view });
        onConflictRef.current?.(outcome.server, view);
        return "conflict";
      }
      setError(outcome.message);
      return "error";
    },
    [dataSource, itemId, queryClient],
  );

  /** 首次提交：`base` 为页面已加载的物品快照，`version` 为 If-Match。 */
  const submit = useCallback(
    (build: ItemPatchBuilder, base: ItemDTO, version: number) => run(build, base, version, false),
    [run],
  );

  /**
   * 保留我的修改（重做）：以冲突时读到的服务端版本重放一次。
   *
   * 只重放一次：重放后再次 409 时冲突视图标记 `replayAllowed=false`，
   * 页面只剩「重新加载」；本方法也拒绝再次调用，避免形成自动重试循环。
   *
   * @param build 可选的重放构造器；调用方传入当前草稿，避免用户冲突后继续编辑时重放旧值。
   */
  const replay = useCallback(
    async (build?: ItemPatchBuilder): Promise<ItemEditSaveOutcome> => {
      const chosen = build ?? builderRef.current;
      if (!conflict || !conflict.view.replayAllowed || !chosen) return "error";
      return run(chosen, conflict.server, conflict.server.version, true);
    },
    [conflict, run],
  );

  /** 放弃本地修改并返回服务端当前物品（调用方据此回填表单）。 */
  const takeServerVersion = useCallback((): ItemDTO | null => {
    const server = conflict?.server ?? null;
    setConflict(null);
    return server;
  }, [conflict]);

  return {
    submit,
    replay,
    takeServerVersion,
    conflict,
    error,
    busy,
    setError,
    dismissConflict: () => setConflict(null),
  };
}
