/**
 * 桌面快捷键帮助浮层（共享桌面组件）。
 *
 * 职责：把壳层提供的快捷键分组渲染成两列帮助面板；内容不在这里硬编码，
 * 避免帮助文案与键盘实现各写一份而漂移。Esc 关闭由壳层键盘分发负责。
 *
 * 焦点：打开时焦点移入面板（优先关闭按钮），Tab/Shift+Tab 在面板内循环，
 * 关闭/卸载时归还给打开它的控件；复用 `components/overlay-focus`。
 */
import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";

import { Icon } from "../../lib/icons";
import { focusableWithin, nextFocusTarget } from "../overlay-focus";
import { KeyCap, KeyCaps } from "./KeyCap";
import { useDesktopOverlay } from "./overlay-stack";

import styles from "./ShortcutHelp.module.css";

/** 单条快捷键：`keys` 按顺序渲染为键帽。 */
export interface DesktopShortcutEntry {
  keys: readonly string[];
  label: string;
}

/** 快捷键分组（全局 / 视图导航 / 列表选择 / 快捷操作）。 */
export interface DesktopShortcutGroup {
  title: string;
  entries: readonly DesktopShortcutEntry[];
}

export interface ShortcutHelpProps {
  open: boolean;
  groups: readonly DesktopShortcutGroup[];
  onClose: () => void;
  title?: string;
  description?: string;
  /** 浮层挂载点；默认管理台根。 */
  portalTarget?: string;
}

function findPortalHost(selector: string): HTMLElement {
  return document.querySelector<HTMLElement>(selector) ?? document.body;
}

export function ShortcutHelp({
  open,
  groups,
  onClose,
  title = "键盘快捷键",
  description = "输入框聚焦时字母快捷键不会拦截；⌘K 与 Esc 始终可用。",
  portalTarget = "[data-admin-console]",
}: ShortcutHelpProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  const restoreFocusRef = useRef<HTMLElement | null>(null);

  // 浮层栈：帮助打开时壳层停用行导航/字母快捷键。
  useDesktopOverlay(open);

  // 焦点进入/陷阱/归还：与对话框一致的键盘可达性。
  useEffect(() => {
    if (!open) return;
    const active = document.activeElement;
    restoreFocusRef.current = active instanceof HTMLElement ? active : null;
    const frame = window.requestAnimationFrame(() => {
      const panel = panelRef.current;
      if (!panel) return;
      const target =
        panel.querySelector<HTMLElement>("[data-autofocus]") ??
        focusableWithin(panel)[0] ??
        panel;
      target.focus();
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
  }, [open]);

  if (!open) return null;

  return createPortal(
    <div
      className="desk-overlay"
      data-testid="admin-help"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        ref={panelRef}
        className={`${styles.root} glass glass--thick`}
        role="dialog"
        aria-modal="true"
        aria-label="键盘快捷键"
        tabIndex={-1}
        data-testid="admin-shortcuts"
      >
        <header className={styles.head}>
          <div>
            <h2 className={styles.title}>{title}</h2>
            <p className={styles.caption}>{description}</p>
          </div>
          <button
            type="button"
            className="icon-circle icon-circle--plain icon-circle--dialog"
            aria-label="关闭快捷键帮助"
            data-autofocus
            data-testid="admin-shortcuts-close"
            onClick={onClose}
          >
            <Icon name="close" size={16} strokeWidth={2.2} />
          </button>
        </header>

        <div className={styles.grid}>
          {groups.map((group) => (
            <section className={styles.section} key={group.title}>
              <h3 className={styles.sectionTitle}>{group.title}</h3>
              <dl>
                {group.entries.map((entry) => (
                  <div className={styles.row} key={`${group.title}-${entry.label}`}>
                    <dt>
                      <KeyCaps keys={entry.keys} />
                    </dt>
                    <dd>{entry.label}</dd>
                  </div>
                ))}
              </dl>
            </section>
          ))}
        </div>

        <footer className={styles.foot}>
          <span>右键任意行可打开行菜单；多选后批量条提供「移动到…」。</span>
          <span className={styles.esc}>
            <KeyCap>Esc</KeyCap> 关闭
          </span>
        </footer>
      </div>
    </div>,
    findPortalHost(portalTarget),
  );
}
