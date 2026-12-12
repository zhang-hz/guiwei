/**
 * ConfirmDialog：破坏性/不可逆操作二次确认的唯一实现（ConfirmFlow 的确认层）。
 *
 * 职责：一个确认流程的完整状态——打开层、异步 pending 防双击、失败内联不关闭、
 * Esc/遮罩可关、危险操作默认焦点在取消——移动端用 Sheet、桌面用 Dialog，
 * 调用方只提供「动词+对象」标题、后果/可逆性说明与确认动作。
 *
 * 边界：
 * - 不负责触发入口与业务 mutation（调用方持有 open 与 onConfirm）；不在成功后自动关闭，
 *   由调用方在 mutation 成功后把 open 置 false，避免组件猜测导航语义；
 * - 不做文案映射：错误由调用方经 `page-state-copy` 的 `describe*` 映射后以 `error` 传入；
 *   未传时组件为异步 rejection 提供稳定的兜底短句（不展示服务端 detail）；
 * - 不提供 className/style 逃生口，层外布局由调用方容器决定。
 *
 * 依赖方向：components/layout → components/ui、desktop/Dialog、layout/Sheet、ActionBar、
 * overlay/use-modal-overlay（焦点/Esc/滚动锁/焦点归还）；
 * 不导入 app/screens/features 模块，也不反向依赖页面。
 *
 * 关键不变量：
 * - pending 期间确认/取消/关闭都不可用，避免重复提交；
 * - 失败只渲染内联错误并保持打开，主操作可重试；
 * - 危险色调只用于破坏性动作，确认按钮文案必须是动词。
 */
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";

import { ActionBar } from "./ActionBar";
import { Sheet } from "./Sheet";
import { DesktopDialog } from "../desktop/Dialog";

/** 确认层表面；auto 按视口宽度选择（移动端 Sheet / 桌面 Dialog）。 */
export type ConfirmSurface = "auto" | "sheet" | "dialog";

/** 确认操作色调；danger 只用于破坏性/不可逆操作。 */
export type ConfirmTone = "primary" | "danger";

export interface ConfirmDialogProps {
  /** 是否打开；由调用方控制。 */
  open: boolean;
  /** 标题：动词 + 对象（如「删除这个收纳盒？」）。 */
  title: string;
  /** 正文：后果 + 可逆性（如「里面的 12 件物品会移到待归位，不会丢失。」）。 */
  description?: ReactNode;
  /** 确认按钮文案：必须是动词（如「删除收纳盒」）。 */
  confirmLabel: string;
  /** 取消按钮文案；默认「取消」。 */
  cancelLabel?: string;
  /** 确认操作色调；默认 primary。 */
  tone?: ConfirmTone;
  /** 确认层表面；默认 auto。 */
  surface?: ConfirmSurface;
  /** 受控 pending（外部异步状态）；与内部 Promise pending 取或。 */
  pending?: boolean;
  /** 受控错误文案；异步 rejection 且未提供时使用组件兜底短句。 */
  error?: ReactNode;
  /** 确认回调；返回 Promise 时组件自动进入 pending 并捕获失败。 */
  onConfirm: () => void | Promise<void>;
  /** 取消/关闭回调；pending 期间不会触发。 */
  onCancel: () => void;
  /** testid 前缀；确认按钮 `${prefix}-confirm`、取消 `${prefix}-cancel`、错误 `${prefix}-error`。 */
  testId?: string;
  /** 桌面 Dialog 的 portal 宿主；默认管理台根，客户端传 ".app"。 */
  portalTarget?: string;
}

/** 桌面断点与壳层设备判定一致（700/1100 是设备边界，确认层用 1100）。 */
const DESKTOP_QUERY = "(min-width: 1100px)";

/** 订阅视口宽度；非浏览器环境按移动端处理（测试显式传 surface）。 */
function useDesktopViewport(): boolean {
  return useSyncExternalStore(
    (onChange) => {
      if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
        return () => undefined;
      }
      const media = window.matchMedia(DESKTOP_QUERY);
      media.addEventListener("change", onChange);
      return () => media.removeEventListener("change", onChange);
    },
    () =>
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia(DESKTOP_QUERY).matches,
    () => false,
  );
}

/** 异步失败兜底短句：不展示服务端 detail；调用方可传 describeError 映射结果覆盖。 */
const FALLBACK_ERROR = "这次操作没有完成，可以重试或稍后再来。";

/**
 * 渲染一次确认流程。
 *
 * @param props 见 {@link ConfirmDialogProps}。
 * @returns 移动端 `<Sheet>` 或桌面 `<DesktopDialog>`；关闭时渲染 null。
 */
export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel,
  cancelLabel = "取消",
  tone = "primary",
  surface = "auto",
  pending = false,
  error,
  onConfirm,
  onCancel,
  testId = "confirm-dialog",
  portalTarget = "[data-admin-console]",
}: ConfirmDialogProps) {
  const [internalPending, setInternalPending] = useState(false);
  const [failure, setFailure] = useState<ReactNode>(null);
  const mountedRef = useRef(true);
  const desktop = useDesktopViewport();

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // 关闭即清空失败文案，下一次打开不会残留上次错误。
  useEffect(() => {
    if (!open) {
      setFailure(null);
      setInternalPending(false);
    }
  }, [open]);

  const busy = pending || internalPending;
  const shownError = error ?? failure;

  const cancel = () => {
    if (busy) return;
    onCancel();
  };

  const confirm = () => {
    if (busy) return;
    setFailure(null);
    let result: void | Promise<void>;
    try {
      result = onConfirm();
    } catch {
      setFailure(FALLBACK_ERROR);
      return;
    }
    if (!(result instanceof Promise)) return;
    setInternalPending(true);
    result
      .catch(() => {
        if (mountedRef.current) setFailure(FALLBACK_ERROR);
      })
      .finally(() => {
        if (mountedRef.current) setInternalPending(false);
      });
  };

  if (!open) return null;

  const body = (
    <>
      {description && <div data-testid={`${testId}-description`}>{description}</div>}
      {shownError && (
        <p role="alert" data-testid={`${testId}-error`}>
          {shownError}
        </p>
      )}
    </>
  );

  const footer = (
    <ActionBar
      primary={{
        label: confirmLabel,
        onClick: confirm,
        busy,
        tone,
        testId: `${testId}-confirm`,
      }}
      secondary={{
        label: cancelLabel,
        onClick: cancel,
        disabled: busy,
        testId: `${testId}-cancel`,
        // 破坏性动作不得成为初始焦点：默认焦点在「取消」，避免误按 Enter 直接执行。
        autoFocus: true,
      }}
    />
  );

  const useDialog = surface === "dialog" || (surface === "auto" && desktop);

  if (useDialog) {
    return (
      <DesktopDialog
        open={open}
        title={title}
        onClose={cancel}
        size="sm"
        footer={footer}
        portalTarget={portalTarget}
        testId={testId}
        rootTestId={`${testId}-root`}
        closeTestId={`${testId}-cancel-icon`}
        initialFocus="[data-autofocus]"
      >
        {body}
      </DesktopDialog>
    );
  }

  return (
    <Sheet
      open={open}
      onClose={cancel}
      title={title}
      footer={footer}
      detent="medium"
      testId={testId}
      closeTestId={`${testId}-close`}
      initialFocus="[data-autofocus]"
    >
      {body}
    </Sheet>
  );
}
