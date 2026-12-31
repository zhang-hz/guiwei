/**
 * 应用根组件。
 *
 * 职责边界：只负责组合「设备档状态 → Provider 组合 → 端入口重定向 → 会话门 → 家庭作用域门
 * → 路由出口」，不承载页面逻辑；设备档状态在这里创建，保证壳层、预览切换与入口重定向共享同一份状态。
 *
 * 顺序约束：`EntryRoute` 必须在 `SessionGate` 之外（先固定设备档再处理登录重定向），
 * 否则未认证访问 `/pad` 时会先跳到登录页、丢失入口设备档。
 * `FamilyGate` 在 `SessionGate` 之内：未认证先由会话门处理，已登录无家庭再统一进入
 * 「创建或加入家庭」分支，避免业务页/管理台出现 403 死路。
 */
import { useEffect } from "react";

import { startClientRenderDaemon, stopClientRenderDaemon } from "../features/render";
import { AppProviders } from "./providers/AppProviders";
import { SessionGate, useSession } from "./providers/SessionProvider";
import { useViewportHeightAnchor } from "./providers/viewport-anchor";
import { RouteErrorBoundary } from "./errors/RouteErrorBoundary";
import { AppRoutes } from "./router/AppRoutes";
import { EntryRoute } from "./router/EntryRoute";
import { FamilyGate } from "./router/FamilyGate";
import { useDeviceKind } from "./shell/useDeviceKind";

/**
 * 客户端渲染 daemon 宿主：挂载在 SessionGate 内、路由出口外，
 * 避免路由/壳层切换导致 effect 清理触发 stop；登录后启动，退出登录时随 SessionGate 卸载停止。
 */
function ClientRenderDaemonHost() {
  // 会话门在认证页也会渲染 children：daemon 必须在会话 ready 后才启动，
  // 否则注册请求在登录前发出会被 401 拒绝（生产曾出现三次 401 即源于此）。
  // 渲染优先客户端且不限定页面/设备：手机/平板只要 WebGL2 可用也参与（WebGL2 探测在 daemon 内）。
  const { status, session } = useSession();
  const sessionId = session?.session.id ?? null;
  useEffect(() => {
    if (status !== "ready" || sessionId === null) return;
    // 渲染器代码在首屏静态打包；这里只启动 daemon，不再动态 import 渲染模块。
    startClientRenderDaemon();
    return () => {
      void stopClientRenderDaemon();
    };
  }, [status, sessionId]);
  return null;
}

export function AppRoot() {
  const device = useDeviceKind();
  // 视口锚定是壳层几何的一部分：先于任何屏幕渲染把可见视口矩形（--app-w/--app-h/
  // --app-top/--app-left）写到根节点，让生产壳层固定到用户真正能看到的区域，避免 iOS
  // 主屏模式的首帧按偏大的 100vh 布局、把底部 chrome 裁出屏幕。
  useViewportHeightAnchor();
  return (
    <AppProviders device={device.kind}>
      <RouteErrorBoundary routeTitle="应用">
        <EntryRoute onEntryDevice={device.applyEntryDevice}>
          <SessionGate>
            <ClientRenderDaemonHost />
            <FamilyGate>
              <AppRoutes
                device={device.kind}
                onPreviewDeviceChange={device.setPreviewDevice}
                onSyncStoredDevice={device.syncStoredPreview}
              />
            </FamilyGate>
          </SessionGate>
        </EntryRoute>
      </RouteErrorBoundary>
    </AppProviders>
  );
}
