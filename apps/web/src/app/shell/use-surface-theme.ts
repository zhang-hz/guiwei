/**
 * 页面表面基调 → 根节点与旧系统 chrome 的同步（壳层级单点）。
 *
 * 职责：把壳层解析出的 {@link SurfaceTone} 写到 `document.documentElement[data-surface]`，
 * 并把 `<meta name="theme-color">` 同步为当前表面在根节点上的「页面外底色」
 * （`--surface-underpage`）。CSS 侧据此决定 html 背景与表面 token，并驱动壳层顶部
 * 取色元素（`app/shell/TopEdgeColorSource.tsx`）的颜色。
 *
 * 系统状态栏取色分工（平台事实，来源见 docs/research/3d-and-pwa.md）：
 * - iOS 26+ 主屏 Web App 不再读取 theme-color；顶部区域由 WebKit 取页面顶边固定
 *   取色元素的 computed 背景色，并据此收起系统顶部模糊；
 * - iOS 18 及更早的主屏 Web App、Safari 标签页与 Android 才消费 theme-color，
 *   因此 meta 同步保留为旧系统/浏览器兜底，而不是 iOS 26+ 的修复手段。
 *
 * 边界（不负责什么）：
 * - 只管一个根节点属性与一个 meta 标签；不渲染 `.app` 的 data-surface（由 DeviceShell 输出，
 *   两者消费同一个 {@link SurfaceTone}，保证一致）；
 * - 不读写会话/路由/业务状态，也不复制任何色值（颜色一律从 CSS token 解析）。
 *
 * 依赖方向：`app/shell` → `app/providers`（外观偏好）。页面与组件不得直接调用，
 * 只由壳层（设备壳 / 管理台壳）在根组件调用一次。
 *
 * 不变量：
 * - `data-surface` 与 `.app[data-surface]` 同源，不会出现根节点与壳层表面不一致；
 * - theme-color 从 CSS token 解析：主题（data-mood）或表面变化后重新读取，不硬编码颜色；
 * - 同一提交内父层外观 effect 可能晚于本 hook 写入 `data-mood`，因此下一帧再同步一次，
 *   保证主题切换后 theme-color 与新底色一致；
 * - 组件卸载不做清理：根节点/系统 chrome 属于应用级状态，由下一个屏幕覆盖。
 */
import { useEffect } from "react";

import type { SurfaceTone } from "../../components/layout/shell-chrome";
import { useAppearancePreferences } from "../providers/appearance-bridge";

/** 当前主题无法提供页面外底色时的兜底（暖瓷纸面渐变顶边色，与 index.html 初始值一致）。 */
export const FALLBACK_THEME_COLOR = "#f7f2e9";

/** `rgb(r, g, b)` / `rgba(...)` 形式的颜色转 `#rrggbb`；已是十六进制时原样返回。 */
function normalizeColor(value: string): string | null {
  const trimmed = value.trim();
  if (/^#[0-9a-f]{6}$/iu.test(trimmed)) return trimmed.toLowerCase();
  if (/^#[0-9a-f]{3}$/iu.test(trimmed)) {
    const [, r, g, b] = trimmed;
    return `#${r}${r}${g}${g}${b}${b}`.toLowerCase();
  }
  const match = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,\s/]+[\d.%]+)?\s*\)$/iu.exec(
    trimmed,
  );
  if (!match) return null;
  const channels = match.slice(1, 4).map((channel) => {
    const value = Math.round(Number(channel));
    return Math.min(255, Math.max(0, value)).toString(16).padStart(2, "0");
  });
  return `#${channels.join("")}`;
}

/**
 * 解析根节点当前的页面外底色，并归一化为 `#rrggbb`。
 *
 * 用探针元素让浏览器完成 var() 替换与颜色序列化，避免直接读自定义属性时
 * 拿到未替换的 token 文本（不同引擎对自定义属性 computed value 的返回形式不一致）。
 */
function readSurfaceEdgeColor(): string {
  const probe = document.createElement("span");
  probe.setAttribute("aria-hidden", "true");
  probe.style.cssText =
    "position:absolute;width:0;height:0;visibility:hidden;pointer-events:none;" +
    "color:var(--surface-underpage)";
  document.body.append(probe);
  try {
    return normalizeColor(getComputedStyle(probe).color) ?? FALLBACK_THEME_COLOR;
  } finally {
    probe.remove();
  }
}

/** 取得或创建 theme-color meta（index.html 已有静态初始值，运行期只改内容）。 */
function ensureThemeColorMeta(): HTMLMetaElement {
  const existing = document.head.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  if (existing) return existing;
  const meta = document.createElement("meta");
  meta.name = "theme-color";
  meta.content = FALLBACK_THEME_COLOR;
  document.head.append(meta);
  return meta;
}

/**
 * 把当前屏幕表面同步到根节点与系统 chrome。
 *
 * @param tone 壳层解析后的表面基调（paper / camera / scan），调用方每屏传一个值。
 * @returns 无返回值；副作用是写 `html[data-surface]` 与 theme-color meta。
 */
export function useSurfaceTheme(tone: SurfaceTone): void {
  const { mood } = useAppearancePreferences();
  useEffect(() => {
    const root = document.documentElement;
    root.dataset.surface = tone;
    const meta = ensureThemeColorMeta();
    const sync = () => {
      meta.content = readSurfaceEdgeColor();
    };
    // 首帧同步设置，避免亮色条带先于深色页面出现；下一帧再读一次以覆盖同一批 effect
    // 中稍后写入的 data-mood（父层外观 effect 晚于子层执行）。
    sync();
    const frame = window.requestAnimationFrame(sync);
    return () => window.cancelAnimationFrame(frame);
  }, [tone, mood]);
}
