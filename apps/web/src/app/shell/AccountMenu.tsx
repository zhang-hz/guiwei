/**
 * 壳层「账号与提醒」入口适配器。
 *
 * 职责：把壳层入口声明（`SHELL_ENTRIES`）与平台感知导航注入共享布局组件
 * `components/layout/AccountMenu`，让手机页头 / 平板顶栏复用同一菜单。
 *
 * 边界：不写菜单 DOM 与视觉（在布局组件内）；不新增主导航结构。
 *
 * 依赖方向：app/shell → platform/navigation + platform/usePlatformNavigate
 * + components/layout/AccountMenu；不反向被组件层依赖。
 *
 * 关键不变量：菜单目的地只来自导航声明（家庭设置是唯一页面级额外项），
 * 不在此文件硬编码 /notifications、/account 等路径。
 */
import { useCallback, useMemo } from "react";

// 组件只服务壳层个人入口（单一消费方），不从布局出口暴露，避免把单页组件混进公共 API；
// 需要复用时再补第二个真实消费点并走布局出口。
import {
  AccountMenu as AccountMenuView,
  type AccountMenuItem,
} from "../../components/layout/AccountMenu";
import { SHELL_ENTRIES } from "../../platform/navigation";
import { usePlatformNavigate } from "../../platform/usePlatformNavigate";

/** 菜单项（个人任务，不含家庭导航与桌面工作台）。 */
const ACCOUNT_MENU_TARGETS: readonly AccountMenuItem[] = [
  SHELL_ENTRIES.notifications,
  SHELL_ENTRIES.account,
  { id: "family-settings", label: "家庭设置", icon: "sliders", to: "/family/settings" },
  SHELL_ENTRIES.install,
];

export interface AccountMenuProps {
  /** 头像首字符（展示名首字）。 */
  initial: string;
  /** 未读提醒数；>0 时显示 badge 并在读屏名称中说明。 */
  unread?: number;
  /** 触发器无障碍名称。 */
  label?: string;
  testId?: string;
}

/**
 * 渲染壳层「账号与提醒」菜单。
 *
 * @param props 见 {@link AccountMenuProps}。
 * @returns 共享布局组件，菜单项由导航声明注入。
 */
export function AccountMenu({ initial, unread = 0, label, testId }: AccountMenuProps) {
  const navigate = usePlatformNavigate();
  const go = useCallback((to: string) => navigate(to), [navigate]);
  // 未读提醒数挂在「提醒中心」项上；其它项不显示徽标。
  const items = useMemo(
    () =>
      ACCOUNT_MENU_TARGETS.map((item) =>
        item.id === "notifications" && unread > 0 ? { ...item, badge: unread } : item,
      ),
    [unread],
  );
  return (
    <AccountMenuView
      initial={initial}
      unread={unread}
      items={items}
      onNavigate={go}
      label={label}
      testId={testId}
    />
  );
}
