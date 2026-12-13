/**
 * 在线状态订阅（浏览器 `online`/`offline` 事件）。
 *
 * 职责：给页面提供可渲染的在线标记，用于在断网时禁用写操作并解释原因。
 *
 * 边界：不代表服务端可达（仍以请求失败为准）；不发起网络探测。
 * 依赖方向：仅 React 标准 hook；不依赖路由/数据层。
 *
 * 关键不变量：服务端渲染/测试环境无 `navigator` 时按在线处理，避免把写操作误禁用。
 */
import { useSyncExternalStore } from "react";

/**
 * 当前浏览器是否在线（非 React 场景读取一次）。
 *
 * @returns `true` 表示在线；无 `navigator` 的测试/SSR 环境按在线处理。
 */
export function isBrowserOnline(): boolean {
  return getSnapshot();
}

/** 订阅浏览器在线状态。 */
function subscribe(onChange: () => void): () => void {
  if (typeof window === "undefined") return () => undefined;
  window.addEventListener("online", onChange);
  window.addEventListener("offline", onChange);
  return () => {
    window.removeEventListener("online", onChange);
    window.removeEventListener("offline", onChange);
  };
}

/** 读取当前在线状态；无 navigator 时视为在线。 */
function getSnapshot(): boolean {
  if (typeof navigator === "undefined" || typeof navigator.onLine !== "boolean") return true;
  return navigator.onLine;
}

/**
 * 当前浏览器是否在线。
 *
 * @returns `true` 表示在线；`false` 时写操作应禁用并说明「需要联网」。
 */
export function useOnlineStatus(): boolean {
  // `getServerSnapshot` 也用当前快照：静态渲染/首屏骨架同样要反映离线，
  // 否则离线冷启动会先渲染可写界面再跳变，测试也无法覆盖离线分支。
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
