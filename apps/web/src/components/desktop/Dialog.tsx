/**
 * 桌面模态对话框（共享桌面组件）。
 *
 * 职责：遮罩、焦点陷阱、Esc 关闭、滚动锁与焦点归还；管理台/其它 PC 页面只提供内容与页脚动作。
 * 共享行为由 `components/overlay/use-modal-overlay` 实现，本组件只负责桌面视觉与结构；
 * 客户端 `ConfirmDialog` 在桌面视口复用本组件（移动视口用 `Sheet`），两端同一套行为契约。
 *
 * 约束：
 * - portal 到定位宿主（默认 `[data-admin-console]`，回退 `body`），遮罩用绝对定位覆盖宿主，
 *   不使用 position: fixed，避免与“文档不滚动、唯一滚动根”的布局门禁冲突；
 * - 多层对话框叠加时只由最上层响应 Esc/Tab（共享浮层栈），下层对话框不抢按键；
 * - Esc 在捕获阶段消费并 stopImmediatePropagation，壳层全局快捷键不会同时触发；
 * - 关闭后焦点归还给打开它的控件。
 */
import { useId, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";

import { Icon } from "../../lib/icons";
import { useModalOverlay } from "../overlay/use-modal-overlay";
import styles from "./Dialog.module.css";
import "../../styles/desktop.css";

/** 宽度档：440 / 720 / 980 / 1120，按内容复杂度选择，不做自由宽度。 */
export type DesktopDialogSize = "sm" | "md" | "lg" | "xl";

export interface DesktopDialogProps {
  open: boolean;
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: ReactNode;
  /** 固定页脚动作；按钮 testid 由调用方提供（管理台约定 `admin-dialog-submit` / `-cancel`）。 */
  footer?: ReactNode;
  size?: DesktopDialogSize;
  /**
   * 具体对话框的 data-testid（例如 `admin-cabinet-dialog`）。
   *
   * 契约：对话框根节点始终是 E2E 通用的 `admin-dialog`；传入的 testId 渲染在
   * 内容区，供具体流程定位，不覆盖通用锚点（architecture §8）。
   */
  testId?: string;
  /** portal 宿主选择器；默认管理台根，找不到时回退 body。 */
  portalTarget?: string;
  /**
   * 根节点 data-testid；默认 `admin-dialog`。
   *
   * 仅用于需要沿用既有 E2E 锚点的具体流程（如物品 Inspector 仍以 `admin-inspector` 定位）；
   * 内容区仍由 `testId` 标出，通用 `admin-dialog` 契约不因此消失，调用方应保留通用锚点或显式覆盖。
   */
  rootTestId?: string;
  /** 关闭按钮 data-testid；默认 `admin-dialog-close`。 */
  closeTestId?: string;
  /** 内容区布局：默认单列滚动；split 为双列并排（详情 + 编辑）。 */
  bodyLayout?: "default" | "split";
  /**
   * 打开时初始焦点选择器（`[data-autofocus]` 等）；缺省聚焦面板内第一个可聚焦元素。
   * 确认层用 `[data-autofocus]` 把默认焦点放在「取消」。
   */
  initialFocus?: string;
}

/** 宽度档 → 组件私有类；宽度由 Module 持有，调用方只选档位。 */
const SIZE_CLASS: Record<DesktopDialogSize, string> = {
  sm: styles.sizeSm,
  md: styles.sizeMd,
  lg: styles.sizeLg,
  xl: styles.sizeXl,
};

function findPortalHost(selector: string): HTMLElement {
  return document.querySelector<HTMLElement>(selector) ?? document.body;
}

export function DesktopDialog({
  open,
  title,
  subtitle,
  onClose,
  children,
  footer,
  size = "md",
  testId,
  portalTarget = "[data-admin-console]",
  rootTestId = "admin-dialog",
  closeTestId = "admin-dialog-close",
  bodyLayout = "default",
  initialFocus,
}: DesktopDialogProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const subtitleId = useId();
  // 具体对话框 testid 挂在内容区；根节点保留通用锚点，E2E 可同时按两种粒度定位。
  const specificTestId = testId && testId !== "admin-dialog" ? testId : null;

  // 焦点/陷阱/Esc/滚动锁/焦点归还 + 桌面浮层栈（停用行导航/字母快捷键）。
  useModalOverlay({
    open,
    onClose,
    containerRef: panelRef,
    chrome: false,
    lockScroll: true,
    desktopOverlay: true,
    captureEscape: true,
    initialFocus,
    title,
  });

  if (!open) return null;

  return createPortal(
    <div
      className="desk-overlay"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        ref={panelRef}
        className={`${styles.root} ${SIZE_CLASS[size]} glass glass--thick`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={subtitle ? subtitleId : undefined}
        tabIndex={-1}
        data-testid={rootTestId}
        data-dialog-id={specificTestId ?? undefined}
      >
        <header className={styles.head}>
          <div className={styles.heading}>
            <h2 className={styles.title} id={titleId}>
              {title}
            </h2>
            {subtitle && (
              <p className={styles.subtitle} id={subtitleId}>
                {subtitle}
              </p>
            )}
          </div>
          <button
            type="button"
            className="icon-circle icon-circle--plain icon-circle--dialog"
            aria-label="关闭对话框"
            data-testid={closeTestId}
            onClick={onClose}
          >
            <Icon name="close" size={16} strokeWidth={2.2} />
          </button>
        </header>

        <div
          className={`${styles.body}${bodyLayout === "split" ? ` ${styles.bodySplit}` : ""}`}
          data-testid={specificTestId ?? undefined}
        >
          {children}
        </div>

        {footer ? <footer className={styles.foot}>{footer}</footer> : null}
      </div>
    </div>,
    findPortalHost(portalTarget),
  );
}
