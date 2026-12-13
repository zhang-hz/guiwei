/**
 * 前端路由表（单一来源）。
 *
 * 约束：
 * - 路径、页面标题、壳层类型、访问角色与实现状态都从这里读取；路由装配只做映射，
 *   不在 `<Route>` 上散落角色判断或页面标题。
 * - 权限声明使用共享 `PermissionTag`（data-and-api §6.6）；缺省为 `member`（已登录成员可读）。
 * - `status: "placeholder"` 表示该页面在目标架构中已定义路由与访问约束，但页面实现
 *   尚未迁移：渲染明确的骨架占位，不允许空白页或死链接。
 *
 * 端入口（`/m` `/pad` `/pc`）是重定向而不是页面；旧管理台路径 `/manage` 兼容重定向到
 * 同一 SPA 内的独立入口 `/admin`，单独用 {@link resolveEntryRedirect} 表达。
 */
import type { PermissionTag } from "@guiwei/shared";

import type { DeviceKind } from "../../platform/device";

/** 路由壳层类型：决定是否渲染 Tab 导航与转场方向。 */
export type RouteKind = "tab" | "push" | "auth" | "workspace";

/** 页面路由标识；用于元素映射与埋点/标题，不用中文标签做键。 */
export type PageRouteId =
  | "onboarding"
  | "pair"
  | "join"
  | "home"
  | "spaces"
  | "rooms"
  | "find"
  | "family"
  | "family-settings"
  | "account"
  | "cabinet"
  | "items"
  | "item"
  | "add"
  | "scan"
  | "scan-code"
  | "scan-deeplink"
  | "labels"
  | "label-editor"
  | "label-batch"
  | "import"
  | "models"
  | "new-cabinet"
  | "install"
  | "inbox"
  | "trash"
  | "notifications"
  | "admin";

/** 页面实现状态；占位页有明确骨架与说明，不渲染空白。 */
export type PageImplementation = "screen" | "placeholder";

export interface PageRouteMeta {
  id: PageRouteId;
  /** 路由模式；动态段以 `:参数` 表示。 */
  pattern: string;
  kind: RouteKind;
  /** 页面标题；用于文档标题、占位与权限态文案。 */
  title: string;
  /** 访问所需权限标签；缺省为 `member`（所有已登录成员可读）。 */
  permission?: PermissionTag;
  /**
   * 该路由在壳层固定动作区展示的入口 id；由壳层消费，页面不写 pathname 判断。
   * 只有首页声明 `add`，即壳层 FAB 只在这里出现。
   */
  shellEntry?: "add";
  implementation: PageImplementation;
}

/** 全部页面路由，顺序与交互规格的路由清单一致。 */
export const PAGE_ROUTES: readonly PageRouteMeta[] = [
  { id: "onboarding", pattern: "/onboarding", kind: "auth", title: "登录与加入", implementation: "screen" },
  { id: "pair", pattern: "/pair", kind: "auth", title: "扫码登录", implementation: "screen" },
  { id: "join", pattern: "/join/:token", kind: "auth", title: "邀请加入", implementation: "screen" },
  { id: "home", pattern: "/", kind: "tab", title: "首页", shellEntry: "add", implementation: "screen" },
  { id: "spaces", pattern: "/spaces", kind: "tab", title: "空间", implementation: "screen" },
  { id: "find", pattern: "/find", kind: "tab", title: "找物", implementation: "screen" },
  { id: "family", pattern: "/family", kind: "tab", title: "家庭", implementation: "screen" },
  {
    id: "family-settings",
    pattern: "/family/settings",
    kind: "push",
    title: "家庭设置",
    implementation: "screen",
  },
  { id: "account", pattern: "/account", kind: "push", title: "账号与安全", implementation: "screen" },
  { id: "rooms", pattern: "/rooms", kind: "push", title: "房间管理", permission: "editor", implementation: "screen" },
  { id: "cabinet", pattern: "/cabinets/:cabinetId", kind: "push", title: "柜体", implementation: "screen" },
  { id: "items", pattern: "/items", kind: "push", title: "物品", implementation: "screen" },
  { id: "item", pattern: "/items/:itemId", kind: "push", title: "物品详情", implementation: "screen" },
  { id: "add", pattern: "/add", kind: "push", title: "添加物品", permission: "editor", implementation: "screen" },
  { id: "scan", pattern: "/scan", kind: "push", title: "扫商品条码", permission: "editor", implementation: "screen" },
  // 标签域：扫码识别（member 只读解析）/公开壳/标签中心/模板编辑器/批量打印。
  { id: "scan-code", pattern: "/scan/code", kind: "push", title: "扫标签", implementation: "screen" },
  { id: "scan-deeplink", pattern: "/s/:code", kind: "auth", title: "标签链接", implementation: "screen" },
  { id: "labels", pattern: "/labels", kind: "push", title: "标签", implementation: "screen" },
  { id: "label-editor", pattern: "/labels/templates/:templateId", kind: "push", title: "标签模板", permission: "editor", implementation: "screen" },
  { id: "label-batch", pattern: "/labels/batch", kind: "push", title: "批量打印", permission: "editor", implementation: "screen" },
  { id: "import", pattern: "/import", kind: "push", title: "模型生成", permission: "editor", implementation: "screen" },
  { id: "models", pattern: "/models", kind: "push", title: "模型库", implementation: "screen" },
  { id: "new-cabinet", pattern: "/new-cabinet", kind: "push", title: "柜子定义", permission: "editor", implementation: "screen" },
  { id: "install", pattern: "/install", kind: "push", title: "安装到主屏", implementation: "screen" },
  { id: "inbox", pattern: "/inbox", kind: "push", title: "待归位", implementation: "screen" },
  { id: "trash", pattern: "/trash", kind: "push", title: "回收站", permission: "admin", implementation: "screen" },
  { id: "notifications", pattern: "/notifications", kind: "push", title: "提醒中心", implementation: "screen" },
  { id: "admin", pattern: "/admin", kind: "workspace", title: "管理台", permission: "admin", implementation: "screen" },
];

/** 端入口重定向：路径 → 强制设备档与目标页面；`/pad` 的横竖屏在解析时按窗口宽高决定。 */
const ENTRY_REDIRECTS: Readonly<Record<string, { device: () => DeviceKind; to: string }>> = {
  "/m": { device: () => "iphone", to: "/" },
  "/pad": {
    device: () =>
      typeof window !== "undefined" && window.innerWidth > window.innerHeight
        ? "ipad-landscape"
        : "ipad-portrait",
    to: "/",
  },
  "/pc": { device: () => "desktop", to: "/" },
  /** 旧管理台路径兼容：同一 SPA 内导航到独立入口 `/admin`。 */
  "/manage": { device: () => "desktop", to: "/admin" },
};

/** 解析端入口路径；非入口路径返回 `null`。 */
export function resolveEntryRedirect(
  pathname: string,
): { device: DeviceKind; to: string } | null {
  const entry = ENTRY_REDIRECTS[pathname];
  if (!entry) return null;
  return { device: entry.device(), to: entry.to };
}

/** 逐段匹配路由模式；动态段（`:参数`）要求至少一个非空段。 */
function matchesPattern(pattern: string, segments: readonly string[]): boolean {
  const patternSegments = pattern.split("/").filter(Boolean);
  if (patternSegments.length !== segments.length) return false;
  return patternSegments.every((segment, index) =>
    segment.startsWith(":") ? (segments[index]?.length ?? 0) > 0 : segment === segments[index],
  );
}

/** 按路径名匹配页面路由；未知路径返回 `null`，由 404 态接管。 */
export function matchPageRoute(pathname: string): PageRouteMeta | null {
  const segments = pathname.split("/").filter(Boolean);
  return PAGE_ROUTES.find((route) => matchesPattern(route.pattern, segments)) ?? null;
}

/** 是否为 Tab 根路径：决定是否渲染底部/顶部 Tab 导航表面。 */
export function isTabPath(pathname: string): boolean {
  return matchPageRoute(pathname)?.kind === "tab";
}

/** 统计各实现状态的页面数量，供进度记录与验收清单引用，避免人工维护数字漂移。 */
export function countRoutesByImplementation(): Record<PageImplementation, number> {
  return PAGE_ROUTES.reduce<Record<PageImplementation, number>>(
    (counts, route) => {
      counts[route.implementation] += 1;
      return counts;
    },
    { screen: 0, placeholder: 0 },
  );
}

/**
 * 推入页的逻辑父级（深链/冷启动时的返回目标）。
 *
 * 正常从应用内进入时历史栈已有来源，返回沿用 `usePlatformBack` 的 history(-1)；
 * 从分享链接、通知或主屏图标直接冷启动时没有来源，此时返回应落在用户能继续操作
 * 的上级页面，而不是退出应用或一律回首页。
 */
const ROUTE_FALLBACKS: Readonly<Record<PageRouteId, string>> = {
  onboarding: "/",
  pair: "/",
  join: "/",
  home: "/",
  spaces: "/",
  rooms: "/spaces",
  find: "/",
  family: "/",
  "family-settings": "/family",
  account: "/family/settings",
  cabinet: "/spaces",
  items: "/find",
  item: "/items",
  add: "/",
  scan: "/add",
  "scan-code": "/find",
  "scan-deeplink": "/find",
  labels: "/",
  "label-editor": "/labels?tab=templates",
  "label-batch": "/labels?tab=templates",
  import: "/models",
  models: "/",
  "new-cabinet": "/spaces",
  install: "/",
  inbox: "/",
  trash: "/spaces",
  notifications: "/",
  admin: "/",
};

/**
 * 根据路径解析深链返回目标（逻辑父级）。
 *
 * @param pathname 当前路径；未匹配任何路由时返回 `/`。
 * @returns 返回目标路径。
 */
export function routeFallbackPath(pathname: string): string {
  const route = matchPageRoute(pathname);
  if (!route) return "/";
  return ROUTE_FALLBACKS[route.id] ?? "/";
}
