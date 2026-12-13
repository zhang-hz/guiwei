/**
 * 物品编辑状态机（管理台编辑对话框与 Inspector 共用）。
 *
 * 职责：加载详情 → 回填共享草稿 → 校验/差异 → If-Match PATCH → 409 冲突重放。
 * 边界：
 * - 字段规则与 payload 全部来自 `features/item/editor-fields`，本 hook 只编排 UI 状态；
 * - 409 沿用 `features/item/use-item-edit-save`：读取服务端最新版本，允许用户选择重新加载或重放一次；
 * - 危险状态迁移（遗失/丢弃/捐出）在提交前要求二次确认，不静默写入；
 * - 只有 viewer 只读或离线时禁用写入；失败不丢草稿。
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { ItemDTO } from "@guiwei/shared";

import { useItemQuery } from "../../../features/item/queries";
import { useItemEditSave } from "../../../features/item/use-item-edit-save";
import {
  itemEditorDraftFromItem,
  itemEditorPatchFromDraft,
  type ItemEditorDraft,
  type ItemEditorFieldErrors,
} from "../../../features/item/editor-fields";
import {
  statusChangeNeedsConfirm,
  statusConfirmText,
  type WritableItemStatus,
} from "../../../features/item/status";
import { invalidateItemWrite } from "../../../data/query/invalidation";
import { QK } from "../../../data/query/query-keys";

export interface UseItemEditorOptions {
  /** 选中物品；null 时编辑状态清空。 */
  itemId: string | null;
  online: boolean;
  canWrite: boolean;
  onSaved?: (item: ItemDTO) => void;
}

export function useItemEditor({ itemId, online, canWrite, onSaved }: UseItemEditorOptions) {
  const query = useItemQuery(itemId ?? undefined);
  const item = query.data?.item ?? null;
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState<ItemEditorDraft | null>(null);
  const [fieldErrors, setFieldErrors] = useState<ItemEditorFieldErrors>({});
  const [localError, setLocalError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pendingStatus, setPendingStatus] = useState<WritableItemStatus | null>(null);
  const loadedForRef = useRef<string | null>(null);

  const save = useItemEditSave(itemId ?? "", {
    onSaved: (saved) => {
      queryClient.setQueryData<{ item: ItemDTO }>(QK.items.detail(saved.id), { item: saved });
      void invalidateItemWrite(queryClient, { itemId: saved.id });
      void queryClient.invalidateQueries({ queryKey: QK.admin.all });
      setPendingStatus(null);
      setLocalError(null);
      setNotice("已保存修改。");
      onSaved?.(saved);
    },
  });

  // 只在「切换到另一件物品」时回填草稿；409 会把最新版本写回详情缓存，
  // 若跟随 item 每次变化重置，会丢掉用户尚未重放的本地修改。
  useEffect(() => {
    if (!item) {
      loadedForRef.current = null;
      setDraft(null);
      setFieldErrors({});
      return;
    }
    if (loadedForRef.current === item.id) return;
    loadedForRef.current = item.id;
    setDraft(itemEditorDraftFromItem(item));
    setFieldErrors({});
    setLocalError(null);
    setNotice(null);
    setPendingStatus(null);
  }, [item]);

  useEffect(() => {
    if (itemId === null) loadedForRef.current = null;
  }, [itemId]);

  const writeBlocked = !online
    ? "当前离线，写操作需要联网；恢复网络后再试。"
    : !canWrite
      ? "你是只读成员，不能编辑物品。"
      : null;

  const updateDraft = useCallback((patch: Partial<ItemEditorDraft>) => {
    setDraft((current) => (current ? { ...current, ...patch } : current));
    setFieldErrors((current) => {
      if (Object.keys(current).length === 0) return current;
      const next = { ...current };
      for (const key of Object.keys(patch) as (keyof ItemEditorDraft)[]) delete next[key];
      return next;
    });
    setLocalError(null);
    setNotice(null);
  }, []);

  const buildPatch = useCallback(
    (base: ItemDTO) => {
      if (!draft) return {};
      const result = itemEditorPatchFromDraft(draft, base);
      return result.ok ? result.patch : {};
    },
    [draft],
  );

  const runSave = useCallback(() => {
    if (!item || !draft) return;
    if (writeBlocked) {
      setLocalError(writeBlocked);
      return;
    }
    const result = itemEditorPatchFromDraft(draft, item);
    if (!result.ok) {
      setFieldErrors(result.fieldErrors);
      setLocalError(result.errors[0] ?? "请先修正表单中的错误。");
      return;
    }
    if (Object.keys(result.patch).length === 0) {
      setLocalError("没有需要保存的修改。");
      return;
    }
    setFieldErrors({});
    setLocalError(null);
    void save.submit((base) => {
      const next = itemEditorPatchFromDraft(draft, base);
      return next.ok ? next.patch : {};
    }, item, item.version);
  }, [draft, item, save, writeBlocked]);

  /** 保存入口：危险状态迁移先确认，其余直接提交。 */
  const submit = useCallback(() => {
    if (!item || !draft) return;
    if (draft.status !== item.status && statusChangeNeedsConfirm(draft.status)) {
      setPendingStatus(draft.status);
      return;
    }
    runSave();
  }, [draft, item, runSave]);

  const confirmStatusChange = useCallback(() => {
    setPendingStatus(null);
    runSave();
  }, [runSave]);

  const cancelStatusChange = useCallback(() => setPendingStatus(null), []);

  /** 409「重新加载」：放弃本地草稿，回填服务端最新版本。 */
  const reloadFromServer = useCallback(() => {
    const server = save.takeServerVersion();
    if (!server) return;
    setDraft(itemEditorDraftFromItem(server));
    setFieldErrors({});
    setLocalError("已载入家人刚保存的最新内容，你的本地修改已放弃。");
    setPendingStatus(null);
  }, [save]);

  /** 409「保留我的修改」：以最新版本为基底重放一次（当前草稿）。 */
  const replay = useCallback(() => {
    void save.replay(buildPatch);
  }, [buildPatch, save]);

  let dirty = false;
  if (draft && item) {
    const dirtyResult = itemEditorPatchFromDraft(draft, item);
    dirty = dirtyResult.ok && Object.keys(dirtyResult.patch).length > 0;
  }

  return {
    item,
    query,
    draft,
    fieldErrors,
    updateDraft,
    writeBlocked,
    error: localError ?? save.error,
    conflict: save.conflict?.view ?? null,
    busy: save.busy,
    dirty,
    notice,
    submit,
    reloadFromServer,
    replay,
    dismissConflict: save.dismissConflict,
    pendingStatus,
    pendingStatusText: pendingStatus ? statusConfirmText(pendingStatus) : null,
    confirmStatusChange,
    cancelStatusChange,
  };
}
