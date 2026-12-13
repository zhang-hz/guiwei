import { describe, expect, it } from "vitest";

import {
  FOCUS_HUD_DELAY_MS,
  focusHudDelayMs,
  focusMotionMode,
  shouldPulseFocus,
} from "./focus";

describe("找物分镜时序与减少动态", () => {
  it("常规动画下 HUD 在 1300ms 后出现，相机飞行且格位脉冲", () => {
    const input = { focusItemId: "item-1", still: false, reducedMotion: false };
    expect(focusHudDelayMs(input)).toBe(1300);
    expect(FOCUS_HUD_DELAY_MS).toBe(1300);
    expect(focusMotionMode(input)).toBe("animated");
    expect(shouldPulseFocus(input)).toBe(true);
  });

  it("prefers-reduced-motion 下直接定位、无脉冲、HUD 立即出现", () => {
    const input = { focusItemId: "item-1", still: false, reducedMotion: true };
    expect(focusHudDelayMs(input)).toBe(0);
    expect(focusMotionMode(input)).toBe("instant");
    expect(shouldPulseFocus(input)).toBe(false);
  });

  it("截图模式 ?still=1 与减少动态等价", () => {
    const input = { focusItemId: "item-1", still: true, reducedMotion: false };
    expect(focusHudDelayMs(input)).toBe(0);
    expect(focusMotionMode(input)).toBe("instant");
  });

  it("没有找物目标时不等待 HUD", () => {
    expect(focusHudDelayMs({ focusItemId: null, still: false, reducedMotion: false })).toBe(0);
  });
});
