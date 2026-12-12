/**
 * JS 侧动效常量（与 CSS token 一一对应）。
 *
 * 职责：给由 JS 驱动的浮层/过渡（motion/react）提供与 `--dur-*` 同值的时长与曲线，
 * 避免组件里散落裸毫秒数。CSS 过渡仍必须用 `var(--dur-*)`，本模块只服务 JS 动画。
 *
 * 边界：不定义视觉，不改变 reduced-motion 行为；`MotionConfig` 会在
 * `prefers-reduced-motion` 或用户选择减少动态时自动停用 transform 类动画，
 * 本模块只负责正常态时长。
 *
 * 依赖方向：仅常量，无依赖；可被 components/ 与 features/ 导入。
 *
 * 关键不变量：数值与 `styles/tokens/primitives.css` 的 `--p-dur-*` 一致；
 * 不在组件里写 `0.24`/`0.3` 一类裸秒数。
 */

/** 动效时长（毫秒），对应 semantic `--dur-*`。 */
export const MOTION_MS = {
  /** 按压/选中反馈。 */
  instant: 90,
  /** 列表增删、按钮过渡。 */
  fast: 170,
  /** 淡入淡出、Toast。 */
  fade: 220,
  /** Sheet/Dialog 进出场。 */
  sheet: 280,
  /** 整页/大表面转场。 */
  slow: 420,
} as const;

/** 动效时长（秒），motion/react 的 `transition.duration` 使用秒。 */
export const MOTION_SECONDS = {
  instant: MOTION_MS.instant / 1000,
  fast: MOTION_MS.fast / 1000,
  fade: MOTION_MS.fade / 1000,
  sheet: MOTION_MS.sheet / 1000,
  slow: MOTION_MS.slow / 1000,
} as const;

/**
 * `--ease-out` 的四点曲线（motion/react 的 `ease` 数组形态）。
 *
 * @remarks 与 `--p-ease-out: cubic-bezier(0.22, 0.61, 0.36, 1)` 同值；只用于 JS 动画。
 */
export const EASE_OUT_POINTS = [0.22, 0.61, 0.36, 1] as const;
