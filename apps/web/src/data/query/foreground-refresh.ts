/**
 * 前后台切换的查询新鲜度兜底。
 *
 * 目的：单人项目的核心诉求是「自己的写立刻可见 + 回到应用时看到服务端当前值」。写后可见由
 * 失效矩阵保证；本模块兜住**漏失效/长时间后台/bfcache 恢复**：应用回到前台时标记核心可变
 * 资源根为过期，由 TanStack 对已挂载查询重取（未挂载查询不产生请求）。
 *
 * 为什么不用全局刷新按钮：核心查询已 `staleTime=0` 挂载即校验，再加重交互入口只会增加
 * 视觉与误操作成本；`window.focus` 在 iOS 主屏 PWA 不可靠，因此同时监听
 * `visibilitychange`（可见时）与 `pageshow`（bfcache 恢复）。
 *
 * 边界：
 * - 只失效核心可变资源根，不失效会话/家庭/安全区/管理台（各自有显式失效与更长新鲜度）；
 * - 离线时跳过：写仍被拒绝，读由持久化缓存与离线态处理，不产生注定失败的重取；
 * - 依赖方向：数据层内部模块，只依赖 TanStack Query 与 `QK`；不依赖页面/壳层。
 *
 * 关键不变量：同一次前台恢复在 {@link FOREGROUND_REFRESH_MIN_INTERVAL_MS} 窗口内只触发一批
 * 失效，避免 `visibilitychange` + `focus` + `pageshow` 连发造成重复请求。
 */
import { onlineManager, type QueryClient } from "@tanstack/react-query";

import { QK, type QueryKey } from "./query-keys";

/** 前台恢复时校验的核心可变资源域根。 */
export const FOREGROUND_REFRESH_ROOTS: readonly QueryKey[] = [
  QK.roots.home,
  QK.roots.rooms,
  QK.roots.locations,
  QK.roots.cabinets,
  QK.roots.cabinet,
  QK.roots.containers,
  QK.roots.items,
  QK.roots.item,
  QK.roots.trash,
  QK.roots.borrows,
  QK.roots.notify,
  QK.roots.search,
  QK.roots.aiSearch,
  QK.roots.models,
];

/** 连发事件去抖窗口（毫秒）。 */
export const FOREGROUND_REFRESH_MIN_INTERVAL_MS = 1_000;

/** 事件源最小接口（便于 Node 环境单测注入）。 */
export interface ForegroundEventSource {
  addEventListener(type: string, listener: () => void): void;
  removeEventListener(type: string, listener: () => void): void;
}

/** 可见性文档最小接口：只有 `visible` 才触发刷新。 */
export interface ForegroundVisibilitySource extends ForegroundEventSource {
  visibilityState: "visible" | "hidden" | string;
}

/** 安装参数。 */
export interface ForegroundRefreshOptions {
  /** 文档事件源；默认使用全局 `document`（不存在时跳过可见性监听）。 */
  document?: ForegroundVisibilitySource | null;
  /** 窗口事件源；默认使用全局 `window`（不存在时跳过 pageshow/focus 监听）。 */
  window?: ForegroundEventSource | null;
  /** 时间源；测试注入。 */
  now?: () => number;
  /** 去抖窗口，默认 {@link FOREGROUND_REFRESH_MIN_INTERVAL_MS}。 */
  minIntervalMs?: number;
  /** 在线判定；默认使用 TanStack `onlineManager`（测试注入）。 */
  isOnline?: () => boolean;
}

/**
 * 标记核心可变资源根过期（同步标记 + 后台重取，不等待完成）。
 *
 * @param client 查询客户端。
 */
export function refreshCoreQueries(client: QueryClient): void {
  for (const queryKey of FOREGROUND_REFRESH_ROOTS) {
    void client.invalidateQueries({ queryKey });
  }
}

/**
 * 安装前台恢复刷新监听。
 *
 * @param client 查询客户端（应用生命周期内单例）。
 * @param options 可注入的事件源/时间源/在线判定（测试用）。
 * @returns 卸载函数：移除全部监听；重复调用安全。
 */
export function installForegroundRefresh(
  client: QueryClient,
  options: ForegroundRefreshOptions = {},
): () => void {
  const doc =
    options.document === undefined
      ? (typeof document === "undefined" ? null : (document as unknown as ForegroundVisibilitySource))
      : options.document;
  const win =
    options.window === undefined
      ? (typeof window === "undefined" ? null : (window as unknown as ForegroundEventSource))
      : options.window;
  const now = options.now ?? (() => Date.now());
  const minIntervalMs = options.minIntervalMs ?? FOREGROUND_REFRESH_MIN_INTERVAL_MS;
  const isOnline = options.isOnline ?? (() => onlineManager.isOnline());

  let lastRefreshAt = Number.NEGATIVE_INFINITY;

  const refresh = (): void => {
    if (!isOnline()) return;
    const timestamp = now();
    if (timestamp - lastRefreshAt < minIntervalMs) return;
    lastRefreshAt = timestamp;
    refreshCoreQueries(client);
  };

  const onVisibilityChange = (): void => {
    if (doc?.visibilityState !== "visible") return;
    refresh();
  };
  const onPageShow = (): void => {
    // bfcache 恢复（pageshow.persisted）与正常导航都会触发；正常导航时页面本来就要挂载取数，
    // 这次失效只会让已缓存查询按需重取，成本可接受。
    refresh();
  };

  doc?.addEventListener("visibilitychange", onVisibilityChange);
  win?.addEventListener("pageshow", onPageShow);
  win?.addEventListener("focus", onPageShow);

  return () => {
    doc?.removeEventListener("visibilitychange", onVisibilityChange);
    win?.removeEventListener("pageshow", onPageShow);
    win?.removeEventListener("focus", onPageShow);
  };
}
