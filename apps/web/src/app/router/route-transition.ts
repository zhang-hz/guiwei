/**
 * 路由转场方向。
 *
 * 设计约束（`docs/design/04-interaction-spec.md` §1）：
 * - Tab 根页与认证页只淡入，不做横向位移；
 * - 推入页前进时从右滑入，返回（POP）时反向从左滑入；
 * - 方向只由 React Router 的导航类型推导，不比较路由层级，避免深链/跨层跳转出现猜测。
 *
 * 本模块是纯函数层：壳层与测试共用同一套方向语义，不在组件里散落 `x: 26` 之类的魔法值。
 */
import type { NavigationType } from "react-router-dom";

/** 横向位移方向；`none` 表示仅淡入（Tab / 认证页）。 */
export type RouteDirection = "forward" | "back" | "none";

/** 页面转场位移（px）：前进右侧滑入，返回左侧滑入，反向退出。 */
export const ROUTE_SLIDE_PX = 26;
const ROUTE_EXIT_PX = 18;
const ROUTE_TRANSITION_SECONDS = 0.32;
export const ROUTE_TRANSITION_EASE = [0.22, 0.61, 0.36, 1] as const;

export interface RouteMotionSpec {
  initial: { opacity: number; x: number };
  /**
   * 退出目标；`none`（Tab/认证）额外带 `transition.duration=0`：
   * 旧页立即隐藏，新页再淡入，避免两层页面在 320ms 内同时可见（文字重影、
   * 顶部表面双层）。其余方向沿用统一 transition。
   */
  exit: {
    opacity: number;
    x: number;
    transition?: { duration: number; ease: readonly [number, number, number, number] };
  };
  transition: { duration: number; ease: readonly [number, number, number, number] };
}

/**
 * 解析导航方向。
 *
 * @param navigationType React Router 的导航类型（POP / PUSH / REPLACE）。
 * @param isTab 是否为 Tab 根页；Tab 与认证页整体横向位移为 0。
 */
export function resolveRouteDirection(
  // React Router 的 Action 是枚举；纯函数同时接受字面量，便于无枚举依赖的单测。
  navigationType: NavigationType | "POP" | "PUSH" | "REPLACE",
  isTab: boolean,
): RouteDirection {
  if (isTab) return "none";
  return navigationType === "POP" ? "back" : "forward";
}

/** 方向 → motion 参数；只描述进入/退出位移，过渡曲线保持三端一致。 */
export function routeMotion(direction: RouteDirection): RouteMotionSpec {
  const transition = {
    duration: ROUTE_TRANSITION_SECONDS,
    ease: ROUTE_TRANSITION_EASE,
  };
  switch (direction) {
    case "forward":
      return {
        initial: { opacity: 0, x: ROUTE_SLIDE_PX },
        exit: { opacity: 0, x: -ROUTE_EXIT_PX },
        transition,
      };
    case "back":
      return {
        initial: { opacity: 0, x: -ROUTE_SLIDE_PX },
        exit: { opacity: 0, x: ROUTE_EXIT_PX },
        transition,
      };
    default:
      return {
        initial: { opacity: 0, x: 0 },
        // Tab/认证页没有层级位移：旧层立即隐藏 + 新层淡入（只有一层可见），
        // 否则旧/新两层透明页面在 320ms 内叠字，看起来像“动画诡异”。
        exit: { opacity: 0, x: 0, transition: { duration: 0, ease: ROUTE_TRANSITION_EASE } },
        transition: { ...transition, duration: 0.22 },
      };
  }
}
