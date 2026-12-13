/**
 * 路由转场层。
 *
 * 视觉与交互范式保持已认可的原型：Tab 页与认证页淡入无位移，推入页前进时从右滑入、
 * 返回时反向从左滑入，退出到相反方向；柜体页之间切换不重放整套转场（保持 3D 场景连续）。
 *
 * 实现要点：
 * - 页面全部在首屏静态打包，正常导航不会挂起；Suspense 边界只作为防御性兜底保留。
 *   若未来出现真正挂起的子树，React Router v7 的 transition 会保留已提交的上一屏，
 *   而不是渲染整页加载态；只有首次加载（还没有上一屏）才显示中性骨架；
 * - 骨架与壳层同色、不含任何「正在加载/正在准备」文案：路由等待态不应表现为整页加载提示；
 *   当前页面均为 eager，骨架在正常路径不会出现；
 * - `AnimatePresence` 的每个子节点按路径生成 key；`custom` 携带本次导航方向，
 *   进入层与退出层读取同一个方向，保证返回时旧、新两层朝相反方向运动；
 * - 转场层带 `data-route-key`（location.key），供滚动位置恢复精确定位当前层；
 * - 滚动记忆只由 POP 恢复，PUSH/REPLACE 回顶，见 `scroll-restoration`。
 */
import { AnimatePresence, motion, usePresenceData } from "motion/react";
import { Routes, useLocation, useNavigationType, type Location } from "react-router-dom";
import { Suspense, useEffect } from "react";

import { matchPageRoute } from "./route-table";
import { deviceRoutes } from "./routes";
import { routeMotion, resolveRouteDirection, type RouteDirection } from "./route-transition";
import {
  resolveScrollRestoreMode,
  scrollRouteKey,
  useRouteScrollRestoration,
} from "./scroll-restoration";

/** 文档标题：路由切换时更新，未知路径保留产品标题。 */
function useRouteDocumentTitle(): void {
  const location = useLocation();
  const route = matchPageRoute(location.pathname);
  useEffect(() => {
    if (location.pathname === "/" || !route) {
      document.title = "归位 · 每件东西，都有位置";
      return;
    }
    document.title = `${route.title} · 归位`;
  }, [location.pathname, route]);
}

/** 转场 key：柜体的参数切换（不同柜子）共用同一层，避免 3D 场景整页重挂。 */
function transitionKey(pathname: string): string {
  return pathname.startsWith("/cabinets/") ? "/cabinets" : pathname;
}

/**
 * 首屏中性骨架。
 *
 * 只用于「没有上一屏」的首次加载：同一色系的静态块提示布局位置，不出现加载文案。
 * 结构用 `aria-hidden` 标记为纯装饰，屏幕阅读器不需要朗读占位块。
 */
function RouteViewSkeleton() {
  return (
    <div className="route-skeleton" data-testid="route-view-skeleton" aria-hidden="true">
      <span className="route-skeleton__heading" />
      <span className="route-skeleton__line" />
      <span className="route-skeleton__line route-skeleton__line--short" />
      <div className="route-skeleton__cards">
        <span className="route-skeleton__card" />
        <span className="route-skeleton__card" />
        <span className="route-skeleton__card" />
      </div>
    </div>
  );
}

/** 单个转场层；`custom` 由 AnimatePresence 注入，退出层也能读到最新的返回方向。 */
function RouteLayer({ location }: { location: Location }) {
  const direction = (usePresenceData() as RouteDirection | undefined) ?? "none";
  const spec = routeMotion(direction);

  return (
    <motion.div
      className="route-layer"
      data-route-key={location.key}
      initial={spec.initial}
      animate={{ opacity: 1, x: 0 }}
      exit={spec.exit}
      transition={spec.transition}
    >
      <Routes location={location}>{deviceRoutes()}</Routes>
    </motion.div>
  );
}

export function RouteView() {
  const location = useLocation();
  useRouteDocumentTitle();
  const navigationType = useNavigationType();
  const routeKind = matchPageRoute(location.pathname)?.kind;
  // Tab 与认证页只有淡入：这两类页面没有「从右推入」的层级语义。
  const isTab = routeKind === "tab" || routeKind === "auth";
  const direction = resolveRouteDirection(navigationType, isTab);

  useRouteScrollRestoration({
    routeKey: location.key,
    scrollKey: scrollRouteKey(location.pathname, location.search),
    mode: resolveScrollRestoreMode(navigationType),
  });

  return (
    <Suspense fallback={<RouteViewSkeleton />}>
      <AnimatePresence initial={false} mode="sync" custom={direction}>
        <RouteLayer key={transitionKey(location.pathname)} location={location} />
      </AnimatePresence>
    </Suspense>
  );
}
