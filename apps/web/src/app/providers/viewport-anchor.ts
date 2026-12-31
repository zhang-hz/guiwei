/**
 * 可见视口锚定（壳层视口契约）。
 *
 * 职责：把根节点上的可见视口矩形（宽度、高度、左上偏移）写入
 * `--app-w` / `--app-h` / `--app-top` / `--app-left`，并标记
 * `data-app-viewport="anchored"`，让生产壳层 `.app.app--standalone` 固定到用户真正看到的区域。
 *
 * 为什么需要运行期锚定：
 * - iOS 主屏 Web App 会把 Web 内容 letterbox 到状态栏之下，此时 `100vh` 仍可能按整屏计算，
 *   只依赖 vh/dvh 时壳层会比屏幕高出一截，底部 TabBar / FAB 被裁出屏幕；
 * - 键盘打开时 visualViewport 会缩小，页面还可能被平台平移（offsetTop 非零）。只锚定高度时，
 *   壳层底边仍停在布局视口底边（被键盘覆盖），Sheet 的底部操作区离键盘上沿出现空白，
 *   顶部又随页面可视区平移；必须同时锚定宽度、高度，并在键盘确实压缩可见视口时采用偏移，
 *   Sheet 的 `bottom: 0` 才会贴着键盘上沿；
 * - 键盘关闭后 iOS 26 可能残留 visualViewport 的偏移或缩小高度。可编辑控件失焦后的恢复阶段
 *   忽略 visualViewport 几何，回到布局视口，避免壳层卡在偏移或半屏状态。
 *
 * 边界（不负责什么）：
 * - 不感知路由、页面、主题与业务状态，只写根节点自定义属性与稳定标记；
 * - 不做滚动、布局或安全区计算（安全区仍由壳层网格行消费 `--safe-*`）；
 * - 不改任何组件 DOM；卸载时移除内联覆盖并回落到 CSS 的 dvh 定义。
 *
 * 依赖方向：`app/providers` → 浏览器 API。不得反向依赖壳层组件、页面或业务模块。
 *
 * 不变量：
 * - 无键盘会话（`idle`）与键盘会话（`editing`）下，高度取 `innerHeight`、
 *   `visualViewport.height`（缩放为 1 时）与 `documentElement.clientHeight` 的最小值：
 *   三者都表达可视高度，任一平台实现偏大时以更小者为准（letterbox 场景下真实高度由布局视口给出）；
 * - 布局视口高度/宽度独立取 `innerHeight`/`innerWidth` 与
 *   `documentElement.clientHeight`/`documentElement.clientWidth` 的较大值：iOS 26.2 键盘平移时
 *   `innerHeight` 可能缩小到 `visualViewport.height`，而 `clientHeight` 仍保持完整布局视口；
 *   键盘缩小判定、恢复判定与 `recovering` 输出都使用这一独立布局视口；
 * - visualViewport 偏移（offsetTop/offsetLeft）只在 `editing` 且视觉视口相对独立布局视口
 *   的高度确实缩小（超过容差）时采用；
 *   `idle` 与高度未缩小的编辑态偏移归零，避免残留平台偏移把固定壳层推离布局视口；
 * - 失焦恢复阶段（`recovering`）忽略 visualViewport 的宽度、高度与偏移，只用布局视口，
 *   直到视觉视口恢复到布局视口（scale ≈ 1、偏移归零、高度与宽度都回到布局视口）才回到 `idle`；
 * - 视觉缩放（`visualViewport.scale ≠ 1`，捏合缩放）时不采信 visualViewport 几何，
 *   避免缩放改变壳层尺寸或位置；
 * - 高度取整（px），且低于 `MIN_VISIBLE_HEIGHT` 的异常测量被忽略，防止首帧 0 值塌陷；
 * - 同一帧内多次 resize/scroll 只应用一次（requestAnimationFrame 合并）。
 */
import { useEffect } from "react";

/** 小于该高度的测量视为异常（键盘过渡、零尺寸首帧），不写入壳层。 */
export const MIN_VISIBLE_HEIGHT = 240;

/** 判断视觉缩放是否处于 1 倍（捏合缩放时不采信 visual viewport 几何）。 */
const UNIT_SCALE_TOLERANCE = 0.01;

/** 键盘判定容差：偏移、高度与宽度与布局视口的差值在 1px 内视为未变化。 */
const OFFSET_TOLERANCE = 1;

/** 可输入文本的 `<input type>`；button/checkbox/range 等不唤起键盘，不计入键盘会话。 */
const EDITABLE_INPUT_TYPES = new Set([
  "text",
  "search",
  "tel",
  "url",
  "email",
  "password",
  "number",
  "date",
  "datetime-local",
  "month",
  "time",
  "week",
]);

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

/** 可见视口矩形测量输入；在高度快照上补齐宽度、偏移与文档视口宽度。 */
export interface ViewportRectSource extends ViewportHeightSource {
  /** `window.innerWidth`，CSS px。 */
  innerWidth: number;
  /** `window.visualViewport?.width`，CSS px；不可用时为 null/undefined。 */
  visualWidth?: number | null;
  /** `window.visualViewport?.offsetTop`（可见视口相对布局视口的上偏移），CSS px。 */
  visualOffsetTop?: number | null;
  /** `window.visualViewport?.offsetLeft`（可见视口相对布局视口的左偏移），CSS px。 */
  visualOffsetLeft?: number | null;
  /** `document.documentElement.clientWidth`，CSS px；不可用时为 null/undefined。 */
  documentWidth?: number | null;
}

/**
 * 键盘会话阶段：
 * - `idle`：无键盘会话，保持常规的 letterbox 取小规则，不使用 visualViewport 偏移；
 * - `editing`：可编辑控件聚焦，键盘可能正在改变可见视口，采信 visualViewport 的宽高，
 *   且仅在视觉视口确实缩小时采用其偏移；
 * - `recovering`：可编辑控件刚失焦，visualViewport 可能残留键盘缩小/偏移，忽略其几何。
 */
export type ViewportKeyboardPhase = "idle" | "editing" | "recovering";

/** 供纯函数测量的完整输入：视口矩形快照 + 当前键盘会话阶段。 */
export interface ViewportAnchorSource extends ViewportRectSource {
  keyboardPhase: ViewportKeyboardPhase;
}

/** 需要写入根节点的可见视口矩形（CSS px，整数）。 */
export interface ViewportRect {
  width: number;
  height: number;
  /** 可见视口相对布局视口的上偏移，对应 `--app-top`。 */
  offsetTop: number;
  /** 可见视口相对布局视口的左偏移，对应 `--app-left`。 */
  offsetLeft: number;
}

function isPositiveFinite(value: number | null | undefined): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0;
}

function toNonNegativeOffset(value: number | null | undefined): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return 0;
  return value;
}

/** 取 innerWidth / 文档视口宽度 /（可选的）视觉视口宽度的最小正值并取整。 */
function measureVisibleViewportWidth(
  innerWidth: number,
  documentWidth: number | null | undefined,
  visualWidth: number | null | undefined,
): number | null {
  const candidates = [innerWidth, documentWidth, visualWidth].filter(isPositiveFinite);
  if (candidates.length === 0) return null;
  return Math.round(Math.min(...candidates));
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

/**
 * 计算布局视口高度：取 `innerHeight` 与 `documentElement.clientHeight` 的较大值。
 *
 * iOS 26.2 Safari 在键盘打开并平移视觉视口时，`innerHeight` 可能等于缩小后的
 * `visualViewport.height`，而 `documentElement.clientHeight` 仍保持完整布局视口；
 * 取较大值才能得到真正的布局高度，不能复用可见高度的取小结果。
 *
 * @param source 视口测量快照（单位均为 CSS px）。
 * @returns 取整后的布局视口高度；两个来源都不可用时返回 null。
 */
function measureLayoutViewportHeight(source: ViewportHeightSource): number | null {
  const candidates = [source.innerHeight, source.documentHeight].filter(isPositiveFinite);
  if (candidates.length === 0) return null;
  return Math.round(Math.max(...candidates));
}

/**
 * 计算布局视口宽度：取 `innerWidth` 与 `documentElement.clientWidth` 的较大值。
 *
 * @param source 视口矩形测量快照（单位均为 CSS px）。
 * @returns 取整后的布局视口宽度；两个来源都不可用时返回 null。
 */
function measureLayoutViewportWidth(source: ViewportRectSource): number | null {
  const candidates = [source.innerWidth, source.documentWidth].filter(isPositiveFinite);
  if (candidates.length === 0) return null;
  return Math.round(Math.max(...candidates));
}

/**
 * 判断当前视觉视口是否相对布局视口确实缩小（键盘正在压缩可见区域）。
 *
 * @param source 视口矩形快照（单位均为 CSS px）。
 * @param layoutHeight 独立计算出的布局视口高度（见 {@link measureLayoutViewportHeight}）。
 * @returns `visualViewport.height` 比布局高度小超过 `OFFSET_TOLERANCE` 时为 true。
 */
function viewportIsShrunkByKeyboard(
  source: ViewportRectSource,
  layoutHeight: number | null,
): boolean {
  if (layoutHeight === null) return false;
  const visualHeight = source.visualHeight;
  if (typeof visualHeight !== "number" || !Number.isFinite(visualHeight)) return false;
  return visualHeight < layoutHeight - OFFSET_TOLERANCE;
}

/**
 * 计算需要锚定的可见视口矩形。
 *
 * 键盘会话阶段决定 visualViewport 是否可信：`recovering` 时忽略 visualViewport 并改用独立的
 * 布局视口（宽高分别取 inner 与 document client 的较大值）；`idle` 与 `editing` 把 visualViewport
 * 纳入高度/宽度取小，捏合缩放（scale ≠ 1）时排除 visualViewport；但只有 `editing` 且
 * `visualViewport.height` 相对布局高度确实缩小时才消费 offsetTop/offsetLeft，其余情况偏移归零，
 * 避免残留偏移把固定壳层推离布局视口。
 *
 * @param source 视口矩形快照与键盘会话阶段（单位均为 CSS px）。
 * @returns 取整后的矩形；高度异常（低于 `MIN_VISIBLE_HEIGHT`）或宽度无有效值时返回 null，
 *   调用方保持当前内联值。
 */
export function measureVisibleViewportRect(source: ViewportAnchorSource): ViewportRect | null {
  const scale = source.visualScale ?? 1;
  const zoomed = Math.abs(scale - 1) > UNIT_SCALE_TOLERANCE;
  const trustVisual = source.keyboardPhase !== "recovering" && !zoomed;
  const layoutHeight = measureLayoutViewportHeight(source);
  const layoutWidth = measureLayoutViewportWidth(source);

  if (source.keyboardPhase === "recovering") {
    if (layoutHeight === null || layoutWidth === null || layoutHeight < MIN_VISIBLE_HEIGHT) {
      return null;
    }
    return { width: layoutWidth, height: layoutHeight, offsetTop: 0, offsetLeft: 0 };
  }

  const height = measureVisibleViewportHeight({
    innerHeight: source.innerHeight,
    visualHeight: trustVisual ? source.visualHeight : null,
    visualScale: source.visualScale,
    documentHeight: source.documentHeight,
  });
  if (height === null) return null;

  const width = measureVisibleViewportWidth(
    source.innerWidth,
    source.documentWidth,
    trustVisual ? source.visualWidth : null,
  );
  if (width === null) return null;

  const useVisualOffset =
    trustVisual &&
    source.keyboardPhase === "editing" &&
    viewportIsShrunkByKeyboard(source, layoutHeight);

  return {
    width,
    height,
    offsetTop: Math.round(useVisualOffset ? toNonNegativeOffset(source.visualOffsetTop) : 0),
    offsetLeft: Math.round(useVisualOffset ? toNonNegativeOffset(source.visualOffsetLeft) : 0),
  };
}

/**
 * 判断视觉视口是否已恢复到布局视口（键盘关闭后的稳定态）。
 *
 * 恢复条件同时要求缩放约为 1、偏移归零、高度与宽度都与布局视口一致；任何一项残留都说明
 * visualViewport 仍可能带着键盘阶段的缩小或平移，继续停留在 `recovering`。高度与宽度都按
 * 独立布局视口检查，避免退出恢复后 idle 再次采信残留的 visualHeight/visualWidth。
 *
 * @param source 视口矩形快照（单位均为 CSS px）。
 * @returns 可恢复到 `idle` 时为 true；没有 visualViewport 的浏览器视为已恢复。
 */
export function isVisualViewportSettled(source: ViewportRectSource): boolean {
  const scale = source.visualScale ?? 1;
  if (Math.abs(scale - 1) > UNIT_SCALE_TOLERANCE) return false;
  if (source.visualHeight === undefined || source.visualHeight === null) return true;
  if (!Number.isFinite(source.visualHeight)) return false;

  const layoutHeight = measureLayoutViewportHeight(source);
  const layoutWidth = measureLayoutViewportWidth(source);
  if (layoutHeight === null || layoutWidth === null) return false;
  const visualWidth = source.visualWidth;
  // 宽度缺省（无 visualViewport 的浏览器或旧实现）时不阻断恢复，避免永久停留在 recovering。
  if (visualWidth !== undefined && visualWidth !== null) {
    if (!Number.isFinite(visualWidth) || Math.abs(visualWidth - layoutWidth) > OFFSET_TOLERANCE) {
      return false;
    }
  }

  return (
    Math.abs(source.visualHeight - layoutHeight) <= OFFSET_TOLERANCE &&
    Math.abs(source.visualOffsetTop ?? 0) <= OFFSET_TOLERANCE &&
    Math.abs(source.visualOffsetLeft ?? 0) <= OFFSET_TOLERANCE
  );
}

/**
 * 根据焦点变化与当前视口快照推进键盘会话阶段。
 *
 * 可编辑控件聚焦进入 `editing`；从 `editing` 失焦进入 `recovering`（复位壳层几何）；
 * `recovering` 只在视觉视口的高度/宽度/偏移/缩放都恢复到布局视口后回到 `idle`，否则继续
 * 忽略可能残留的 visualViewport 几何。失焦后的下一次聚焦会重新进入 `editing`。
 *
 * @param current 当前键盘会话阶段。
 * @param editableFocused 当前 `document.activeElement` 是否是可编辑控件。
 * @param source 当前视口矩形快照（单位均为 CSS px）。
 * @returns 下一帧应使用的键盘会话阶段。
 */
export function resolveViewportKeyboardPhase(
  current: ViewportKeyboardPhase,
  editableFocused: boolean,
  source: ViewportRectSource,
): ViewportKeyboardPhase {
  if (editableFocused) return "editing";
  if (current === "editing") return "recovering";
  if (current === "recovering") return isVisualViewportSettled(source) ? "idle" : "recovering";
  return "idle";
}

/** 读取当前窗口的视口矩形测量快照。 */
function readViewportRectSource(): ViewportRectSource {
  const visual = typeof window === "undefined" ? undefined : window.visualViewport;
  return {
    innerWidth: window.innerWidth,
    innerHeight: window.innerHeight,
    documentWidth: document.documentElement?.clientWidth ?? null,
    documentHeight: document.documentElement?.clientHeight ?? null,
    visualWidth: visual?.width ?? null,
    visualHeight: visual?.height ?? null,
    visualScale: visual?.scale ?? null,
    visualOffsetTop: visual?.offsetTop ?? null,
    visualOffsetLeft: visual?.offsetLeft ?? null,
  };
}

/** 当前焦点是否落在会唤起键盘的可编辑控件上。 */
function isEditableElement(element: Element | null): boolean {
  if (!element) return false;
  const tag = element.tagName;
  if (tag === "TEXTAREA") {
    const control = element as HTMLTextAreaElement;
    return !control.disabled && !control.readOnly;
  }
  if (tag === "INPUT") {
    const control = element as HTMLInputElement;
    return !control.disabled && !control.readOnly && EDITABLE_INPUT_TYPES.has(control.type);
  }
  if (tag === "SELECT") {
    return !(element as HTMLSelectElement).disabled;
  }
  return element instanceof HTMLElement && element.isContentEditable;
}

/** 把实测矩形写入根节点内联自定义属性；值未变化时不重复写，避免无谓样式失效。 */
function writeViewportRect(root: HTMLElement, rect: ViewportRect): void {
  const style = root.style;
  const width = `${rect.width}px`;
  const height = `${rect.height}px`;
  const top = `${rect.offsetTop}px`;
  const left = `${rect.offsetLeft}px`;
  if (style.getPropertyValue("--app-w") !== width) style.setProperty("--app-w", width);
  if (style.getPropertyValue("--app-h") !== height) style.setProperty("--app-h", height);
  if (style.getPropertyValue("--app-top") !== top) style.setProperty("--app-top", top);
  if (style.getPropertyValue("--app-left") !== left) style.setProperty("--app-left", left);
}

/** 标记根节点已锚定；app-shell.css 只在存在该标记时把壳层固定到实测矩形。 */
function markViewportAnchored(root: HTMLElement): void {
  if (root.dataset.appViewport !== "anchored") root.dataset.appViewport = "anchored";
}

/** 移除根节点上的实测矩形与锚定标记，回落到 CSS 的 dvh/100% 定义。 */
function clearViewportRect(root: HTMLElement): void {
  root.style.removeProperty("--app-w");
  root.style.removeProperty("--app-h");
  root.style.removeProperty("--app-top");
  root.style.removeProperty("--app-left");
  delete root.dataset.appViewport;
}

/**
 * 立即把当前可见视口矩形写入根节点 `--app-w` / `--app-h` / `--app-top` / `--app-left`。
 *
 * 入口装配（`app/main.tsx`）在首次渲染前调用，保证首帧就按真实可见区域布局；
 * `useViewportHeightAnchor` 只负责后续尺寸、偏移与焦点变化。非浏览器环境（SSR/单测）直接返回。
 */
export function applyViewportHeightAnchor(): void {
  if (typeof window === "undefined" || typeof document === "undefined") return;
  const editableFocused = isEditableElement(document.activeElement);
  const rect = measureVisibleViewportRect({
    ...readViewportRectSource(),
    keyboardPhase: editableFocused ? "editing" : "idle",
  });
  if (rect === null) return;
  const root = document.documentElement;
  writeViewportRect(root, rect);
  markViewportAnchored(root);
}

/**
 * 挂载可见视口锚定：首帧后立即写入实测矩形，并在窗口尺寸、方向、页面恢复可见、
 * 视觉视口滚动/缩放以及焦点进入/离开可编辑控件时重新测量。
 *
 * 副作用：写 `document.documentElement` 的内联自定义属性与 `data-app-viewport` 标记；
 * 监听 window / visualViewport 的尺寸与滚动事件、document 的焦点与可见性事件；
 * 卸载时移除内联值、标记与监听。
 */
export function useViewportHeightAnchor(): void {
  useEffect(() => {
    const root = document.documentElement;
    let frame = 0;
    let keyboardPhase: ViewportKeyboardPhase = isEditableElement(document.activeElement)
      ? "editing"
      : "idle";

    const apply = () => {
      frame = 0;
      const source = readViewportRectSource();
      keyboardPhase = resolveViewportKeyboardPhase(
        keyboardPhase,
        isEditableElement(document.activeElement),
        source,
      );
      const rect = measureVisibleViewportRect({ ...source, keyboardPhase });
      if (rect === null) return;
      writeViewportRect(root, rect);
      markViewportAnchored(root);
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
    window.visualViewport?.addEventListener("scroll", schedule);
    // focusin/focusout 只负责触发重新测量：apply 内以 activeElement 判定实际焦点，
    // 避免焦点在可编辑控件之间移动时误触发失焦恢复。
    document.addEventListener("focusin", schedule);
    document.addEventListener("focusout", schedule);
    document.addEventListener("visibilitychange", schedule);
    return () => {
      if (frame !== 0) window.cancelAnimationFrame(frame);
      window.removeEventListener("resize", schedule);
      window.removeEventListener("orientationchange", schedule);
      window.removeEventListener("pageshow", schedule);
      window.visualViewport?.removeEventListener("resize", schedule);
      window.visualViewport?.removeEventListener("scroll", schedule);
      document.removeEventListener("focusin", schedule);
      document.removeEventListener("focusout", schedule);
      document.removeEventListener("visibilitychange", schedule);
      clearViewportRect(root);
    };
  }, []);
}
