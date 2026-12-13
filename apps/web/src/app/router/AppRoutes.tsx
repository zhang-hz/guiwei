/**
 * 路由出口与壳层选择。
 *
 * 决策顺序：
 * 1. 端入口路径（`/m` `/pad` `/pc` `/manage`）由外层 `EntryRoute` 处理（先于会话门固定设备档）；
 * 2. 管理台 `/admin`（同一 SPA 内的独立入口路由）→ 设备壳之外的管理台壳层，
 *    桌面平台档、owner/admin 权限、独立滚动与键盘模型；管理台代码同样在首屏静态打包，
 *    进入 `/admin` 不产生新的代码请求；
 * 3. 其余路径 → 设备壳 + 路由转场层（共享页面）。
 *
 * 壳层切换与设备档恢复：离开管理台回到共享页面时，按会话记忆恢复桌面设备档，
 * 保证不会落回手机设备框。
 */
import { useEffect, useRef } from "react";
import { useLocation } from "react-router-dom";

import type { DeviceKind } from "../../platform/device";
import type { ShellSidebarSummary } from "../../platform/shells/shell-summary";
import { AdminRoutes } from "../../admin/app/routes";
import { WarningsToast } from "../../components/Overlays";
import { PlatformProvider } from "../../platform/PlatformContext";
import { RouteErrorBoundary } from "../errors/RouteErrorBoundary";
import { DeviceShell } from "../shell/DeviceShell";
import { RoleGuard } from "./RoleGuard";
import { matchPageRoute } from "./route-table";
import { PAGE_ROUTES_BY_ID } from "./routes";
import { RouteView } from "./RouteView";
import { RouteWarmup } from "./route-warmup";

export interface AppRoutesProps {
  device: DeviceKind;
  /** 开发预览切换设备档（生产构建无可见入口）。 */
  onPreviewDeviceChange: (kind: DeviceKind) => void;
  /** 从会话记忆恢复设备档（跨壳层返回共享页面）。 */
  onSyncStoredDevice: () => void;
  sidebarSummary?: ShellSidebarSummary | null;
}

/** 管理台路径判定：`/admin` 及其任意深链。 */
function isAdminPath(pathname: string): boolean {
  return pathname === "/admin" || pathname.startsWith("/admin/");
}

export function AppRoutes({
  device,
  onPreviewDeviceChange,
  onSyncStoredDevice,
  sidebarSummary,
}: AppRoutesProps) {
  const location = useLocation();
  const route = matchPageRoute(location.pathname);
  const routeKind = route?.kind;
  const isAdmin = isAdminPath(location.pathname);
  const isTab = routeKind === "tab";
  // 认证页不渲染导航表面：登录/加入是独立全屏任务，Tab 与侧栏在这里只会产生死入口。
  const isAuth = routeKind === "auth";
  const previousPathnameRef = useRef(location.pathname);

  // 只在「离开管理台回到共享页面」时恢复会话记忆中的设备档；
  // 初次加载与普通页面导航不覆盖启动时解析出的设备档（URL 显式参数优先级最高）。
  useEffect(() => {
    const previous = previousPathnameRef.current;
    previousPathnameRef.current = location.pathname;
    if (isAdminPath(previous) && !isAdmin) onSyncStoredDevice();
  }, [isAdmin, location.pathname, onSyncStoredDevice]);

  if (isAdmin) {
    const adminMeta = PAGE_ROUTES_BY_ID.admin;
    return (
      <PlatformProvider kind="desktop">
        <RouteErrorBoundary routeTitle={adminMeta.title}>
          <RoleGuard meta={adminMeta}>
            <AdminRoutes />
          </RoleGuard>
        </RouteErrorBoundary>
        <WarningsToast fixed />
      </PlatformProvider>
    );
  }

  return (
    <DeviceShell
      device={device}
      onPreviewDeviceChange={onPreviewDeviceChange}
      isTab={isTab}
      isAuth={isAuth}
      showAddFab={route?.shellEntry === "add"}
      sidebarSummary={sidebarSummary}
    >
      {/* 预热宿主不渲染 DOM：会话就绪后在空闲期预取 Tab 与推入页数据（页面代码已随首屏加载）。 */}
      <RouteWarmup />
      <RouteView />
      {/* 后台任务胶囊是壳层表面：不随路由卸载；portal 到 `.app`，避免被页面滚动容器裁剪。 */}
    </DeviceShell>
  );
}
