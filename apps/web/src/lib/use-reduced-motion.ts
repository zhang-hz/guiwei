/**
 * 读取系统「减少动态」偏好。
 *
 * 3D 相机飞行、脉冲与延时出现的 HUD 都必须在 `prefers-reduced-motion: reduce`
 * 或截图模式（`?still=1`）下退化为静态定位；CSS 的 reduce 分支覆盖不到 WebGL 帧循环，
 * 因此需要在 JS 侧显式读取同一媒体查询。
 *
 * 边界：SSR 与不支持 matchMedia 的测试环境按「不减少」处理，避免页面无动画状态卡住。
 */
import { useEffect, useState } from "react";

const QUERY = "(prefers-reduced-motion: reduce)";

/** 当前系统是否要求减少动态；值会随媒体查询变化更新。 */
export function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(() => readPrefersReducedMotion());

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const media = window.matchMedia(QUERY);
    const sync = () => setReduced(media.matches);
    sync();
    media.addEventListener("change", sync);
    return () => media.removeEventListener("change", sync);
  }, []);

  return reduced;
}

/** 非 React 场景读取一次；缺少 matchMedia 时返回 false。 */
export function readPrefersReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  return window.matchMedia(QUERY).matches;
}
