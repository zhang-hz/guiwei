/**
 * 物品行右键菜单：跟随指针、视口内收边、键盘可操作。
 *
 * 约束：
 * - menu 是轻量浮层（不是对话框）：点击外部/滚动/缩放/Esc 关闭并归还焦点；
 * - portal 到管理台根 `.adm-console`，用绝对定位而不是 fixed，避免破坏“文档不滚动”契约；
 * - 菜单项由视图按当前能力组装（编辑/移动/待归位/回收站），危险项分隔并标红；
 * - 键盘：打开后焦点进入首项，↑/↓ 循环，Enter 执行，Esc 关闭。
 */
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { Icon, type IconName } from "../../../lib/icons";
import styles from "../../../components/screens/AdminItems.module.css";

/** 菜单动作。 */
export interface ItemMenuAction {
  id: string;
  label: string;
  icon: IconName;
  onSelect: () => void;
  /** 危险动作：分隔线之后渲染并标红。 */
  danger?: boolean;
  /** 禁用说明；存在时禁用并显示原因。 */
  disabledReason?: string;
}

export interface ItemRowMenuProps {
  open: boolean;
  /** 视口坐标（右键位置）。 */
  position: { x: number; y: number };
  title: string;
  subtitle?: string;
  actions: readonly ItemMenuAction[];
  onClose: () => void;
  testId?: string;
}

const MENU_WIDTH = 232;
/** 菜单估算高度：用于视口收边时避免先渲染到屏幕外再跳回。 */
const MENU_ESTIMATED_HEIGHT = 286;

/** 计算菜单在管理台根内的绝对位置（右/下边收边）。 */
function menuPosition(
  host: HTMLElement,
  position: { x: number; y: number },
): { left: number; top: number } {
  const rect = host.getBoundingClientRect();
  const left = Math.min(
    Math.max(8, position.x - rect.left),
    Math.max(8, rect.width - MENU_WIDTH - 8),
  );
  const top = Math.min(
    Math.max(8, position.y - rect.top),
    Math.max(8, rect.height - MENU_ESTIMATED_HEIGHT - 8),
  );
  return { left, top };
}

/** 物品行菜单。 */
export function ItemRowMenu({
  open,
  position,
  title,
  subtitle,
  actions,
  onClose,
  testId = "admin-row-menu",
}: ItemRowMenuProps) {
  const [host, setHost] = useState<HTMLElement | null>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const [coords, setCoords] = useState({ left: 8, top: 8 });

  useEffect(() => {
    if (!open) return;
    setHost(document.querySelector<HTMLElement>("[data-admin-console]") ?? document.body);
  }, [open]);

  useLayoutEffect(() => {
    if (!open || !host) return;
    setCoords(menuPosition(host, position));
  }, [open, host, position]);

  // 打开后焦点进入第一项，便于 Shift+F10 键盘路径直接操作。
  useEffect(() => {
    if (!open) return;
    const frame = window.requestAnimationFrame(() => {
      panelRef.current?.querySelector<HTMLElement>("[role='menuitem']:not(:disabled)")?.focus();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [open]);

  // 滚动/缩放时指针与菜单脱钩，直接关闭而不是跟随重排。
  useEffect(() => {
    if (!open) return;
    const close = () => onClose();
    window.addEventListener("resize", close);
    window.addEventListener("scroll", close, true);
    return () => {
      window.removeEventListener("resize", close);
      window.removeEventListener("scroll", close, true);
    };
  }, [open, onClose]);

  if (!open) return null;

  const content = (
    <>
      <button
        type="button"
        className={styles.menuScrim}
        tabIndex={-1}
        aria-label="关闭行菜单"
        onClick={onClose}
      />
      <div
        ref={panelRef}
        className={styles.menu}
        role="menu"
        aria-label={`${title} 操作`}
        data-testid={testId}
        style={{ left: coords.left, top: coords.top }}
        onKeyDown={(event) => {
          const items = Array.from(
            panelRef.current?.querySelectorAll<HTMLElement>("[role='menuitem']:not(:disabled)") ?? [],
          );
          if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            onClose();
            return;
          }
          if (items.length === 0) return;
          const index = items.findIndex((item) => item === document.activeElement);
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            const delta = event.key === "ArrowDown" ? 1 : -1;
            const next = items[(index + delta + items.length) % items.length];
            next?.focus();
            return;
          }
          if (event.key === "Enter" && index >= 0) {
            event.preventDefault();
            items[index].click();
          }
        }}
      >
        <header className={styles.menuHead}>
          <strong className={styles.menuTitle}>{title}</strong>
          {subtitle && <span className={styles.menuSubtitle}>{subtitle}</span>}
        </header>
        <div className={styles.menuList}>
          {actions.map((action, index) => {
            const dangerStart = action.danger && !actions[index - 1]?.danger;
            return (
              <div key={action.id} className={dangerStart ? styles.menuDivider : undefined}>
                <button
                  type="button"
                  role="menuitem"
                  className={styles.menuItem}
                  data-danger={action.danger ? "1" : undefined}
                  disabled={Boolean(action.disabledReason)}
                  title={action.disabledReason}
                  data-testid={`${testId}-${action.id}`}
                  onClick={() => {
                    if (action.disabledReason) return;
                    onClose();
                    action.onSelect();
                  }}
                >
                  <Icon name={action.icon} size={14} strokeWidth={1.9} />
                  <span>{action.label}</span>
                  {action.disabledReason && (
                    <span className={styles.menuReason}>{action.disabledReason}</span>
                  )}
                </button>
              </div>
            );
          })}
        </div>
      </div>
    </>
  );

  return host ? createPortal(content, host) : content;
}
