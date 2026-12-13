/**
 * 设备壳层：应用外框、导航表面与全局挂载点。
 *
 * 结构约束：
 * - 全屏共享页面只由 `AppSurface` 表达；导航表面（底栏 / 顶部标签栏 / 侧边栏）
 *   按端形态选择，所有导航项来自 `PRIMARY_NAV` 投影，壳层不写路由字符串；
 * - DOM 顺序固定为「顶部表面 → 主体 → 底部 chrome」：手机 Tab 页把底部 chrome
 *   绝对定位在视口底部，滚动视口一直延伸到其后，TabBar/FAB 玻璃浮在内容之上；
 *   推入页/认证页/宽屏没有底部 chrome，内容直接使用安全区；
 * - 设备外框、状态栏模拟、预览浮层属于开发预览层：生产构建渲染全幅应用，
 *   不包含设备外框、切换器与「概念原型」文案；
 * - 轻提示宿主必须位于 `.app` 内部（玻璃材质与定位依赖应用容器）；
 * - 顶部系统取色元素是壳层唯一的系统 chrome 取色出口（仅 standalone、零像素），
 *   颜色只消费根节点 `--surface-underpage`，不进入布局与命中区；
 * - 更新提示、Home 指示条等固定层不参与路由转场，避免页面切换时闪烁。
 *
 * 迁移边界：只有 `usesScaffoldLayout` 登记的路由使用新网格与 chrome 保留带；
 * 其余路由保持旧浮动层，页面按波次迁移，壳层可独立演进。
 */
import { lazy, Suspense, type ReactNode } from "react";
import { useLocation } from "react-router-dom";

import { ShellFab } from "./ShellFab";
import { Toast, WarningsToast } from "../../components/Overlays";
import {
  ShellChromeProvider,
  useShellChromeState,
} from "../../components/layout/shell-chrome";
import type { DeviceKind } from "../../platform/device";
import {
  isShellEntryVisible,
  navForSurface,
  SHELL_ENTRIES,
} from "../../platform/navigation";
import { PhoneTabBar } from "../../platform/shells/PhoneTabBar";
import { TabletTopBar } from "../../platform/shells/TabletTopBar";
import { WideSidebar } from "../../platform/shells/WideSidebar";
import type { ShellSidebarSummary } from "../../platform/shells/shell-summary";
import { useSessionRole } from "../providers/SessionProvider";
import { UpdatePrompt } from "../pwa/UpdatePrompt";
import {
  resolveChromeContent,
  resolveChromeSurface,
  resolveScreenSurface,
  resolveShellSurfaces,
  usesScaffoldLayout,
} from "./shell-surface";
import { TopEdgeColorSource } from "./TopEdgeColorSource";
import { useSurfaceTheme } from "./use-surface-theme";
import "../../styles/layout-invariants.css";
import "../../styles/shell.css";

/**
 * 开发预览浮层按需加载：模块引用只存在于 `import.meta.env.DEV` 分支，
 * 生产构建经静态判定剔除，不生成对应 chunk。
 */
const DevPreviewOverlay = import.meta.env.DEV
  ? lazy(() => import("../dev/PreviewOverlay"))
  : null;

/**
 * 宽屏设备预览外框/切换器样式按需加载：只服务 DEV 设备预览（`?device=`），
 * 生产构建经静态判定剔除，不进入首屏 CSS；生产运行面不渲染预览外框。
 */
if (import.meta.env.DEV) {
  void import("../../styles/wide-device-preview.css");
}

/**
 * 开发预览状态栏按需加载：仅 DEV 分支引用，生产构建静态剔除该 chunk
 * （生产渲染全幅真实应用，不出现模拟器 9:41 状态栏）。
 */
const DevStatusBar = import.meta.env.DEV
  ? lazy(() => import("../../components/StatusBar").then((module) => ({ default: module.StatusBar })))
  : null;

export interface DeviceShellProps {
  device: DeviceKind;
  /** 开发预览切换设备档；生产构建不传入可见入口。 */
  onPreviewDeviceChange: (kind: DeviceKind) => void;
  /** 当前是否为 Tab 根路径：决定是否渲染 Tab 导航表面。 */
  isTab: boolean;
  /** 认证页（登录/加入）：无 Tab、无侧栏，只有内容面。 */
  isAuth: boolean;
  /** 首页才渲染固定添加按钮。 */
  showAddFab: boolean;
  /** 侧栏统计与成员摘要；未就绪时不渲染对应区域。 */
  sidebarSummary?: ShellSidebarSummary | null;
  children: ReactNode;
}

export function DeviceShell({
  device,
  onPreviewDeviceChange,
  isTab,
  isAuth,
  showAddFab,
  sidebarSummary,
  children,
}: DeviceShellProps) {
  const surface = (
    <AppSurface
      device={device}
      isTab={isTab}
      isAuth={isAuth}
      showAddFab={showAddFab}
      sidebarSummary={sidebarSummary}
    >
      {children}
    </AppSurface>
  );

  if (!import.meta.env.DEV) return surface;

  return (
    <div className="stage" data-device={device}>
      {DevPreviewOverlay && (
        <Suspense fallback={null}>
          <DevPreviewOverlay device={device} onSwitch={onPreviewDeviceChange} />
        </Suspense>
      )}
      <div className="device">
        <div className="device__island" />
        {surface}
      </div>
    </div>
  );
}

interface AppSurfaceProps {
  device: DeviceKind;
  isTab: boolean;
  isAuth: boolean;
  showAddFab: boolean;
  sidebarSummary?: ShellSidebarSummary | null;
  children: ReactNode;
}

/**
 * 应用内容面：生产与预览共用，差别只在是否包裹设备外框。
 *
 * 壳层状态在这里收口：页面与 Sheet 只声明 surface / sheet-open，属性落在 `.app` 上，
 * 框架 CSS 读 `data-*`，不再从 DOM 结构用 `:has()` 反推。
 *
 * 宽屏设备档（iPad 横屏 / PC 应用）只由设备档 class 与媒体/容器查询表达：壳层不发布
 * 宽度判定属性，页面 CSS 不按设备档反推宽度；侧栏列由 `data-sidebar` 结构自证。
 */
function AppSurface(props: AppSurfaceProps) {
  return (
    <ShellChromeProvider>
      <AppSurfaceFrame {...props} />
    </ShellChromeProvider>
  );
}

function AppSurfaceFrame({
  device,
  isTab,
  isAuth,
  showAddFab,
  sidebarSummary,
  children,
}: AppSurfaceProps) {
  const role = useSessionRole();
  const location = useLocation();
  const scaffoldLayout = usesScaffoldLayout(location.pathname);
  // 写入口按导航声明显隐：viewer 进入 /add 只会得到权限态，壳层不再展示必然失败的入口。
  const canAdd = isShellEntryVisible(SHELL_ENTRIES.add, role);
  const surfaces = resolveShellSurfaces({ device, isTab, isAuth, showAddFab, canAdd });
  const chrome = resolveChromeSurface(surfaces, scaffoldLayout);
  const chromeContent = resolveChromeContent(surfaces, scaffoldLayout);
  const shellChrome = useShellChromeState();
  const chromeState = shellChrome.sheetOpen ? "hidden" : "visible";
  /*
   * 表面基调的单一解析点：页面声明（动态取景阶段）优先，否则回落到路由登记。
   * 同一个值同时写给 `.app[data-surface]`（壳层背景）、根节点 `data-surface`
   * （页面外底色 / 系统顶部取色元素的颜色来源）与旧系统/Safari 的 theme-color，
   * 保证安全区、系统状态栏区域与页面背景同色。
   */
  const surface = resolveScreenSurface(location.pathname, shellChrome.surface);
  useSurfaceTheme(surface);
  const sidebarItems = navForSurface("sidebar", role);
  const topbarItems = navForSurface("tablet-topbar", role);
  const tabbarItems = navForSurface("tabbar", role);

  const tabbar = surfaces.phoneTabBar ? <PhoneTabBar items={tabbarItems} /> : null;
  const fab = surfaces.addFab ? <ShellFab entry={SHELL_ENTRIES.add} /> : null;

  return (
    <div
      className={`app app--${surfaces.profile} ${import.meta.env.DEV ? "" : "app--standalone"}`}
      data-device={device}
      data-shell={scaffoldLayout ? "scaffold" : "legacy"}
      data-chrome={chrome}
      data-chrome-content={chromeContent}
      data-chrome-state={chromeState}
      data-fab-state={chromeState}
      data-sheet-open={shellChrome.sheetOpen ? "1" : "0"}
      data-actions={shellChrome.actionsOpen ? "1" : "0"}
      data-surface={surface}
      data-topbar={surfaces.tabletTopBar ? "tablet" : "none"}
      data-sidebar={surfaces.sidebar ? "1" : "0"}
    >
      <div className="app-bg" />
      {/* 系统顶部取色元素：仅 standalone 渲染且零像素，不参与布局与命中。 */}
      <TopEdgeColorSource />
      <div className="app-top">
        {DevStatusBar && (
          <Suspense fallback={null}>
            <DevStatusBar />
          </Suspense>
        )}
        {surfaces.tabletTopBar && <TabletTopBar items={topbarItems} showAdd={canAdd} />}
      </div>
      <div className="app-body">
        {surfaces.sidebar && (
          <WideSidebar role={role} summary={sidebarSummary} items={sidebarItems} />
        )}
        <main className="app-main">{children}</main>
      </div>
      {scaffoldLayout ? (
        <div className="app-chrome" data-scaffold-chrome>
          {tabbar}
          {fab}
        </div>
      ) : (
        <>
          {tabbar}
          {fab}
        </>
      )}
      {import.meta.env.DEV && <div className="home-indicator" />}
      <Toast />
      <WarningsToast />
      <UpdatePrompt />
    </div>
  );
}
