// @vitest-environment jsdom
import { act } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { renderHook } from "@testing-library/react";

import { useApp } from "../../store";
import {
  applyLaunchAppearance,
  useAppearancePreferences,
  useAppliedAppearance,
} from "./appearance-bridge";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => {
  act(() =>
    useApp.setState({ mood: "porcelain", glassLevel: "full", reduceMotion: false, contrast: "standard" }),
  );
  window.localStorage.clear();
  delete document.documentElement.dataset.still;
  delete document.documentElement.dataset.mood;
  delete document.documentElement.dataset.glass;
  delete document.documentElement.dataset.contrast;
});

describe("外观启动参数（含减少动态，REQ-0876）", () => {
  it("still=1 关闭动效并标记根节点，供截图/视觉回归使用", () => {
    applyLaunchAppearance(new URLSearchParams("still=1"));
    expect(useApp.getState().reduceMotion).toBe(true);
    expect(document.documentElement.dataset.still).toBe("1");
  });

  it("合法主题与玻璃档生效，非法值忽略", () => {
    applyLaunchAppearance(new URLSearchParams("mood=dusk&glass=opaque"));
    expect(useApp.getState().mood).toBe("dusk");
    expect(useApp.getState().glassLevel).toBe("opaque");

    applyLaunchAppearance(new URLSearchParams("mood=neon&glass=mirror"));
    expect(useApp.getState().mood).toBe("dusk");
    expect(useApp.getState().glassLevel).toBe("opaque");
  });

  it("偏好快照来自 store，设置变化后壳层可即时重渲染", () => {
    act(() => useApp.setState({ mood: "studio", glassLevel: "reduced", reduceMotion: true }));
    const { result } = renderHook(() => useAppearancePreferences());
    expect(result.current).toEqual({
      mood: "studio",
      glassLevel: "reduced",
      reduceMotion: true,
      contrast: "standard",
    });
  });

  it("外观属性写到根节点 data-mood / data-glass，不重建样式表", () => {
    renderHook(() =>
      useAppliedAppearance({
        mood: "dusk",
        glassLevel: "reduced",
        reduceMotion: false,
        contrast: "standard",
      }),
    );
    expect(document.documentElement.dataset.mood).toBe("dusk");
    expect(document.documentElement.dataset.glass).toBe("reduced");
    expect(document.documentElement.dataset.contrast).toBe("standard");
  });

  it("对比度档写入 data-contrast，standard 不产生额外样式分支", () => {
    applyLaunchAppearance(new URLSearchParams("contrast=enhanced"));
    expect(useApp.getState().contrast).toBe("enhanced");
    expect(document.documentElement.dataset.contrast).toBe("enhanced");

    renderHook(() =>
      useAppliedAppearance({
        mood: "porcelain",
        glassLevel: "full",
        reduceMotion: false,
        contrast: "enhanced",
      }),
    );
    expect(document.documentElement.dataset.contrast).toBe("enhanced");
  });
});

