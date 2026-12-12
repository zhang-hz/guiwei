/**
 * 下拉刷新容器（触摸手势）。
 *
 * 权威依据：`05-system-flows.md` §9.2「Tab 页与主要列表页可下拉刷新；刷新失败保留旧内容」。
 *
 * 行为边界：
 * - 只在滚动容器顶部（`scrollTop <= 0`）开始识别手势，避免与列表滚动冲突；
 * - 位移先做阻尼与上限裁剪，超过阈值后松手才触发；未达阈值松手回弹；
 * - 刷新失败只结束手势并保留 children（旧内容），失败提示由 `SyncIndicator` 依据
 *   查询错误态展示，本组件不卸载内容、不清空数据；
 * - 触摸事件用原生监听注册：React 的 root 监听对 touchmove 是 passive，
 *   无法在拉动时 `preventDefault` 阻止回弹/页面滚动。
 */
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type HTMLAttributes,
  type ReactNode,
} from "react";

import "../styles/pull-refresh.css";

/** 触发刷新所需的下拉距离（CSS 像素）。 */
export const PULL_THRESHOLD = 72;
/** 下拉指示区的最大位移；超过后继续拉不增加距离。 */
export const PULL_MAX_DISTANCE = 112;
/** 阻尼系数：让下拉距离小于手指位移，避免长列表被拉出屏幕。 */
export const PULL_RESISTANCE = 0.55;

/** 下拉手势态；`refreshing` 期间忽略新手势。 */
export type PullPhase = "idle" | "pulling" | "ready" | "refreshing";

export interface PullGestureState {
  phase: PullPhase;
  /** 已换算阻尼后的位移（px），idle 为 0。 */
  distance: number;
}

export const IDLE_PULL_STATE: PullGestureState = { phase: "idle", distance: 0 };

/** 手指位移 → 阻尼后的下拉距离；负值/非法值回 0。 */
export function pullDistanceFor(deltaY: number): number {
  if (!Number.isFinite(deltaY) || deltaY <= 0) return 0;
  return Math.min(PULL_MAX_DISTANCE, deltaY * PULL_RESISTANCE);
}

/** 手指位移 → 手势态；达到阈值即进入 `ready`（松手可刷新）。 */
export function pullStateForDelta(deltaY: number, threshold = PULL_THRESHOLD): PullGestureState {
  const distance = pullDistanceFor(deltaY);
  if (distance <= 0) return IDLE_PULL_STATE;
  return { phase: distance >= threshold ? "ready" : "pulling", distance };
}

/** 松手裁决：只有 `ready` 触发刷新，其余状态回弹到 idle。 */
export function releasePull(
  state: PullGestureState,
  threshold = PULL_THRESHOLD,
): { state: PullGestureState; trigger: boolean } {
  if (state.phase !== "ready") return { state: IDLE_PULL_STATE, trigger: false };
  return {
    state: { phase: "refreshing", distance: Math.max(state.distance, threshold) },
    trigger: true,
  };
}

/** 下拉指示文案；idle 不渲染指示区。 */
export function pullHintText(phase: PullPhase): string | null {
  switch (phase) {
    case "pulling":
      return "下拉刷新";
    case "ready":
      return "松开刷新";
    case "refreshing":
      return "正在同步…";
    default:
      return null;
  }
}

/**
 * 执行刷新并吞掉异常：失败只返回 false，调用方保留旧内容。
 * 不用 try/catch 包住渲染，避免刷新异常冒泡成整页错误。
 */
export async function runPullRefresh(
  onRefresh: () => Promise<unknown> | unknown,
): Promise<boolean> {
  try {
    await onRefresh();
    return true;
  } catch {
    return false;
  }
}

export interface PullToRefreshProps extends HTMLAttributes<HTMLDivElement> {
  /** 刷新动作；失败可 reject，组件会保留现有内容。 */
  onRefresh: () => Promise<unknown> | unknown;
  /** 禁用下拉（例如只读预览或正在提交时）。 */
  disabled?: boolean;
  children: ReactNode;
}

/**
 * 下拉刷新容器。调用方把页面根节点（通常带 `.screen` 类）作为 className 传入，
 * 组件同时充当滚动容器与手势边界。
 */
export function PullToRefresh({
  onRefresh,
  disabled = false,
  children,
  className = "",
  ...rest
}: PullToRefreshProps) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const startYRef = useRef<number | null>(null);
  const refreshingRef = useRef(false);
  const gestureRef = useRef<PullGestureState>(IDLE_PULL_STATE);
  const refreshRef = useRef(onRefresh);
  const [gesture, setGesture] = useState<PullGestureState>(IDLE_PULL_STATE);

  // 用 effect 同步最新回调，避免在渲染期写 ref；手势监听只注册一次。
  useEffect(() => {
    refreshRef.current = onRefresh;
  }, [onRefresh]);

  const updateGesture = useCallback((next: PullGestureState) => {
    gestureRef.current = next;
    setGesture(next);
  }, []);

  const finishRefresh = useCallback(async () => {
    if (refreshingRef.current) return;
    refreshingRef.current = true;
    updateGesture({ phase: "refreshing", distance: PULL_THRESHOLD });
    await runPullRefresh(refreshRef.current);
    refreshingRef.current = false;
    updateGesture(IDLE_PULL_STATE);
  }, [updateGesture]);

  useEffect(() => {
    const element = rootRef.current;
    if (!element || disabled) return;

    const onTouchStart = (event: TouchEvent) => {
      if (event.touches.length > 1 || refreshingRef.current) {
        startYRef.current = null;
        return;
      }
      if (element.scrollTop > 0) {
        startYRef.current = null;
        return;
      }
      startYRef.current = event.touches[0]?.clientY ?? null;
    };

    const onTouchMove = (event: TouchEvent) => {
      if (startYRef.current === null || refreshingRef.current) return;
      if (event.touches.length !== 1) {
        startYRef.current = null;
        updateGesture(IDLE_PULL_STATE);
        return;
      }
      const deltaY = (event.touches[0]?.clientY ?? 0) - startYRef.current;
      if (deltaY <= 0) {
        updateGesture(IDLE_PULL_STATE);
        return;
      }
      // 列表已经滚动过：本次手势交给原生滚动，不再视为下拉刷新。
      if (element.scrollTop > 0) {
        startYRef.current = null;
        updateGesture(IDLE_PULL_STATE);
        return;
      }
      const next = pullStateForDelta(deltaY);
      if (next.distance > 0 && event.cancelable) event.preventDefault();
      if (
        next.phase !== gestureRef.current.phase ||
        Math.abs(next.distance - gestureRef.current.distance) >= 1
      ) {
        updateGesture(next);
      }
    };

    const onTouchEnd = () => {
      if (startYRef.current === null && !refreshingRef.current) {
        updateGesture(IDLE_PULL_STATE);
        return;
      }
      startYRef.current = null;
      const released = releasePull(gestureRef.current);
      if (released.trigger) {
        // finishRefresh 自己维护 refreshing 态，这里先同步手势态避免闪回 idle。
        updateGesture(released.state);
        void finishRefresh();
      } else if (!refreshingRef.current) {
        updateGesture(IDLE_PULL_STATE);
      }
    };

    const onTouchCancel = () => {
      startYRef.current = null;
      if (!refreshingRef.current) updateGesture(IDLE_PULL_STATE);
    };

    element.addEventListener("touchstart", onTouchStart, { passive: true });
    element.addEventListener("touchmove", onTouchMove, { passive: false });
    element.addEventListener("touchend", onTouchEnd);
    element.addEventListener("touchcancel", onTouchCancel);
    return () => {
      element.removeEventListener("touchstart", onTouchStart);
      element.removeEventListener("touchmove", onTouchMove);
      element.removeEventListener("touchend", onTouchEnd);
      element.removeEventListener("touchcancel", onTouchCancel);
    };
  }, [disabled, finishRefresh, updateGesture]);

  const hint = pullHintText(gesture.phase);

  return (
    <div
      ref={rootRef}
      className={`pull-refresh ${className}`.trim()}
      data-pull-phase={gesture.phase}
      {...rest}
    >
      <div
        className="pull-refresh__indicator"
        style={{ height: gesture.distance > 0 ? Math.min(gesture.distance, 44) : 0 }}
        data-testid="pull-refresh-indicator"
        aria-live="polite"
        role="status"
      >
        {hint && (
          <>
            <span className={`pull-refresh__spinner ${gesture.phase === "refreshing" ? "is-spinning" : ""}`} />
            <span>{hint}</span>
          </>
        )}
      </div>
      {children}
    </div>
  );
}
