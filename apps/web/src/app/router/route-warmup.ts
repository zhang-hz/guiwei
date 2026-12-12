/**
 * 路由预热宿主（不渲染任何内容）。
 *
 * 两类预热，全部是纯优化、可失败、可跳过：
 * 1. Tab 固定查询：会话就绪后在空闲期预热首页聚合/房间/柜子/家庭查询，切换 Tab 直接命中缓存；
 * 2. 推入页基础查询与交互意图：空闲期预热位置树、待归位、通知/提醒规则；捕获阶段监听
 *    悬停/按下/聚焦的 `a[href]`，在导航发生前预取目标页首屏数据。
 *
 * 边界：
 * - 页面代码全部在首屏静态打包，路由切换不产生 JS/CSS 请求，因此这里不预取任何页面 chunk；
 * - 挂载在设备壳内（`AppRoutes` 的客户端分支），管理台与认证页不会为共享 Tab 预热；
 * - 预取只在 `requestIdleCallback`（无则 setTimeout）里发生，且会话未就绪、离线、saveData/2G
 *   时整体跳过，避免抢首屏带宽；
 * - 预取失败必须静默：不得产生未处理 rejection 或 console.error（仓库有控制台错误门禁），
 *   页面自身的查询错误态负责真正的失败提示。
 */
import { useEffect, useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";

import { useDataSource } from "../../data/datasource/context";
import {
  isNetworkWarmupAllowed,
  prefetchIntentPageQueries,
  prefetchPushPageQueries,
  prefetchTabQueries,
} from "../../data/query/prefetch";
import { useSession } from "../providers/SessionProvider";

/** 空闲回调超时：浏览器长时间繁忙时也必须最终执行，避免预取永不发生。 */
const IDLE_TIMEOUT_MS = 2_000;
/** 无 requestIdleCallback 的 WebView 退化延迟：晚于首帧，又不至于拖到用户首次交互之后。 */
const IDLE_FALLBACK_MS = 1_200;
/** 交互意图事件：悬停、按下、键盘聚焦都在真正导航前给出意图。 */
const INTENT_EVENTS = ["pointerover", "pointerdown", "focusin"] as const;

/** 空闲调度器的最小能力面：早期 WebKit 没有 requestIdleCallback，需要 setTimeout 兜底。 */
interface IdleScheduler {
  requestIdleCallback?: (callback: () => void, options?: { timeout: number }) => number;
  cancelIdleCallback?: (handle: number) => void;
}

/** 在浏览器空闲时执行回调，返回取消函数；非浏览器环境直接不执行。 */
function scheduleIdle(callback: () => void): () => void {
  if (typeof window === "undefined") return () => undefined;
  const scheduler = window as unknown as IdleScheduler;
  if (typeof scheduler.requestIdleCallback === "function") {
    const handle = scheduler.requestIdleCallback(callback, { timeout: IDLE_TIMEOUT_MS });
    return () => scheduler.cancelIdleCallback?.(handle);
  }
  const handle = window.setTimeout(callback, IDLE_FALLBACK_MS);
  return () => window.clearTimeout(handle);
}

/** 把锚点 href 解析为同源 pathname；外链、空值与非法 URL 返回 null。 */
function resolveInternalPathname(href: string | null): string | null {
  if (!href || typeof window === "undefined") return null;
  try {
    const url = new URL(href, window.location.origin);
    if (url.origin !== window.location.origin) return null;
    return url.pathname;
  } catch {
    return null;
  }
}

/**
 * 空闲查询预热。
 *
 * 两段串行：先保证 Tab 固定查询（切换最频繁），空闲下来后再补推入页基础查询，
 * 避免启动瞬间同时发起一批请求。会话就绪后才调度：会话查询自身是启动关键路径。
 * 失败静默（每个步骤内部已 `allSettled`，这里再兜一层同步异常）。
 */
function useIdleQueryWarmup(enabled: boolean): void {
  const queryClient = useQueryClient();
  const dataSource = useDataSource();
  const startedRef = useRef(false);

  useEffect(() => {
    if (!enabled || startedRef.current) return;
    // 离线/省流/2G：跳过预热，页面按自身加载态与错误态运行。
    if (!isNetworkWarmupAllowed()) return;
    startedRef.current = true;
    let cancelled = false;
    let cancelIdle: (() => void) | null = null;
    const steps: Array<() => Promise<void>> = [
      () => prefetchTabQueries(queryClient, dataSource),
      () => prefetchPushPageQueries(queryClient, dataSource),
    ];

    const runNextStep = () => {
      if (cancelled) return;
      const step = steps.shift();
      if (!step) return;
      cancelIdle = scheduleIdle(() => {
        cancelIdle = null;
        if (cancelled) return;
        void step()
          .catch(() => undefined)
          .finally(() => {
            if (!cancelled) runNextStep();
          });
      });
    };

    runNextStep();
    return () => {
      cancelled = true;
      cancelIdle?.();
    };
  }, [enabled, queryClient, dataSource]);
}

/**
 * 交互意图预取：事件委托到 document 捕获阶段，不逐个链接挂监听。
 *
 * 只处理同源 `<a href>`（壳层导航与页面内链接都覆盖）；`target` 为新窗口的链接不预取，
 * 因为当前页面不会发生 transition。页面代码已全部首屏加载，这里只预取目标页首屏数据，
 * 让渲染后不再闪页面级加载态。查询缓存去重，悬停划过多个链接不会重复请求。
 */
function useLinkIntentPrefetch(enabled: boolean): void {
  const queryClient = useQueryClient();
  const dataSource = useDataSource();

  useEffect(() => {
    if (!enabled || typeof document === "undefined") return;
    const onIntent = (event: Event) => {
      if (!isNetworkWarmupAllowed()) return;
      const target = event.target;
      if (!(target instanceof Element)) return;
      const anchor = target.closest("a[href]");
      if (!(anchor instanceof HTMLAnchorElement)) return;
      if (anchor.target && anchor.target !== "_self") return;
      const pathname = resolveInternalPathname(anchor.getAttribute("href"));
      if (!pathname) return;
      // 预取静默：真正的加载/失败提示仍由页面查询错误态负责。
      void prefetchIntentPageQueries(queryClient, dataSource, pathname).catch(() => undefined);
    };
    for (const type of INTENT_EVENTS) {
      document.addEventListener(type, onIntent, { capture: true, passive: true });
    }
    return () => {
      for (const type of INTENT_EVENTS) {
        document.removeEventListener(type, onIntent, { capture: true });
      }
    };
  }, [enabled, queryClient, dataSource]);
}

/**
 * 预热宿主：设备壳内挂载一次，不产生 DOM。
 *
 * 会话未就绪（登录检查中/未登录/离线无缓存）时不启动任何预热：
 * 此时首屏任务是完成会话校验与进入页面，预热只会增加无谓请求。
 */
export function RouteWarmup(): null {
  const { status, session } = useSession();
  const enabled = status === "ready" && session !== null;
  useIdleQueryWarmup(enabled);
  useLinkIntentPrefetch(enabled);
  return null;
}
