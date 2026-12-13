/**
 * 添加物品页的保存/重置命令（从页面抽出的领域流程）。
 *
 * 职责：把「离线/只读拦截 → 校验 → 新建或编辑提交 → 自动绑定推荐模型 → 成功/失败反馈」
 * 收敛为一个可测试的命令；页面只提供当前草稿、在线/权限与状态 setter。
 *
 * 边界：不渲染、不导航（成功后阶段切换由 `setStage` 表达；编辑保存后的跳转由
 * `useItemEditSave` 的 `onSaved` 决定）；不读取路由。
 */
import { useCallback, type MutableRefObject } from "react";
import type {
  CreateItemRequest,
  ItemDTO,
  ItemResponse,
  LocationTreeResponse,
  PatchItemRequest,
} from "@guiwei/shared";

import type { UploadTask } from "../../data/index";
import type { RecognizeOutcome } from "../ai/recognize";
import {
  cabinetIdForLocation,
  createAddItemDraft,
  describeCreateItemError,
  toCreateItemRequest,
  toPatchItemRequest,
  validateAddItemDraft,
  type AddItemDraft,
  type AddItemFieldErrors,
} from "./add-model";
import { itemEditorFieldLabel } from "./editor-fields";
import type { AddItemFormFeedback } from "./components/AddItemForm";
import type { AddItemStage } from "./add-route-state";

/** 编辑保存命令：由 `useItemEditSave` 提供。 */
interface EditSaveCommand {
  submit: (build: (base: ItemDTO) => PatchItemRequest, base: ItemDTO, version: number) => void;
}

/** 新建物品命令：由 `useCreateItemMutation` 提供。 */
interface CreateItemCommand {
  mutate: (
    variables: { input: CreateItemRequest; cabinetId?: string },
    options?: { onSuccess?: (response: ItemResponse) => void; onError?: (error: unknown) => void },
  ) => void;
}

/** {@link useAddItemSave} 的依赖。 */
export interface AddItemSaveDeps {
  draft: AddItemDraft;
  online: boolean;
  canWrite: boolean;
  isEdit: boolean;
  editItem: ItemDTO | null;
  normalizedTree: LocationTreeResponse | undefined;
  editSave: EditSaveCommand;
  createItem: CreateItemCommand;
  uploadAbortRef: MutableRefObject<AbortController | null>;
  setFieldErrors: (errors: AddItemFieldErrors) => void;
  setFeedback: (feedback: AddItemFormFeedback | null) => void;
  setCreatedItem: (item: ItemDTO | null) => void;
  setStage: (stage: AddItemStage) => void;
  setDraft: (draft: AddItemDraft) => void;
  setSelectedFile: (file: File | null) => void;
  setUpload: (upload: UploadTask | null) => void;
  setUploadError: (error: string | null) => void;
  setRecognition: (recognition: RecognizeOutcome | null) => void;
  setCatalogNotice: (notice: string | null) => void;
}

/**
 * 创建保存与「继续添加」命令。
 *
 * @param deps 页面当前草稿、命令与状态 setter。
 * @returns `save` 与 `resetForNew` 两个稳定命令。
 */
export function useAddItemSave(deps: AddItemSaveDeps): {
  save: () => void;
  resetForNew: () => void;
} {
  const {
    draft,
    online,
    canWrite,
    isEdit,
    editItem,
    normalizedTree,
    editSave,
    createItem,
    uploadAbortRef,
    setFieldErrors,
    setFeedback,
    setCreatedItem,
    setStage,
    setDraft,
    setSelectedFile,
    setUpload,
    setUploadError,
    setRecognition,
    setCatalogNotice,
  } = deps;

  const save = useCallback(() => {
    if (!online) {
      setFeedback({ tone: "notice", text: "当前离线，保存需要联网；恢复网络后再试。" });
      return;
    }
    if (!canWrite) {
      setFeedback({ tone: "notice", text: "你是只读成员，不能保存物品修改。" });
      return;
    }
    const validation = validateAddItemDraft(draft);
    setFieldErrors(validation);
    if (Object.keys(validation).length > 0) {
      // 与操作区禁用原因同一句话（「N 项需要修改：字段」），用户不用在按钮 title 里找原因。
      const labels = [...new Set(Object.keys(validation).map(itemEditorFieldLabel))];
      const names = labels.slice(0, 3).join("、");
      const more = labels.length > 3 ? " 等" : "";
      setFeedback({ tone: "error", text: `${labels.length} 项需要修改：${names}${more}` });
      return;
    }
    if (isEdit) {
      if (!editItem) {
        setFeedback({ tone: "error", text: "还没有读取到物品内容；稍后再试或返回详情页。" });
        return;
      }
      editSave.submit(
        (base) =>
          toPatchItemRequest(draft, base.attributes, {
            includeQuantity: editItem.inventory === null,
            includeUnit: editItem.inventory === null,
            includeExpiresAt: editItem.inventory === null,
          }),
        editItem,
        editItem.version,
      );
      return;
    }
    createItem.mutate(
      {
        input: toCreateItemRequest(draft),
        cabinetId: cabinetIdForLocation(draft.location, normalizedTree) ?? undefined,
      },
      {
        onSuccess: (response) => {
          setCreatedItem(response.item);
          setFeedback(null);
          setFieldErrors({});
          setStage("success");
        },
        onError: (error) => {
          const view = describeCreateItemError(error);
          setFieldErrors(view.fieldErrors);
          setFeedback({ tone: "error", text: view.message });
        },
      },
    );
  }, [
    canWrite,
    createItem,
    draft,
    editItem,
    editSave,
    isEdit,
    normalizedTree,
    online,
    setCreatedItem,
    setFeedback,
    setFieldErrors,
    setStage,
  ]);

  const resetForNew = useCallback(() => {
    uploadAbortRef.current?.abort();
    uploadAbortRef.current = null;
    setDraft(createAddItemDraft());
    setStage("entry");
    setSelectedFile(null);
    setUpload(null);
    setUploadError(null);
    setRecognition(null);
    setFeedback(null);
    setFieldErrors({});
    setCreatedItem(null);
    setCatalogNotice(null);
  }, [
    setCatalogNotice,
    setCreatedItem,
    setDraft,
    setFeedback,
    setFieldErrors,
    setRecognition,
    setSelectedFile,
    setStage,
    setUpload,
    setUploadError,
    uploadAbortRef,
  ]);

  return { save, resetForNew };
}
