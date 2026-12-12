/**
 * 当前时间订阅（按固定间隔刷新），用于相对时间文案（刚刚 / N 分钟前 / 今天）。
 *
 * 职责：让「最近活跃」等相对时间在页面停留时自然推进，而不依赖用户操作触发重渲染。
 *
 * 边界：只读时间，不改变布局；间隔默认 30s，避免长列表每秒渲染。
 * 依赖方向：React 标准 hook；不依赖数据层。
 *
 * 关键不变量：卸载后清理定时器；`document.hidden` 时不额外刷新，避免后台标签页耗电。
 */
import { useEffect, useState } from "react";

/**
 * 订阅当前时间。
 *
 * @param intervalMs 刷新间隔（毫秒，默认 30_000）；传 0 仅初始化一次。
 * @returns 当前毫秒时间戳。
 */
export function useNow(intervalMs = 30_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (intervalMs <= 0) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === "hidden") return;
      setNow(Date.now());
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [intervalMs]);
  return now;
}
