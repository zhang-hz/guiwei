// @vitest-environment jsdom
/**
 * 快捷键帮助浮层焦点契约：打开后焦点进入面板、Tab 在面板内循环、关闭归还来源焦点，
 * 并验证浮层栈计数随打开/关闭正确增减（壳层据此停用行快捷键）。
 */
import { useState } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { ShortcutHelp } from "./ShortcutHelp";
import { getDesktopOverlayCount } from "./overlay-stack";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => {
  cleanup();
});

function Harness() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        打开帮助
      </button>
      <ShortcutHelp
        open={open}
        groups={[{ title: "全局", entries: [{ keys: ["Esc"], label: "关闭" }] }]}
        onClose={() => setOpen(false)}
      />
    </>
  );
}

describe("快捷键帮助焦点", () => {
  it("打开后焦点进入面板，Tab 不离开，关闭归还触发按钮并释放浮层栈", async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const trigger = screen.getByRole("button", { name: "打开帮助" });
    trigger.focus();
    await user.click(trigger);

    const panel = await screen.findByTestId("admin-shortcuts");
    await waitFor(() => expect(panel.contains(document.activeElement)).toBe(true));
    await waitFor(() => expect(getDesktopOverlayCount()).toBe(1));

    // 面板内只有关闭按钮一个可聚焦元素：Tab 必须留在面板内而不是落到背景。
    await user.tab();
    expect(panel.contains(document.activeElement)).toBe(true);

    await user.click(screen.getByTestId("admin-shortcuts-close"));
    await waitFor(() => expect(screen.queryByTestId("admin-shortcuts")).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(trigger));
    expect(getDesktopOverlayCount()).toBe(0);
  });
});
