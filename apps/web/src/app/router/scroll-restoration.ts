/**
 * 路由滚动位置记忆。
 *
 * 约束与依据：
 * - 页面滚动不发生在 window：旧页面滚动 `.screen` 容器，迁到 ScreenScaffold 的页面
 *   滚动 `.screen__body[data-scroll-root]`。因此必须监听容器滚动而不是 `window.scrollY`，
 *   并按 `[data-scroll-root]` 定位恢复目标（`.screen` 只作旧页面兼容回退）。
 * - 记录键为 `pathname + search`：Tab 切换、推入页返回都按「同一路由 + 同一筛选」恢复；
 *   不同查询串视为不同列表位置，避免筛选切换后跳到旧位置。
 * - 只有 POP（浏览器返回/前进）恢复位置；PUSH/REPLACE 一律回到顶部，
 *   这是内容页的默认预期，避免点新链接落在半截页面。
 * - 转场期间旧、新两个转场层会短暂共存，所以用 `data-route-key`（react-router 的
 *   location.key）精确定位当前层，不能用「最后一个 .screen」这种位置猜测。
 *
 * 实现取舍：恢复采用有限次数重试（懒加载页面首帧可能是骨架，随后才换成真实内容），
 * 但绝不持续强制滚动，避免与用户滚动抢控制权。
 */
import { useEffect, useRef } from "react";
import type { NavigationType } from "react-router-dom";

/** 单个路由的滚动位置存储；抽成接口便于单测替换。 */
export interface RouteScrollMemory {
  read(key: string): number;
  write(key: string, top: number): void;
  clear(): void;
}

/** 创建内存实现；位置只在本次应用生命周期内有效（SPA 内返回足够，刷新交给浏览器）。 */
export function createRouteScrollMemory(): RouteScrollMemory {
  const entries = new Map<string, number>();
  return {
    read: (key) => entries.get(key) ?? 0,
    write: (key, top) => {
      // 负数（弹性滚动/浏览器回弹）按 0 记录，避免恢复出不可达位置。
      entries.set(key, Math.max(0, top));
    },
    clear: () => entries.clear(),
  };
}

/** 应用级共享实例：转场层只需要一个，独立实例会让「保存」与「恢复」互相看不到。 */
export const routeScrollMemory = createRouteScrollMemory();

/** 滚动记录键：路径 + 查询串。 */
export function scrollRouteKey(pathname: string, search: string): string {
  return `${pathname}${search}`;
}

export type ScrollRestoreMode = "restore" | "top";

/** POP 恢复，其余回顶。 */
export function resolveScrollRestoreMode(
  navigationType: NavigationType | "POP" | "PUSH" | "REPLACE",
): ScrollRestoreMode {
  return navigationType === "POP" ? "restore" : "top";
}

/** CSS.escape 在旧 WebView 中可能缺失；路由 key 只含安全字符，兜底只转义双引号。 */
function escapeAttributeValue(value: string): string {
  if (typeof CSS !== "undefined" && typeof CSS.escape === "function") return CSS.escape(value);
  return value.replace(/"/g, '\\"');
}

/**
 * 找到当前转场层的滚动容器。
 *
 * 迁移页的唯一滚动根是 `[data-scroll-root]`（ScreenScaffold 的 `.screen__body`）；
 * 未迁移页面仍以 `.screen` 为滚动容器。优先返回 `[data-scroll-root]`，因为脚手架页面
 * 同时存在不滚动的 `.screen` 根，若先命中它，恢复位置会永远是 0。
 * 找不到时返回 null（页面尚未挂载或已被替换）。
 */
export function findScrollContainer(routeKey: string): HTMLElement | null {
  if (typeof document === "undefined") return null;
  const layer = document.querySelector<HTMLElement>(
    `[data-route-key="${escapeAttributeValue(routeKey)}"]`,
  );
  if (!layer) return null;
  return (
    layer.querySelector<HTMLElement>("[data-scroll-root]") ??
    layer.querySelector<HTMLElement>(".screen") ??
    null
  );
}

/** 恢复重试计划（毫秒）：覆盖 Suspense 骨架替换与首帧布局完成。 */
const RESTORE_DELAYS_MS = [0, 120, 320] as const;

export function useRouteScrollRestoration(options: {
  /** react-router 的 location.key：精确定位当前转场层。 */
  routeKey: string;
  /** pathname + search：滚动的语义键。 */
  scrollKey: string;
  mode: ScrollRestoreMode;
}): void {
  const { routeKey, scrollKey, mode } = options;
  const routeKeyRef = useRef(routeKey);
  const scrollKeyRef = useRef(scrollKey);
  routeKeyRef.current = routeKey;
  scrollKeyRef.current = scrollKey;

  // 捕获阶段监听：元素滚动不冒泡，但捕获阶段仍会经过 document。
  // 迁移页的滚动目标带 data-scroll-root；`.screen` 仅用于未迁移页面的兼容。
  useEffect(() => {
    const onScroll = (event: Event) => {
      const target = event.target;
      if (!(target instanceof HTMLElement)) return;
      if (!target.matches("[data-scroll-root], .screen")) return;
      const layer = target.closest<HTMLElement>("[data-route-key]");
      if (!layer || layer.dataset.routeKey !== routeKeyRef.current) return;
      routeScrollMemory.write(scrollKeyRef.current, target.scrollTop);
    };
    document.addEventListener("scroll", onScroll, true);
    return () => document.removeEventListener("scroll", onScroll, true);
  }, []);

  useEffect(() => {
    const target = mode === "restore" ? routeScrollMemory.read(scrollKey) : 0;
    const timers = RESTORE_DELAYS_MS.map((delay) =>
      window.setTimeout(() => {
        const container = findScrollContainer(routeKey);
        if (container && container.scrollTop !== target) container.scrollTop = target;
      }, delay),
    );
    return () => {
      for (const timer of timers) window.clearTimeout(timer);
    };
  }, [routeKey, scrollKey, mode]);
}
