/**
 * 提醒行尾部动作菜单（`…` → 查看 / 标为已读 / 忽略）。
 *
 * 职责：把同一行的 2–3 个动作收进一个 44pt 命中区的「更多」菜单，让行本身承担
 * 「打开详情」主任务；菜单只上报意图，不发起请求、不读数据源。
 *
 * 边界：不渲染行内容、不决定动作可用性（由页面按通知状态传入）；不处理路由。
 *
 * 依赖方向：components/screens → React + lib/icons；不导入 feature/screens 数据层。
 *
 * 关键不变量：
 * - 触发器始终 44×44 命中区，带 `aria-haspopup="menu"`/`aria-expanded`；
 * - 打开后焦点进入第一项，Esc 关闭并把焦点还给触发器；点击外部关闭；
 * - 菜单项按 `canView/canMarkRead/canDismiss` 过滤，不留禁用后无动作的项。
 */
import { useEffect, useId, useRef, useState } from "react";

import { Icon } from "../../lib/icons";
import { LinkButton } from "../ui/LinkButton";
import styles from "./NotifyRowActions.module.css";

export interface NotifyRowActionsProps {
  /** 是否存在可打开的目标（无深链时不渲染「查看」）。 */
  canView: boolean;
  /** 是否还可标为已读。 */
  canMarkRead: boolean;
  /** 是否还可忽略。 */
  canDismiss: boolean;
  /** 是否有写请求进行中（禁用动作，防止重复提交）。 */
  busy: boolean;
  /** 是否离线（只读，动作禁用并在菜单里说明）。 */
  offline?: boolean;
  onView: () => void;
  onMarkRead: () => void;
  onDismiss: () => void;
  /** 稳定选择器前缀；生成 `${prefix}-trigger` 与 `${prefix}-item-*`。 */
  testIdPrefix: string;
}

/**
 * 渲染通知行的动作菜单。
 *
 * @param props 见 {@link NotifyRowActionsProps}。
 * @returns 「更多」触发按钮与按需渲染的菜单。
 */
export function NotifyRowActions({
  canView,
  canMarkRead,
  canDismiss,
  busy,
  offline = false,
  onView,
  onMarkRead,
  onDismiss,
  testIdPrefix,
}: NotifyRowActionsProps) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuId = useId();

  const close = (restoreFocus = true) => {
    setOpen(false);
    if (restoreFocus) triggerRef.current?.focus({ preventScroll: true });
  };

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (rootRef.current?.contains(target)) return;
      close(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        close();
        return;
      }
      if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
      const items = menuRef.current?.querySelectorAll<HTMLButtonElement>("[role='menuitem']");
      if (!items || items.length === 0) return;
      event.preventDefault();
      const index = Array.from(items).findIndex((item) => item === document.activeElement);
      const delta = event.key === "ArrowDown" ? 1 : -1;
      items[(index + delta + items.length) % items.length]?.focus();
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown, true);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    menuRef.current?.querySelector<HTMLButtonElement>("[role='menuitem']")?.focus({
      preventScroll: true,
    });
  }, [open]);

  const run = (action: () => void) => {
    // 先关菜单再执行，避免请求失败时菜单仍停在动作上误导重复提交。
    close(false);
    action();
  };

  const hasAction = canView || canMarkRead || canDismiss;

  return (
    <div ref={rootRef} className={styles.root}>
      <button
        ref={triggerRef}
        type="button"
        className={`${styles.trigger} tap-target`}
        aria-label="更多提醒操作"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        data-testid={`${testIdPrefix}-trigger`}
        onClick={(event) => {
          // 行本身是「打开详情」的点击区，触发按钮不得同时触发行点击。
          event.stopPropagation();
          setOpen((value) => !value);
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter" || event.key === " ") event.stopPropagation();
        }}
      >
        <Icon name="list" size={17} strokeWidth={2} />
      </button>
      {open && (
        <div
          ref={menuRef}
          id={menuId}
          role="menu"
          className={styles.menu}
          aria-label="提醒操作"
          onClick={(event) => {
            // 菜单在行内，点击不能让行主点击（打开详情）同时触发。
            event.stopPropagation();
          }}
        >
          {hasAction ? (
            <>
              {canView && (
                <LinkButton
                  tone="accent"
                  testId={`${testIdPrefix}-item-view`}
                  onClick={() => run(onView)}
                >
                  查看详情
                </LinkButton>
              )}
              {canMarkRead && (
                <LinkButton
                  tone="neutral"
                  testId={`${testIdPrefix}-item-read`}
                  disabled={busy || offline}
                  onClick={() => run(onMarkRead)}
                >
                  标为已读
                </LinkButton>
              )}
              {canDismiss && (
                <LinkButton
                  tone="danger"
                  testId={`${testIdPrefix}-item-dismiss`}
                  disabled={busy || offline}
                  onClick={() => run(onDismiss)}
                >
                  忽略这条提醒
                </LinkButton>
              )}
              {offline && (
                <p className={styles.hint} data-testid={`${testIdPrefix}-offline`}>
                  当前离线，恢复网络后才能修改。
                </p>
              )}
            </>
          ) : (
            <p className={styles.hint}>这条提醒已经处理完了。</p>
          )}
        </div>
      )}
    </div>
  );
}
