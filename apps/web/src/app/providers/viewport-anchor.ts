/**
 * 可见视口高度锚定（壳层视口契约）。
 *
 * 职责：把根节点上的 `--app-h` 钉在「真实可见视口高度」上，让 html → body → #root →
 * `.app--standalone` 一路继承的高度永远等于用户真正能看到的区域。
 *
 * 为什么需要运行期锚定：CSS 视口单位在移动端只有一个来源，但 iOS 主屏 Web App 会把
 * Web 内容 letterbox 到状态栏之下，此时 `100vh` 仍可能按整屏计算（大于可视高度）。
 * 只依赖 vh/dvh 时，壳层会比屏幕高出一截，底部 TabBar / FAB 被裁出屏幕、
 * 所有页面的滚动视口底部也一起偏移。dvh 在多数版本正确，这里再用实测值兜底。
 *
 * 边界（不负责什么）：
 * - 不感知路由、页面、主题与业务状态，只写 `--app-h` 自定义属性；
 * - 不做滚动、布局或安全区计算（安全区仍由壳层网格行消费 `--safe-*`）；
 * - 不改任何组件 DOM，卸载时移除内联覆盖并回落到 CSS 的 dvh 定义。
 *
 * 依赖方向：`app/providers` → 浏览器 API。不得反向依赖壳层组件、页面或业务模块。
 *
 * 不变量：
 * - 采用 `innerHeight`、`visualViewport.height`（缩放为 1 时）与
 *   `documentElement.clientHeight` 的最小值：三者都表达可视高度，任一平台实现偏大时
 *   以更小者为准（letterbox 场景下真实高度由布局视口给出）；
 * - 视觉缩放（`visualViewport.scale ≠ 1`，捏合缩放）时不采信 visualViewport 高度，
 *   避免缩放改变壳层尺寸；
 * - 高度取整（px），且低于 `MIN_VISIBLE_HEIGHT` 的异常测量被忽略，防止首帧 0 值塌陷；
 * - 同一帧内多次 resize 只应用一次（requestAnimationFrame 合并）。
 */
import { useEffect } from "react";

/** 小于该高度的测量视为异常（键盘过渡、零尺寸首帧），不写入壳层。 */
export const MIN_VISIBLE_HEIGHT = 240;

/** 判断视觉缩放是否处于 1 倍（捏合缩放时不采信 visual viewport 高度）。 */
const UNIT_SCALE_TOLERANCE = 0.01;

/** 视口测量输入快照；拆成纯数据便于单测，不直接读全局对象。 */
export interface ViewportHeightSource {
  /** `window.innerHeight`，CSS px。 */
  innerHeight: number;
  /** `window.visualViewport?.height`，CSS px；不可用时为 null/undefined。 */
  visualHeight?: number | null;
  /** `window.visualViewport?.scale`；不可用时为 null/undefined。 */
  visualScale?: number | null;
  /** `document.documentElement.clientHeight`（文档视口高度，CSS px）；不可用时为 null/undefined。 */
  documentHeight?: number | null;
}

/**
 * 计算应写入 `--app-h` 的可见视口高度。
 *
 * @param source 本帧的视口测量快照（单位均为 CSS px）。
 * @returns 取整后的可见高度；测量异常（非有限数、低于下限）时返回 null，调用方保持现值。
 */
export function measureVisibleViewportHeight(source: ViewportHeightSource): number | null {
  const candidates = [source.innerHeight];
  const scale = source.visualScale ?? 1;
  if (
    typeof source.visualHeight === "number" &&
    Number.isFinite(source.visualHeight) &&
    Math.abs(scale - 1) <= UNIT_SCALE_TOLERANCE
  ) {
    candidates.push(source.visualHeight);
  }
  // 文档视口高度：documentElement.clientHeight 恒等于布局视口高度（html 被撑高时也不会变大），
  // 是 innerHeight / visualViewport.height 之外的第三个独立测量。
  if (typeof source.documentHeight === "number" && Number.isFinite(source.documentHeight)) {
    candidates.push(source.documentHeight);
  }
  const height = Math.min(...candidates.filter((value) => Number.isFinite(value) && value > 0));
  if (!Number.isFinite(height) || height < MIN_VISIBLE_HEIGHT) return null;
  return Math.round(height);
}

/** 读取当前窗口的视口测量快照。 */
function readViewportHeightSource(): ViewportHeightSource {
  const visual = typeof window === "undefined" ? undefined : window.visualViewport;
  return {
    innerHeight: window.innerHeight,
    visualHeight: visual?.height ?? null,
    visualScale: visual?.scale ?? null,
    documentHeight: document.documentElement?.clientHeight ?? null,
  };
}

/**
 * 立即把当前可见视口高度写入根节点 `--app-h`。
 *
 * 入口装配（`app/main.tsx`）在首次渲染前调用，保证首帧就按真实视口高度布局；
 * `useViewportHeightAnchor` 只负责后续尺寸变化。非浏览器环境（SSR/单测）直接返回。
 */
export function applyViewportHeightAnchor(): void {
  if (typeof window === "undefined" || typeof document === "undefined") return;
  const height = measureVisibleViewportHeight(readViewportHeightSource());
  if (height === null) return;
  document.documentElement.style.setProperty("--app-h", `${height}px`);
}

/**
 * 挂载可见视口高度锚定：首帧后立即写入 `--app-h: <实测高度>px`，并在窗口尺寸、
 * 方向、页面恢复可见时重新测量。
 *
 * 副作用：写 `document.documentElement` 的内联自定义属性；监听 window /
 * visualViewport 的尺寸事件；卸载时移除内联值与监听。
 */
export function useViewportHeightAnchor(): void {
  useEffect(() => {
    const root = document.documentElement;
    let frame = 0;

    const apply = () => {
      frame = 0;
      const height = measureVisibleViewportHeight(readViewportHeightSource());
      if (height === null) return;
      const next = `${height}px`;
      if (root.style.getPropertyValue("--app-h") !== next) {
        root.style.setProperty("--app-h", next);
      }
    };

    const schedule = () => {
      if (frame !== 0) return;
      frame = window.requestAnimationFrame(apply);
    };

    // 入口装配已写过一次；这里再确认一次（开发热更新挂载时入口可能未重跑），随后按事件增量更新。
    apply();
    window.addEventListener("resize", schedule);
    window.addEventListener("orientationchange", schedule);
    window.addEventListener("pageshow", schedule);
    window.visualViewport?.addEventListener("resize", schedule);
    document.addEventListener("visibilitychange", schedule);
    return () => {
      if (frame !== 0) window.cancelAnimationFrame(frame);
      window.removeEventListener("resize", schedule);
      window.removeEventListener("orientationchange", schedule);
      window.removeEventListener("pageshow", schedule);
      window.visualViewport?.removeEventListener("resize", schedule);
      document.removeEventListener("visibilitychange", schedule);
      root.style.removeProperty("--app-h");
    };
  }, []);
}
