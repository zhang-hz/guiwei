/**
 * 桌面 Inspector 骨架（共享桌面组件）。
 *
 * 职责：右侧检视面板的固定结构——头部（标题/副标题/等宽 id/关闭）、可滚动分区体、固定底部动作。
 * 具体分区内容由视图提供（物品/柜子/收纳盒/商品/模型/成员/任务共用同一骨架）。
 *
 * 布局归属：面板通过 portal 挂到管理台壳层的 `[data-admin-inspector-slot]` 列，
 * 由壳层网格决定常驻列（≥1280）或覆盖抽屉（<1280）；本组件不参与视图滚动流。
 * 没有管理台宿主时回退到普通文档流，便于其它 PC 页面单独使用。
 *
 * 抽屉模式（<1280）才接管焦点与浮层栈：常驻列模式焦点留在 active 行（设计 06 §5.3），
 * 不能用 J/K 之外的快捷键改动底层表格；抽屉关闭后焦点归还触发元素。
 */
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";

import { Icon } from "../../lib/icons";
import { focusableWithin, nextFocusTarget } from "../overlay-focus";
import { DesktopDialog } from "./Dialog";
import { useDesktopOverlay } from "./overlay-stack";
import styles from "./Inspector.module.css";
import "../../styles/desktop.css";

/** 壳层提供的 Inspector 挂载列选择器（管理台 AdminConsole 渲染）。 */
const INSPECTOR_SLOT_SELECTOR = "[data-admin-inspector-slot]";
/** 与 desktop.css / shell.css 的抽屉断点保持一致。 */
const DRAWER_MEDIA_QUERY = "(max-width: 1279px)";

function matchesDrawerMode(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  return window.matchMedia(DRAWER_MEDIA_QUERY).matches;
}

function subscribeDrawerMode(listener: () => void): () => void {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return () => {};
  const media = window.matchMedia(DRAWER_MEDIA_QUERY);
  media.addEventListener("change", listener);
  return () => media.removeEventListener("change", listener);
}

/** 当前是否处于覆盖式抽屉布局（<1280）；SSR/无 matchMedia 环境按常驻列处理。 */
function useDrawerMode(): boolean {
  return useSyncExternalStore(subscribeDrawerMode, matchesDrawerMode, () => false);
}

export interface DesktopInspectorProps {
  open: boolean;
  title: string;
  /** 副标题：资源名、位置摘要等。 */
  subtitle?: string;
  /** 等宽小字：资源 id、版本号等。 */
  meta?: string;
  onClose: () => void;
  /** 固定底部动作区。 */
  actions?: ReactNode;
  /** 根 data-testid；管理台 E2E 约定为 `admin-inspector`。 */
  testId?: string;
  /** 关闭按钮 data-testid；管理台约定 `admin-inspector-close`。 */
  closeTestId?: string;
  /**
   * 展示形态：
   * - `panel`（默认）：portal 到管理台右侧列，<1280 自动变覆盖抽屉；
   * - `dialog`：居中宽对话框（双列内容由调用方提供），<1280 仍回退到抽屉，
   *   避免窄窗口把双列压缩成不可读的窄条。
   */
  variant?: "panel" | "dialog";
  children: ReactNode;
}

/** 面板分区：统一标题/右侧说明与 `admin-inspector-<id>` 锚点。 */
export function DesktopInspectorSection({
  id,
  title,
  aside,
  children,
}: {
  /** 分区语义 id；渲染为 `data-testid="admin-inspector-<id>"`。 */
  id: string;
  title: string;
  aside?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className={styles.section} data-testid={`admin-inspector-${id}`}>
      <header className={styles.sectionHead}>
        <h3 className={styles.sectionTitle}>{title}</h3>
        {aside ? <span className={styles.sectionAside}>{aside}</span> : null}
      </header>
      {children}
    </section>
  );
}

export function DesktopInspector({
  open,
  title,
  subtitle,
  meta,
  onClose,
  actions,
  testId = "admin-inspector",
  closeTestId = "admin-inspector-close",
  variant = "panel",
  children,
}: DesktopInspectorProps) {
  const [host, setHost] = useState<HTMLElement | null>(null);
  const drawer = useDrawerMode();
  const panelRef = useRef<HTMLElement>(null);
  const restoreFocusRef = useRef<HTMLElement | null>(null);

  // 用 layout effect 找挂载点：首帧提交前完成 portal 目标解析，打开面板不闪烁。
  useLayoutEffect(() => {
    setHost(document.querySelector<HTMLElement>(INSPECTOR_SLOT_SELECTOR));
  }, []);

  // 覆盖式抽屉是模态浮层：入栈停用底层行导航（常驻列不拦截，J/K 仍可切行）。
  // dialog 形态由 DesktopDialog 负责浮层栈与焦点，不重复入栈。
  const drawerOpen = open && drawer && variant === "panel";
  useDesktopOverlay(drawerOpen);

  // 抽屉打开：焦点移入面板并在内部循环；关闭后归还给触发元素（行/工具栏按钮）。
  useEffect(() => {
    if (!drawerOpen) return;
    const active = document.activeElement;
    restoreFocusRef.current = active instanceof HTMLElement ? active : null;
    const frame = window.requestAnimationFrame(() => {
      const panel = panelRef.current;
      if (!panel) return;
      (panel.querySelector<HTMLElement>("[data-autofocus]") ?? focusableWithin(panel)[0] ?? panel).focus();
    });

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Tab") return;
      const panel = panelRef.current;
      if (!panel) return;
      const target = nextFocusTarget(panel, document.activeElement, event.shiftKey);
      if (target) {
        event.preventDefault();
        target.focus();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener("keydown", onKeyDown, true);
      const previous = restoreFocusRef.current;
      restoreFocusRef.current = null;
      if (previous?.isConnected) previous.focus();
    };
  }, [drawerOpen]);

  // 抽屉模式下 Esc 关闭：视图通过 admin-runtime 的 `escape` 命令接管；
  // 这里不重复处理 Esc，避免与对话框/命令面板的逐层关闭顺序冲突。

  if (!open) return null;

  // 居中对话框：宽 ≥880（xl=1120），双列内容由调用方提供；<1280 继续走上文抽屉路径。
  if (variant === "dialog" && !drawer) {
    const dialogSubtitle = [subtitle, meta].filter(Boolean).join(" · ");
    return (
      <DesktopDialog
        open
        title={title}
        subtitle={dialogSubtitle || undefined}
        size="xl"
        bodyLayout="split"
        onClose={onClose}
        footer={actions}
        rootTestId={testId}
        closeTestId={closeTestId}
        testId={`${testId}-dialog`}
      >
        {children}
      </DesktopDialog>
    );
  }

  const content = (
    <>
      <button
        type="button"
        className={styles.scrim}
        aria-label="关闭详情"
        tabIndex={-1}
        onClick={onClose}
      />
      <aside
        ref={panelRef}
        className={styles.root}
        role="complementary"
        aria-label={title}
        tabIndex={-1}
        data-testid={testId}
      >
        <header className={styles.head}>
          <div>
            <div className={styles.heading}>
              <h2 className={styles.title}>{title}</h2>
              {meta ? <span className={styles.meta}>{meta}</span> : null}
            </div>
            {subtitle ? <p className={styles.subtitle}>{subtitle}</p> : null}
          </div>
          <button
            type="button"
            className="icon-circle icon-circle--plain icon-circle--compact"
            aria-label="关闭详情"
            data-autofocus
            data-testid={closeTestId}
            onClick={onClose}
          >
            <Icon name="close" size={15} strokeWidth={2.2} />
          </button>
        </header>

        <div
          className={styles.body}
          data-inspector-drawer={variant === "dialog" ? "1" : undefined}
        >
          {children}
        </div>

        {actions ? <footer className={styles.actions}>{actions}</footer> : null}
      </aside>
    </>
  );

  // 管理台壳层：portal 到右侧固定列；其它页面：退回普通文档流，避免静默丢内容。
  return host ? createPortal(content, host) : content;
}
