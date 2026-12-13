/**
 * 三端导航的唯一声明源。
 *
 * 约束：
 * - Tab 导航、iPad 竖屏顶部标签栏、iPad 横屏/PC 应用侧边栏都只消费 `PRIMARY_NAV`，
 *   新增或调整导航项只允许改这一处；壳层不得各自硬编码路由与标签。
 * - 角色可见性由声明式 `roles` 驱动：`undefined` 表示全体成员可见；
 *   具体角色过滤交给 `isNavVisible`/`navForRole`，壳层不写角色字符串比较。
 * - 角色类型来自共享契约（`@guiwei/shared` 的 `ApiRole`），避免三端与后端出现两套角色枚举。
 */
import type { ApiRole } from "@guiwei/shared";

import type { IconName } from "../lib/icons";

/** 导航表面：同一份导航声明按表面投影到不同壳层。 */
export type NavSurface = "tabbar" | "tablet-topbar" | "sidebar";

/** Tab 导航项的身份标识；用于路由与图标关联，不用中文标签做键。 */
export type NavId = "home" | "spaces" | "find" | "models" | "family";

/** 侧栏统计说明的语义键；具体数值由壳层从会话/汇总数据注入，导航声明本身不持有业务数据。 */
export type NavMetaKey = "items" | "cabinets" | "pending" | "members";

/**
 * 主导航项。
 *
 * `roles` 缺省表示所有家庭成员可见；`surfaces` 缺省表示出现在全部导航表面。
 * 两端同时缺省即「所有端、所有角色可见」的默认导航项。
 */
export interface NavItem {
  id: NavId;
  to: string;
  label: string;
  icon: IconName;
  /** 精确匹配：首页 `/` 必须 `end`，否则任何路径都会被判为激活。 */
  end?: boolean;
  /** 宽屏侧栏里的统计说明语义键。 */
  metaKey?: NavMetaKey;
  roles?: readonly ApiRole[];
  surfaces?: readonly NavSurface[];
}

/** 五个主导航入口：固定顺序即三端导航的展示顺序。 */
export const PRIMARY_NAV: readonly NavItem[] = [
  { id: "home", to: "/", label: "首页", icon: "home", end: true, metaKey: "items" },
  { id: "spaces", to: "/spaces", label: "空间", icon: "grid", metaKey: "cabinets" },
  { id: "find", to: "/find", label: "找物", icon: "sparkle", metaKey: "pending" },
  { id: "models", to: "/models", label: "模型", icon: "cube", surfaces: ["sidebar"] },
  { id: "family", to: "/family", label: "家庭", icon: "users", metaKey: "members" },
];

/** Tab 根路径清单：用于判断当前路由是否需要渲染 Tab 导航表面。 */
export const TAB_PATHS: readonly string[] = PRIMARY_NAV.map((item) => item.to);

/**
 * 角色可见性判定。
 *
 * `role` 为 `null` 表示角色未知（会话未就绪或已登录无家庭）：受限入口按不可见处理，
 * 避免半注册/半接线状态露出管理或写入入口；无 `roles` 声明的入口不受影响。
 * 会话就绪后由同一函数按声明完成过滤，壳层不写角色字符串比较。
 */
export function isNavVisible(item: NavItem, role: ApiRole | null): boolean {
  if (!item.roles) return true;
  return role !== null && item.roles.includes(role);
}

/** 按角色过滤后的 Tab 导航项；顺序与 {@link PRIMARY_NAV} 一致。 */
export function navForRole(role: ApiRole | null): NavItem[] {
  return PRIMARY_NAV.filter((item) => isNavVisible(item, role));
}

/**
 * 某一导航表面应显示的 Tab 导航项。
 *
 * 保留 `role` 参数而不是在壳层过滤，保证「同一导航声明 + 同一可见性规则」只实现一次。
 */
export function navForSurface(surface: NavSurface, role: ApiRole | null = null): NavItem[] {
  return navForRole(role).filter(
    (item) => !item.surfaces || item.surfaces.includes(surface),
  );
}

/**
 * 壳层固定入口（非 Tab）：添加、搜索、管理台、安装引导。
 *
 * 这些入口不属于 Tab 导航，但同样需要单一来源与角色可见性声明：
 * 例如管理台入口只对 owner/admin 渲染，壳层不得自行比较角色字符串。
 */
export interface ShellEntry {
  id: "add" | "search" | "manage" | "install" | "account" | "notifications";
  to: string;
  label: string;
  icon: IconName;
  roles?: readonly ApiRole[];
}

export const SHELL_ENTRIES: Readonly<Record<ShellEntry["id"], ShellEntry>> = {
  add: { id: "add", to: "/add", label: "添加物品", icon: "plus", roles: ["owner", "admin", "editor"] },
  search: { id: "search", to: "/find", label: "搜索", icon: "search" },
  manage: { id: "manage", to: "/admin", label: "管理台", icon: "sliders", roles: ["owner", "admin"] },
  install: { id: "install", to: "/install", label: "安装到主屏", icon: "share" },
  /* 账号与提醒是「个人任务」而非家庭导航：声明为壳层固定入口，避免各壳层手写路由。 */
  account: { id: "account", to: "/account", label: "账号与安全", icon: "faceid" },
  notifications: { id: "notifications", to: "/notifications", label: "提醒中心", icon: "bell" },
};

/** 壳层入口可见性；角色未知时与导航项一致隐藏受限入口（管理台/添加）。 */
export function isShellEntryVisible(entry: ShellEntry, role: ApiRole | null): boolean {
  if (!entry.roles) return true;
  return role !== null && entry.roles.includes(role);
}

/**
 * 宽屏侧栏的固定入口排列顺序。
 *
 * 侧栏先呈现「浏览」（Tab 导航），再呈现「操作」（添加/搜索），最后是页脚入口；
 * 顺序属于壳层布局而不是导航语义，仍放在导航声明文件中，避免壳层散落目的地字符串。
 */
export const SIDEBAR_ACTION_ENTRIES: readonly ShellEntry[] = [
  SHELL_ENTRIES.add,
  SHELL_ENTRIES.search,
];

/** 页脚入口顺序；角色过滤由 {@link isShellEntryVisible} 统一完成。 */
export const SIDEBAR_FOOTER_ENTRIES: readonly ShellEntry[] = [
  SHELL_ENTRIES.notifications,
  SHELL_ENTRIES.account,
  SHELL_ENTRIES.manage,
  SHELL_ENTRIES.install,
];
