// @vitest-environment jsdom
/**
 * Inspector 焦点契约：覆盖式抽屉（<1280）打开时接管焦点/循环/归还并登记浮层栈；
 * 常驻列（≥1280）不抢焦点，J/K 仍可继续切行（设计 06 §5.3）。
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { DesktopInspector } from "./Inspector";
import { getDesktopOverlayCount } from "./overlay-stack";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** 替换 window.matchMedia，返回设置函数以便逐用例切换抽屉/常驻。 */
function stubMatchMedia(matches: boolean): void {
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    writable: true,
    value: vi.fn().mockImplementation(() => ({
      matches,
      media: "(max-width: 1279px)",
      onchange: null,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      addListener: () => undefined,
      removeListener: () => undefined,
      dispatchEvent: () => false,
    })),
  });
}

function createSlot(): HTMLElement {
  const slot = document.createElement("div");
  slot.setAttribute("data-admin-inspector-slot", "");
  document.body.appendChild(slot);
  return slot;
}

function Harness({ open }: { open: boolean }) {
  return (
    <>
      <button type="button">触发按钮</button>
      <DesktopInspector open={open} title="物品详情" onClose={() => undefined}>
        <p>内容</p>
      </DesktopInspector>
    </>
  );
}

afterEach(() => {
  cleanup();
  document.querySelector("[data-admin-inspector-slot]")?.remove();
  delete (window as { matchMedia?: unknown }).matchMedia;
  expect(getDesktopOverlayCount()).toBe(0);
});

describe("Inspector 焦点", () => {
  it("覆盖抽屉（<1280）：焦点进入、Tab 循环、关闭归还并登记浮层栈", async () => {
    stubMatchMedia(true);
    const slot = createSlot();
    const user = userEvent.setup();
    const { rerender } = render(<Harness open={false} />);
    const trigger = screen.getByRole("button", { name: "触发按钮" });
    trigger.focus();

    rerender(<Harness open />);
    const inspector = await screen.findByTestId("admin-inspector");
    expect(slot.contains(inspector)).toBe(true);
    // 抽屉打开：焦点进入面板（关闭按钮），浮层栈 +1。
    await waitFor(() => expect(inspector.contains(document.activeElement)).toBe(true));
    expect(getDesktopOverlayCount()).toBe(1);

    // Tab 在抽屉内循环：只有关闭按钮一个可聚焦元素时不会逃到背景。
    await user.tab();
    expect(inspector.contains(document.activeElement)).toBe(true);

    // 关闭：焦点归还触发按钮，浮层栈归零。
    rerender(<Harness open={false} />);
    await waitFor(() => expect(document.activeElement).toBe(trigger));
    expect(getDesktopOverlayCount()).toBe(0);
  });

  it("常驻列（≥1280）：不抢焦点、不登记浮层栈（J/K 仍可导航）", async () => {
    stubMatchMedia(false);
    createSlot();
    const { rerender } = render(<Harness open={false} />);
    const trigger = screen.getByRole("button", { name: "触发按钮" });
    trigger.focus();

    rerender(<Harness open />);
    await screen.findByTestId("admin-inspector");
    expect(document.activeElement).toBe(trigger);
    expect(getDesktopOverlayCount()).toBe(0);
  });
});
