/**
 * 外观偏好桥接（壳层专用）。
 *
 * 约束：外观（氛围主题 / 玻璃档位 / 减少动态）在目标架构中来自家庭设置
 * （`GET /family` 的 `settings.appearance`，见共享契约 `FamilySettings`）。
 * 在数据层与会话查询接入之前，壳层通过本模块读取现有客户端偏好，
 * 让已认可的三档主题与玻璃材质继续生效；桥接只允许 `app/` 层引用，
 * `platform/` 壳层不得感知业务状态与存储实现。
 *
 * 启动参数（`?mood` / `?glass` / `?still`）属于预览与回归入口，
 * 仅覆盖内存态，不写入服务端设置。
 */
import { useEffect } from "react";

import type { ContrastLevel, GlassLevel, Mood } from "../../data/model";
import { useApp } from "../../store";

/** 壳层渲染需要的外观偏好快照。 */
export interface AppearancePreferences {
  mood: Mood;
  glassLevel: GlassLevel;
  reduceMotion: boolean;
  /** 对比度档：本机偏好，写入 `html[data-contrast]`，只改 token 映射不改布局。 */
  contrast: ContrastLevel;
}

/** 读取当前外观偏好；随 store 变化自动更新，保证设置页修改后壳层即时重渲染。 */
export function useAppearancePreferences(): AppearancePreferences {
  const mood = useApp((state) => state.mood);
  const glassLevel = useApp((state) => state.glassLevel);
  const reduceMotion = useApp((state) => state.reduceMotion);
  const contrast = useApp((state) => state.contrast);
  return { mood, glassLevel, reduceMotion, contrast };
}

/**
 * 应用启动参数对偏好的覆盖。
 *
 * - `mood` / `glass` 接受设计 token 定义的枚举值，非法值忽略；
 * - `contrast=enhanced` 是增强对比度档的预览入口，只覆盖内存态，不写服务端；
 * - `still=1` 是截图与视觉回归的确定性入口：关闭动效并标记根节点。
 *
 * 必须在首次渲染前调用：首帧就带正确主题，避免截到默认主题的过渡帧。
 */
export function applyLaunchAppearance(params: URLSearchParams): void {
  const mood = params.get("mood");
  if (mood === "porcelain" || mood === "studio" || mood === "dusk") {
    useApp.setState({ mood });
  }
  const glass = params.get("glass");
  if (glass === "full" || glass === "reduced" || glass === "opaque") {
    useApp.setState({ glassLevel: glass });
  }
  const contrast = params.get("contrast");
  if (contrast === "standard" || contrast === "enhanced") {
    useApp.setState({ contrast });
  }
  if (params.get("still") === "1") {
    document.documentElement.dataset.still = "1";
    useApp.setState({ reduceMotion: true });
  }
  // 首次渲染前把持久化偏好写到根节点，避免首帧闪回默认主题/标准对比度。
  const applied = useApp.getState();
  document.documentElement.dataset.mood = applied.mood;
  document.documentElement.dataset.glass = applied.glassLevel;
  document.documentElement.dataset.contrast = applied.contrast;
}

/**
 * 把外观偏好写到根节点自定义属性上（`data-mood` / `data-glass` / `data-contrast`）。
 * 三个主题与三档玻璃的 CSS 变量都挂在根节点，切换时只改属性，不重建样式表。
 */
export function useAppliedAppearance(preferences: AppearancePreferences): void {
  const { mood, glassLevel, contrast } = preferences;
  useEffect(() => {
    const root = document.documentElement;
    root.dataset.mood = mood;
    root.dataset.glass = glassLevel;
    // 对比度档是跨主题的语义色映射，只挂到根节点；组件/页面不感知该属性。
    root.dataset.contrast = contrast;
  }, [mood, glassLevel, contrast]);
}

/**
 * 开发构建暴露只读 store 句柄，供预览调试与视觉回归脚本读取本地演示数据。
 * 生产构建通过 `import.meta.env.DEV` 静态判定剔除，不进入产物。
 */
export function installDevStoreConsole(): void {
  if (!import.meta.env.DEV) return;
  (window as unknown as { __GUIWEI_STORE__: typeof useApp }).__GUIWEI_STORE__ = useApp;
}
