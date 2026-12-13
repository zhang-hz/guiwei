// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";

import { UpdatePrompt } from "./UpdatePrompt";
import { publishAppUpdateReady } from "./update-signal";

const serviceWorkerMock = vi.hoisted(() => ({
  activateAppUpdate: vi.fn(() => true),
}));

vi.mock("./service-worker", () => ({
  activateAppUpdate: serviceWorkerMock.activateAppUpdate,
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.clearAllMocks();
  document.body.innerHTML = "";
});

describe("PWA 更新提示（UI-0006 / UI-0007）", () => {
  it("检测到新版本时展示提示；点击刷新进入「正在应用…」且按钮禁用", () => {
    render(<UpdatePrompt />);
    expect(screen.queryByTestId("app-update-prompt")).toBeNull();

    act(() => publishAppUpdateReady());

    const prompt = screen.getByTestId("app-update-prompt");
    expect(prompt.getAttribute("role")).toBe("status");
    expect(prompt.getAttribute("aria-live")).toBe("polite");
    expect(screen.getByText("有新版本，刷新后生效")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "刷新" }));

    const applying = screen.getByRole("button", { name: "正在应用…" });
    expect(applying).toHaveProperty("disabled", true);
    expect(serviceWorkerMock.activateAppUpdate).toHaveBeenCalledTimes(1);
  });

  it("激活超时后给出可读原因并保留「重试」入口", () => {
    vi.useFakeTimers();
    render(<UpdatePrompt />);
    act(() => publishAppUpdateReady());
    fireEvent.click(screen.getByRole("button", { name: "刷新" }));

    act(() => {
      vi.advanceTimersByTime(8_000);
    });

    expect(screen.getByTestId("app-update-error").textContent).toContain("更新没有响应");
    expect(screen.getByRole("button", { name: "重试" })).toBeTruthy();
  });

  it("「稍后」收起当前提示，后续新版本仍会再次提示", () => {
    render(<UpdatePrompt />);
    act(() => publishAppUpdateReady());
    fireEvent.click(screen.getByRole("button", { name: "稍后更新" }));
    expect(screen.queryByTestId("app-update-prompt")).toBeNull();

    act(() => publishAppUpdateReady());
    expect(screen.getByTestId("app-update-prompt")).toBeTruthy();
  });
});
