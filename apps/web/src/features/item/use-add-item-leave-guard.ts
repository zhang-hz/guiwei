/**
 * 添加物品页的未保存离开守卫。
 *
 * 职责：判断表单是否有未保存内容；页面级返回时先确认；刷新/关闭标签页时用
 * `beforeunload` 兜底。长表单内容（照片、条码、标签、备注）都算内容，避免误触丢失。
 *
 * 边界：不渲染确认层（确认层 JSX 留在页面，复用共享 `ConfirmDialog`）；
 * 不导航非离开类动作（「返回上一步」只是阶段回退，不丢草稿，不在此拦截）。
 */
import { useCallback, useEffect, useState } from "react";

import { isAddItemDraftDirty, type AddItemDraft } from "./add-model";
import type { AddItemStage } from "./add-route-state";

/** {@link useAddItemLeaveGuard} 的依赖。 */
export interface AddItemLeaveGuardDeps {
  draft: AddItemDraft;
  /** 基准草稿：新建为默认草稿，编辑为服务端回填草稿。 */
  baseDraft: AddItemDraft;
  stage: AddItemStage;
  isEdit: boolean;
  editId: string;
  /** 编辑模式返回物品详情；新建模式返回来源页。 */
  leavePage: () => void;
}

/** 未保存离开守卫的返回值。 */
export interface AddItemLeaveGuard {
  /** 表单是否有未保存内容。 */
  draftDirty: boolean;
  /** 离开确认层是否打开。 */
  leaveConfirmOpen: boolean;
  /** 页面级返回：有内容先弹确认，否则直接离开。 */
  requestLeave: () => void;
  /** 确认放弃并离开。 */
  confirmLeave: () => void;
  /** 取消离开，继续填写。 */
  cancelLeave: () => void;
}

/**
 * 创建未保存离开守卫。
 *
 * @param deps 草稿、阶段与离开动作。
 * @returns 守卫状态与命令。
 */
export function useAddItemLeaveGuard(deps: AddItemLeaveGuardDeps): AddItemLeaveGuard {
  const { draft, baseDraft, stage, leavePage } = deps;
  const [leaveConfirmOpen, setLeaveConfirmOpen] = useState(false);
  const draftDirty = stage === "form" && isAddItemDraftDirty(draft, baseDraft);

  const requestLeave = useCallback(() => {
    if (draftDirty) {
      setLeaveConfirmOpen(true);
      return;
    }
    leavePage();
  }, [draftDirty, leavePage]);

  const confirmLeave = useCallback(() => {
    setLeaveConfirmOpen(false);
    leavePage();
  }, [leavePage]);

  const cancelLeave = useCallback(() => setLeaveConfirmOpen(false), []);

  // 刷新/关闭标签页时同样提示未保存内容（SPA 内导航由 requestLeave 拦截）。
  useEffect(() => {
    if (!draftDirty) return;
    const guard = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", guard);
    return () => window.removeEventListener("beforeunload", guard);
  }, [draftDirty]);

  return { draftDirty, leaveConfirmOpen, requestLeave, confirmLeave, cancelLeave };
}
