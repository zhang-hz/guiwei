/**
 * 应用启动装配。
 *
 * 顺序约束：启动参数覆盖外观偏好必须发生在首次渲染前，避免首帧闪主题；
 * 浏览器路由使用 `BrowserRouter`（服务端 SPA 回退由宿主入口承载，见部署拓扑的回退规则），
 * 深链接与刷新由服务端返回同一入口文档。
 *
 * Service Worker 只在生产注册：DEV 的模块热更新与 SW 缓存会互相干扰；注册本身异步进行，
 * 不阻塞首帧，更新信号由 `UpdatePrompt` 订阅。
 */
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";

import { AppRoot } from "./AppRoot";
import { registerAppServiceWorker } from "./pwa/service-worker";
import { applyLaunchAppearance, installDevStoreConsole } from "./providers/appearance-bridge";
import { applyViewportHeightAnchor } from "./providers/viewport-anchor";

/** 挂载应用；入口文件负责传入根节点。 */
export function mountApp(container: HTMLElement): void {
  applyLaunchAppearance(new URLSearchParams(window.location.search));
  // 首次渲染前锚定可见视口矩形：iOS 主屏 Web App 的 100vh 可能大于真实可视高度，
  // 若等到 effect 再修正，首帧会把底部 TabBar/FAB 画到屏幕外；宽度、偏移与壳层固定
  // 由同一视口提供者写入。
  applyViewportHeightAnchor();
  installDevStoreConsole();
  // `import.meta.env.PROD` 由 Vite 静态替换：DEV 构建不包含注册调用。
  if (import.meta.env.PROD) {
    void registerAppServiceWorker();
  }
  createRoot(container).render(
    <BrowserRouter>
      <AppRoot />
    </BrowserRouter>,
  );
}
