/**
 * 「账号与提醒」菜单（布局原语；壳层入口的呈现层）。
 *
 * 职责：把个人任务（提醒中心、账号与安全、家庭设置、安装到主屏）收敛为一个一级菜单，
 * 不新增第五个主导航 Tab，也不改变 `PRIMARY_NAV` 结构；未读提醒以 badge 呈现。
 * 菜单项目标由壳层注入（见 `app/shell/AccountMenu`），本组件不读取导航声明与路由。
 *
 * 边界：
 * - 只负责菜单交互（打开/关闭、焦点、键盘、外点关闭）；不查询数据，未读数由壳层页面注入；
 * - 不做路由字符串硬编码：目标来自 `platform/navigation` 的壳层入口声明；
 * - 不承载管理台入口（管理台是角色相关的桌面工作台，在侧栏/设置中单独呈现）。
 *
 * 依赖方向：components/layout → React + 共享图标 + 组件私有 Module；
 * 不导入 platform/app/features。壳层适配器负责把导航目标与平台跳转注入进来。
 *
 * 关键不变量：
 * - 触发器 44×44 命中区，带 `aria-haspopup="menu"` 与 `aria-expanded`；
 * - 打开时焦点进入菜单，Esc 关闭并把焦点还给触发器；
 * - 未读数只表达「有未读」与数量，读屏同时获得「未读 N 条」语义。
 */
import { useEffect, useId, useRef, useState } from "react";

import { Icon, type IconName } from "../../lib/icons";
import styles from "./AccountMenu.module.css";

/** 菜单项定义（目标由壳层注入，组件不持有路由）。 */
export interface AccountMenuItem {
  id: string;
  label: string;
  icon: IconName;
  /** 目标路径或地址；由调用方注入 `onNavigate` 处理。 */
  to: string;
  /** 未读数量；>0 时在该项右侧显示 badge。 */
  badge?: number;
}

export interface AccountMenuProps {
  /** 头像首字符（展示名首字）。 */
  initial: string;
  /** 菜单项（顺序即展示顺序）。 */
  items: readonly AccountMenuItem[];
  /** 菜单项点击后的导航回调；由壳层注入平台感知导航。 */
  onNavigate: (to: string) => void;
  /** 未读提醒数；>0 时显示 badge，并在读屏名称中说明。 */
  unread?: number;
  /** 触发器附加类名；缺省使用页头头像样式。 */
  triggerClassName?: string;
  /** 触发器无障碍名称；默认「账号与提醒」。 */
  label?: string;
  testId?: string;
}

/**
 * 渲染账号与提醒菜单。
 *
 * @param props 见 {@link AccountMenuProps}。
 * @returns 触发器 + 下拉菜单（关闭时不渲染菜单，避免不可见节点进入 Tab 顺序）。
 */
export function AccountMenu({
  initial,
  items,
  onNavigate,
  unread = 0,
  triggerClassName = "page-head__avatar",
  label = "账号与提醒",
  testId = "shell-account-menu",
}: AccountMenuProps) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuId = useId();

  const close = (restoreFocus = true) => {
    setOpen(false);
    if (restoreFocus) triggerRef.current?.focus({ preventScroll: true });
  };

  // 打开时的外部交互：点击菜单与触发器之外关闭；Esc 关闭并归还焦点。
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (menuRef.current?.contains(target) || triggerRef.current?.contains(target)) return;
      close(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        close();
        return;
      }
      if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
      const buttons = menuRef.current?.querySelectorAll<HTMLButtonElement>("[role='menuitem']");
      if (!buttons || buttons.length === 0) return;
      event.preventDefault();
      const active = document.activeElement;
      const index = Array.from(buttons).findIndex((button) => button === active);
      const delta = event.key === "ArrowDown" ? 1 : -1;
      const next = buttons[(index + delta + buttons.length) % buttons.length];
      next?.focus();
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown, true);
    };
  }, [open]);

  // 打开后焦点进入第一项，键盘用户不需要再 Tab 一次。
  useEffect(() => {
    if (!open) return;
    const first = menuRef.current?.querySelector<HTMLButtonElement>("[role='menuitem']");
    first?.focus({ preventScroll: true });
  }, [open]);

  return (
    <div className={styles.root} data-open={open ? "1" : "0"}>
      <button
        ref={triggerRef}
        type="button"
        className={`${triggerClassName} ${styles.trigger} tap-target`}
        aria-label={unread > 0 ? `${label}，${unread} 条未读提醒` : label}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        data-testid={`${testId}-trigger`}
        onClick={() => setOpen((value) => !value)}
      >
        <span className="avatar page-head__avatar-image" aria-hidden="true">
          {initial}
        </span>
        {unread > 0 && (
          <span className={styles.badge} aria-hidden="true">
            {unread > 99 ? "99+" : unread}
          </span>
        )}
      </button>
      {open && (
        <div ref={menuRef} id={menuId} role="menu" className={styles.menu} aria-label={label}>
          {items.map((item) => (
            <button
              key={item.id}
              type="button"
              role="menuitem"
              className={styles.item}
              data-testid={`${testId}-item-${item.id}`}
              onClick={() => {
                close(false);
                onNavigate(item.to);
              }}
            >
              <Icon name={item.icon} size={18} strokeWidth={1.9} />
              <span className={styles.itemLabel}>{item.label}</span>
              {item.badge !== undefined && (
                <span className={styles.itemBadge} aria-label={`${item.badge} 条未读`}>
                  {item.badge > 99 ? "99+" : item.badge}
                </span>
              )}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
