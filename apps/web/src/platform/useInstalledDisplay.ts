/**
 * 已安装态订阅：安装页据 `display-mode: standalone` / iOS `navigator.standalone`
 * 切换「已添加到主屏幕」文案。
 *
 * 安装后浏览器通常不再停留在安装页，但仍订阅 `change`/`focus`/`visibilitychange`，
 * 让支持动态切换 display-mode 的浏览器不必刷新即可更新提示。
 * 判定本身是纯函数（`resolveInstalledDisplay`），这里只负责订阅与初始值。
 */
import { useEffect, useState } from "react";

import { resolveInstalledDisplay, type InstalledDisplaySource } from "./device";

/** 当前安装态来源；首帧同步读取，避免先闪一下安装引导。 */
export function useInstalledDisplay(): InstalledDisplaySource {
  const [source, setSource] = useState<InstalledDisplaySource>(() => resolveInstalledDisplay());

  useEffect(() => {
    if (typeof window === "undefined") return;
    const update = () => setSource(resolveInstalledDisplay());
    update();

    const media =
      typeof window.matchMedia === "function"
        ? window.matchMedia("(display-mode: standalone)")
        : null;
    if (media) {
      if (typeof media.addEventListener === "function") media.addEventListener("change", update);
      // Safari < 14 只有 addListener；ESLint 不会用，运行时按能力分支。
      else media.addListener(update);
    }
    window.addEventListener("focus", update);
    document.addEventListener("visibilitychange", update);
    return () => {
      if (media) {
        if (typeof media.removeEventListener === "function") media.removeEventListener("change", update);
        else media.removeListener(update);
      }
      window.removeEventListener("focus", update);
      document.removeEventListener("visibilitychange", update);
    };
  }, []);

  return source;
}

/** 布尔便捷入口，语义与 `isStandaloneDisplay` 一致。 */
export function useInstalled(): boolean {
  return useInstalledDisplay() !== "none";
}
