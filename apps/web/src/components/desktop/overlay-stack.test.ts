// @vitest-environment jsdom
/**
 * 桌面浮层栈单测：计数、幂等释放、订阅与 React hook 注册。
 *
 * 壳层键盘依赖该计数停用 J/K/Space/Enter/G/E；计数泄漏会让管理台键盘永久失效。
 */
import { describe, expect, it, vi } from "vitest";
import { renderHook } from "@testing-library/react";

import {
  getDesktopOverlayCount,
  hasOpenDesktopOverlay,
  pushDesktopOverlay,
  subscribeDesktopOverlay,
  useDesktopOverlay,
} from "./overlay-stack";

describe("桌面浮层栈", () => {
  it("入栈/出栈维护计数，幂等释放不重复减", () => {
    expect(hasOpenDesktopOverlay()).toBe(false);
    const release = pushDesktopOverlay();
    expect(getDesktopOverlayCount()).toBe(1);
    expect(hasOpenDesktopOverlay()).toBe(true);
    release();
    release();
    expect(getDesktopOverlayCount()).toBe(0);
    expect(hasOpenDesktopOverlay()).toBe(false);
  });

  it("多个浮层叠加：全部释放后才恢复可交互", () => {
    const releaseDialog = pushDesktopOverlay();
    const releasePalette = pushDesktopOverlay();
    expect(getDesktopOverlayCount()).toBe(2);
    releaseDialog();
    expect(hasOpenDesktopOverlay()).toBe(true);
    releasePalette();
    expect(hasOpenDesktopOverlay()).toBe(false);
  });

  it("订阅者在入栈/出栈时收到通知，取消订阅后不再收到", () => {
    const listener = vi.fn();
    const unsubscribe = subscribeDesktopOverlay(listener);
    const release = pushDesktopOverlay();
    expect(listener).toHaveBeenCalledTimes(1);
    release();
    expect(listener).toHaveBeenCalledTimes(2);
    unsubscribe();
    const releaseAgain = pushDesktopOverlay();
    expect(listener).toHaveBeenCalledTimes(2);
    releaseAgain();
  });

  it("useDesktopOverlay 随 active 切换自动注册/释放", () => {
    const { rerender } = renderHook(
      ({ active }: { active: boolean }) => useDesktopOverlay(active),
      { initialProps: { active: false } },
    );
    expect(hasOpenDesktopOverlay()).toBe(false);

    rerender({ active: true });
    expect(hasOpenDesktopOverlay()).toBe(true);

    rerender({ active: false });
    expect(hasOpenDesktopOverlay()).toBe(false);
  });
});
