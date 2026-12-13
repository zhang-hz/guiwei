/**
 * 找物分镜（`?focus=`）的时序与动态策略。
 *
 * 设计规格（`04-interaction-spec.md` §2.4）：0–900ms 相机轻移与柜门/抽屉开启，
 * 900–1300ms 格位脉冲，1300ms 显示「找到啦」HUD；减少动态或截图模式（`?still=1`）
 * 直接定位、无飞行/脉冲，HUD 立即出现。
 *
 * 这里只表达「何时/是否」的纯规则，计时器与渲染由页面 hook / 3D 组件消费。
 */
/** 找物 HUD 在常规动画下的出现延迟（毫秒）。 */
export const FOCUS_HUD_DELAY_MS = 1300;

/** 相机运动模式：静态定位或阻尼飞行。 */
export type FocusMotionMode = "instant" | "animated";

/** 根据截图模式与系统偏好决定相机/脉冲/HUD 的行为。 */
export function focusMotionMode(input: {
  still: boolean;
  reducedMotion: boolean;
}): FocusMotionMode {
  return input.still || input.reducedMotion ? "instant" : "animated";
}

/**
 * 找物 HUD 的出现延迟。
 *
 * - 没有找物目标：0（不渲染 HUD）；
 * - 静态模式：0（无分镜等待）；
 * - 常规：{@link FOCUS_HUD_DELAY_MS}。
 */
export function focusHudDelayMs(input: {
  focusItemId: string | null;
  still: boolean;
  reducedMotion: boolean;
}): number {
  if (!input.focusItemId) return 0;
  return focusMotionMode(input) === "instant" ? 0 : FOCUS_HUD_DELAY_MS;
}

/** 3D 格位描边是否脉冲：仅常规动画下脉冲。 */
export function shouldPulseFocus(input: {
  still: boolean;
  reducedMotion: boolean;
}): boolean {
  return focusMotionMode(input) === "animated";
}
