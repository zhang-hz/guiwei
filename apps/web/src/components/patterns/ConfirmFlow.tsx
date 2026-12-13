/**
 * ConfirmFlow：确认流程模板（触发 → 确认层 → pending → 失败内联 → 关闭）。
 *
 * 职责：把「一个危险/不可逆动作的确认生命周期」收敛为可复用状态机与唯一确认层
 * （ConfirmDialog），页面只提供动作文案、后果说明与真正的 mutation。
 *
 * 边界：不执行成功后的导航/刷新（由调用方 onConfirmed 决定）；不复制七态文案；
 * 确认层之外不做任何视觉。
 *
 * 依赖方向：components/patterns → components/layout/ConfirmDialog；不导入业务模块。
 */
import { useCallback, useState } from "react";

import {
  ConfirmDialog,
  type ConfirmDialogProps,
  type ConfirmSurface,
  type ConfirmTone,
} from "../layout/ConfirmDialog";

/** 确认流程的可见阶段；`idle/closed` 不渲染浮层。 */
export type ConfirmFlowPhase = "idle" | "open" | "pending" | "failed" | "done";

export interface ConfirmFlowProps {
  /** 是否打开；由 useConfirmFlow 管理，也可由调用方受控。 */
  open: boolean;
  /** 标题：动词 + 对象。 */
  title: string;
  /** 正文：后果 + 可逆性。 */
  description?: ConfirmDialogProps["description"];
  /** 确认按钮动词文案。 */
  confirmLabel: string;
  /** 取消按钮文案；默认「取消」。 */
  cancelLabel?: string;
  /** 确认色调；破坏性操作用 danger。 */
  tone?: ConfirmTone;
  /** 确认层表面；默认 auto（移动 Sheet / 桌面 Dialog）。 */
  surface?: ConfirmSurface;
  /** 真正的业务动作；返回 Promise 时自动 pending，reject 时保持打开并内联失败。 */
  onConfirm: () => void | Promise<void>;
  /** 关闭（取消/成功后）回调。 */
  onClose: () => void;
  /** testid 前缀。 */
  testId?: string;
  /** 桌面 Dialog 的 portal 宿主。 */
  portalTarget?: string;
}

/**
 * 渲染一个确认流程。
 *
 * @param props 见 {@link ConfirmFlowProps}。
 * @returns 确认层（空闲时不渲染）。
 */
export function ConfirmFlow({
  open,
  title,
  description,
  confirmLabel,
  cancelLabel,
  tone,
  surface,
  onConfirm,
  onClose,
  testId,
  portalTarget,
}: ConfirmFlowProps) {
  return (
    <ConfirmDialog
      open={open}
      title={title}
      description={description}
      confirmLabel={confirmLabel}
      cancelLabel={cancelLabel}
      tone={tone}
      surface={surface}
      onConfirm={onConfirm}
      onCancel={onClose}
      testId={testId}
      portalTarget={portalTarget}
    />
  );
}

/** useConfirmFlow 的返回值：流程阶段 + 打开/关闭命令。 */
export interface ConfirmFlowController {
  /** 是否打开确认层。 */
  open: boolean;
  /** 当前阶段。 */
  phase: ConfirmFlowPhase;
  /** 打开确认层。 */
  request: () => void;
  /** 关闭确认层（取消或成功后）。 */
  close: () => void;
}

/**
 * 管理一次确认流程的开关状态；成功后由调用方在 onConfirm 里调用 close()。
 *
 * @returns 受控开关与阶段；配合 {@link ConfirmFlow} 使用。
 */
export function useConfirmFlow(): ConfirmFlowController {
  const [open, setOpen] = useState(false);
  const [phase, setPhase] = useState<ConfirmFlowPhase>("idle");
  const request = useCallback(() => {
    setOpen(true);
    setPhase("open");
  }, []);
  const close = useCallback(() => {
    setOpen(false);
    setPhase("idle");
  }, []);
  return { open, phase, request, close };
}
