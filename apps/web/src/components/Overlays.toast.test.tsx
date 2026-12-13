// @vitest-environment jsdom
import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

import { useApp } from "../store";
import { Toast } from "./Overlays";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  act(() => useApp.getState().clearToast());
  document.body.innerHTML = "";
});

describe("成功操作 Toast", () => {
  it("作为状态消息播报（role=status / aria-live），2.6s 后自动消失", () => {
    vi.useFakeTimers();
    render(<Toast />);
    expect(screen.queryByRole("status")).toBeNull();

    act(() => useApp.getState().showToast("已保存"));

    const toast = screen.getByRole("status");
    expect(toast.textContent).toContain("已保存");
    expect(toast.getAttribute("aria-live")).toBe("polite");

    act(() => {
      vi.advanceTimersByTime(2_600);
    });
    // 状态槽位已清空；DOM 由退出动画完成移除，不把动画时长当业务语义断言。
    expect(useApp.getState().toast).toBeNull();
  });

  it("新提示替换上一条：store 只保留一个状态槽，最新文案可见", () => {
    render(<Toast />);
    act(() => useApp.getState().showToast("已移动"));
    act(() => useApp.getState().showToast("已收藏"));
    expect(useApp.getState().toast?.text).toBe("已收藏");
    expect(screen.getByText("已收藏")).toBeTruthy();
  });
});
