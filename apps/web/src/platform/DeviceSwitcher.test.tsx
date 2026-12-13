// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";

import { DeviceSwitcher } from "./DeviceSwitcher";
import { PlatformProvider } from "./PlatformContext";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
  window.sessionStorage.clear();
});

function renderSwitcher(onSwitch = vi.fn()) {
  render(
    <MemoryRouter initialEntries={["/"]}>
      <PlatformProvider kind="desktop">
        <Routes>
          <Route
            path="/"
            element={<DeviceSwitcher device="iphone" onSwitch={onSwitch} />}
          />
          <Route path="/admin" element={<div data-testid="workspace">管理台</div>} />
        </Routes>
      </PlatformProvider>
    </MemoryRouter>,
  );
  return onSwitch;
}

describe("设备预览切换器（开发/演示入口）", () => {
  it("四个设备档都渲染，当前档位 aria-pressed", () => {
    renderSwitcher();
    expect(screen.getByRole("button", { name: "iPhone" }).getAttribute("aria-pressed")).toBe(
      "true",
    );
    for (const label of ["iPad 横屏", "iPad 竖屏", "PC 应用"]) {
      expect(screen.getByRole("button", { name: label }).getAttribute("aria-pressed")).toBe(
        "false",
      );
    }
  });

  it("点击设备档回调对应 DeviceKind", async () => {
    const user = userEvent.setup();
    const onSwitch = renderSwitcher();
    await user.click(screen.getByRole("button", { name: "iPad 横屏" }));
    expect(onSwitch).toHaveBeenCalledWith("ipad-landscape");
  });

  it("PC 管理台入口进入 /admin 并记住桌面档，避免跨壳层落回手机外框", async () => {
    const user = userEvent.setup();
    renderSwitcher();
    await user.click(screen.getByRole("button", { name: "PC 管理台" }));
    expect(screen.getByTestId("workspace")).toBeTruthy();
    expect(window.sessionStorage.getItem("guiwei.preview-device")).toBe("desktop");
  });
});
