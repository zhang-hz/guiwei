/**
 * Sheet：底部面板的唯一公共入口。
 *
 * 行为（焦点陷阱、Esc、遮罩、portal、滚动锁、焦点归还、壳层 chrome 联动）由
 * `components/overlay/use-modal-overlay` 统一实现；进出场只动画 transform/opacity，
 * 时长取 `lib/motion` 的共享 token。reduced-motion 由 `MotionConfig` 统一降级
 * （prefers-reduced-motion / 用户选择减少动态 / ?still=1），组件不写第二套分支。
 *
 * - `detent` 是高度档位：medium（默认）/ large；
 * - `footer` 是内容末端操作区，通常放 ActionBar variant="inline"；
 * - 操作区与玻璃材质连续：`sheet__foot` 默认就是透明底 + 1px 分隔线，
 *   玻璃 Sheet 内不再出现实色暖白条；`footerVariant="flush"` 保留为语义档位
 *   （只收紧顶部留白），存量调用点无需改动，调用方也不传页面前缀类名覆盖底色。
 */
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "motion/react";

import { Icon } from "../../lib/icons";
import { EASE_OUT_POINTS, MOTION_SECONDS } from "../../lib/motion";
import { useModalOverlay } from "../overlay/use-modal-overlay";

export type SheetDetent = "medium" | "large";
export type SheetFooterVariant = "default" | "flush";

export interface SheetProps {
  open: boolean;
  onClose: () => void;
  title?: string;
  subtitle?: string;
  /** 面板高度档位；位置选择器需要 large 承载四级层级与搜索。 */
  detent?: SheetDetent;
  /** 内容末端操作区；传 ActionBar 时不再需要页面级类名。 */
  footer?: ReactNode;
  /** 操作区材质档位；default 与 flush 视觉一致（透明 + 分隔线），flush 只收紧留白。 */
  footerVariant?: SheetFooterVariant;
  /** 面板根节点的稳定选择器；默认 `sheet-dialog`。 */
  testId?: string;
  /**
   * 页头右侧附加动作（例如通知面板的「设置」齿轮）；与关闭钮并排、同 44pt 命中区。
   * 只放一个低层级动作：主操作必须在内容或 footer 里，不能进页头。
   */
  headerAction?: ReactNode;
  /** 关闭按钮的稳定选择器；默认 `sheet-close`。 */
  closeTestId?: string;
  /**
   * 打开时初始聚焦选择器；确认层传 `[data-autofocus]` 把默认焦点放在「取消」。
   * 缺省聚焦面板内第一个可聚焦元素。
   */
  initialFocus?: string;
  children: ReactNode;
}

export function Sheet({
  open,
  onClose,
  title,
  subtitle,
  detent = "medium",
  footer,
  footerVariant = "default",
  testId = "sheet-dialog",
  closeTestId = "sheet-close",
  headerAction,
  initialFocus,
  children,
}: SheetProps) {
  const [portalTarget, setPortalTarget] = useState<HTMLElement | null>(null);
  const dialogRef = useRef<HTMLElement | null>(null);
  const titleId = useId();
  const subtitleId = useId();

  // 焦点/Esc/滚动锁/焦点归还/壳层 chrome 由共享行为底座统一登记。
  // portal 目标在挂载后一帧才解析出来：只有浮层真正渲染到 DOM 后才启动行为，
  // 否则打开瞬间容器 ref 为空，焦点/Esc 监听会错过首帧。
  useModalOverlay({
    open: open && portalTarget !== null,
    onClose,
    containerRef: dialogRef,
    chrome: true,
    lockScroll: true,
    initialFocus,
    title,
  });

  useEffect(() => {
    setPortalTarget(document.querySelector<HTMLElement>(".app"));
  }, []);

  if (!portalTarget) return null;

  const footerClass =
    footerVariant === "flush" ? "sheet__foot sheet__foot--flush" : "sheet__foot";

  return createPortal(
    <AnimatePresence>
      {open && (
        <>
          <motion.div
            className="sheet-scrim"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: MOTION_SECONDS.fade }}
            onClick={onClose}
          />
          <motion.section
            ref={dialogRef}
            className={`sheet sheet--${detent} glass glass--thick glass--sheet`}
            initial={{ y: "104%" }}
            animate={{ y: 0 }}
            exit={{ y: "104%", transition: { duration: MOTION_SECONDS.fade, ease: EASE_OUT_POINTS } }}
            transition={{ duration: MOTION_SECONDS.sheet, ease: EASE_OUT_POINTS }}
            role="dialog"
            aria-modal="true"
            aria-label={title ? undefined : "详情"}
            aria-labelledby={title ? titleId : undefined}
            aria-describedby={subtitle ? subtitleId : undefined}
            tabIndex={-1}
            data-testid={testId}
          >
            <div className="sheet__grabber" />
            {(title || subtitle) && (
              <header className="sheet__header">
                <div>
                  {title && (
                    // tabIndex=-1：允许调用方用 initialFocus 聚焦标题区（打开 Sheet 时先读标题，
                    // 而不是把焦点落在关闭按钮），不进入 Tab 顺序。
                    <div className="sheet__title" id={titleId} tabIndex={-1}>
                      {title}
                    </div>
                  )}
                  {subtitle && (
                    <div className="sheet__subtitle" id={subtitleId}>
                      {subtitle}
                    </div>
                  )}
                </div>
                <div className="sheet__header-actions">
                  {headerAction}
                  <button className="sheet__close" onClick={onClose} aria-label="关闭" data-testid={closeTestId}>
                    <Icon name="close" size={17} strokeWidth={2.2} />
                  </button>
                </div>
              </header>
            )}
            <div className="sheet__body">{children}</div>
            {footer && <div className={footerClass}>{footer}</div>}
          </motion.section>
        </>
      )}
    </AnimatePresence>,
    portalTarget,
  );
}
