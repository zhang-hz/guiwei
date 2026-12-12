/**
 * 壳层导航表面的渲染决策（纯函数）。
 *
 * 把「当前应出现哪个导航表面」从 JSX 中抽出来，便于逐项验证：
 * - Tab 根页才有底部/顶部 Tab 导航，推入页隐藏；手机 Tab 页的底部 chrome 浮在
 *   内容之上（data-chrome="float"），推入页/认证页/宽屏没有底部 chrome；
 * - 认证页（登录/加入）没有任何导航表面，避免出现指向受保护页面的死入口；
 * - 宽屏（iPad 横屏 / PC）使用持久侧栏，与是否 Tab 页无关；
 * - 添加入口同时受「是否首页」「是否手机壳层」「角色是否可写」约束；
 * - 只有已经迁到 ScreenScaffold（或 Workspace 壳层）的路由才启用新布局，
 *   其余路由仍用旧浮动层，迁移按路由分批推进、互不影响。
 */
import type { SurfaceTone } from "../../components/layout/shell-chrome";
import { profileForDevice, type DeviceKind, type DeviceProfile } from "../../platform/device";

export interface ShellSurfaceInput {
  device: DeviceKind;
  isTab: boolean;
  isAuth: boolean;
  showAddFab: boolean;
  /** 当前角色是否具备添加入口权限（来自导航声明）。 */
  canAdd: boolean;
}

export interface ShellSurfacePlan {
  profile: DeviceProfile;
  wide: boolean;
  sidebar: boolean;
  tabletTopBar: boolean;
  phoneTabBar: boolean;
  addFab: boolean;
}

/**
 * 已迁出 legacy 浮动壳层的路由登记表。
 *
 * 迁移一个页面时把路径加进来；这是「壳层在页面渲染前就知道该用哪种布局」的唯一来源，
 * 不能由页面在渲染后回写（否则首帧会先按旧壳层布局再跳变）。动态路径按前缀登记。
 *
 * 管理台是同一 SPA 内的独立入口路由 `/admin`，渲染在设备壳之外，因此不在这里登记；
 * 旧路径 `/manage` 只作为兼容入口在路由层跳转，也不进入设备壳。
 */
const SCAFFOLD_ROUTES = new Set([
  "/",
  "/spaces",
  "/find",
  "/family",
  "/family/settings",
  "/account",
  "/models",
  "/onboarding",
  "/rooms",
  "/new-cabinet",
  "/import",
  "/add",
  "/notifications",
  "/inbox",
  "/trash",
  "/scan",
  "/install",
]);
const SCAFFOLD_ROUTE_PREFIXES = ["/join/", "/items/", "/cabinets/"];

export function usesScaffoldLayout(pathname: string): boolean {
  return (
    SCAFFOLD_ROUTES.has(pathname) ||
    SCAFFOLD_ROUTE_PREFIXES.some((prefix) => pathname.startsWith(prefix))
  );
}

/**
 * 路由级深色表面登记（唯一来源）。
 *
 * 整屏取景路由在页面渲染前就必须确定表面基调：壳层据此切换 `.app-bg`、根节点
 * `data-surface` 与 theme-color，避免首帧先画亮色再跳变。页面内随阶段变化的表面
 * （例如添加物品的相机阶段）仍由页面通过 `ScreenScaffold.surface` 声明；两处只能
 * 各自负责一条路径，不重复登记同一路由。
 */
const ROUTE_SURFACES: ReadonlyMap<string, Exclude<SurfaceTone, "paper">> = new Map([
  ["/scan", "scan"],
]);

/**
 * 解析路由默认表面基调。
 *
 * @param pathname 当前路径名（不含查询串）。
 * @returns 登记过的深色表面；未登记的路由一律 `paper`。
 */
export function resolveRouteSurface(pathname: string): SurfaceTone {
  return ROUTE_SURFACES.get(pathname) ?? "paper";
}

/**
 * 解析当前屏幕最终表面基调：页面声明（非 paper）优先，否则回落到路由登记。
 *
 * @param pathname 当前路径名（不含查询串）。
 * @param claimed 页面通过 `ScreenScaffold.surface` 登记的表面（默认 `paper`）。
 * @returns 壳层与根节点共同消费的表面基调。
 */
export function resolveScreenSurface(pathname: string, claimed: SurfaceTone): SurfaceTone {
  return claimed === "paper" ? resolveRouteSurface(pathname) : claimed;
}

export type ChromeSurface = "none" | "float";

/**
 * 浮层 chrome 的内容形态。
 *
 * `data-chrome` 只表达「底部保留带是否浮在内容上」这一布局策略，
 * 具体包含哪些表面由本类型表达：Tab 页可能只有 TabBar，首页还叠加 FAB。
 * 两者分开后，`data-chrome="float"` 不会因为 FAB 的有无而变成另一个策略值。
 */
export type ChromeContent = "none" | "tabbar" | "tabbar-fab";

/** 手机 Tab 页使用浮动 chrome；推入页、认证页与宽屏没有底部 chrome。 */
export function resolveChromeSurface(
  plan: ShellSurfacePlan,
  scaffoldLayout: boolean,
): ChromeSurface {
  if (!scaffoldLayout || !plan.phoneTabBar) return "none";
  return "float";
}

/** 浮动 chrome 内实际渲染的表面；与布局策略分离，便于分别断言。 */
export function resolveChromeContent(
  plan: ShellSurfacePlan,
  scaffoldLayout: boolean,
): ChromeContent {
  if (!scaffoldLayout || !plan.phoneTabBar) return "none";
  return plan.addFab ? "tabbar-fab" : "tabbar";
}

export function resolveShellSurfaces(input: ShellSurfaceInput): ShellSurfacePlan {
  const profile = profileForDevice(input.device);
  const wide = profile === "tablet-landscape" || profile === "desktop";
  const navigation = !input.isAuth;
  return {
    profile,
    wide,
    sidebar: navigation && wide,
    tabletTopBar: navigation && input.isTab && profile === "tablet-portrait",
    phoneTabBar: navigation && input.isTab && profile === "phone",
    addFab:
      navigation &&
      input.showAddFab &&
      input.canAdd &&
      profile === "phone",
  };
}
