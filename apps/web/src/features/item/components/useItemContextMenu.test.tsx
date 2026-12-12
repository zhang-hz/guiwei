// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook } from "@testing-library/react";

import { useItemContextMenu } from "./ItemContextMenu";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

/** 构造 hook 只读取坐标/指针类型的事件对象（不依赖真实 DOM 事件）。 */
function pointerEvent(overrides: Record<string, unknown> = {}) {
  return {
    pointerType: "touch",
    button: 0,
    clientX: 12,
    clientY: 24,
    ...overrides,
  } as never;
}

describe("长按/右键菜单触发", () => {
  it("长按 480ms 后在按下的坐标打开菜单", () => {
    vi.useFakeTimers();
    const { result } = renderHook(() => useItemContextMenu());

    act(() => {
      result.current.pointerHandlers.onPointerDown(pointerEvent());
      vi.advanceTimersByTime(479);
    });
    expect(result.current.position).toBeNull();

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(result.current.position).toEqual({ x: 12, y: 24 });
  });

  it("移动超过容差视为滚动，取消长按", () => {
    vi.useFakeTimers();
    const { result } = renderHook(() => useItemContextMenu());

    act(() => {
      result.current.pointerHandlers.onPointerDown(pointerEvent());
      result.current.pointerHandlers.onPointerMove(pointerEvent({ clientX: 40, clientY: 60 }));
      vi.advanceTimersByTime(500);
    });
    expect(result.current.position).toBeNull();
  });

  it("桌面右键直接打开，并能关闭", () => {
    const { result } = renderHook(() => useItemContextMenu());
    const preventDefault = vi.fn();

    act(() => {
      result.current.contextMenuHandler({
        preventDefault,
        clientX: 80,
        clientY: 120,
      } as never);
    });

    expect(preventDefault).toHaveBeenCalledTimes(1);
    expect(result.current.position).toEqual({ x: 80, y: 120 });

    act(() => result.current.close());
    expect(result.current.position).toBeNull();
  });
});
