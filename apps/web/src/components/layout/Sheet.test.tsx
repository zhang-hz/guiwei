// @vitest-environment jsdom
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { Sheet } from "./Sheet";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
});

function Harness({ onAction }: { onAction?: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="app">
      <button onClick={() => setOpen(true)}>打开浮层</button>
      <Sheet open={open} onClose={() => setOpen(false)} title="移动到" subtitle="客厅">
        <button onClick={onAction}>动作一</button>
        <button>动作二</button>
      </Sheet>
    </div>
  );
}

describe("Sheet 键盘与焦点", () => {
  it("打开后焦点进入浮层，并标记 dialog/aria-modal 与标题说明", async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const trigger = screen.getByRole("button", { name: "打开浮层" });
    trigger.focus();
    await user.click(trigger);

    const dialog = await screen.findByRole("dialog");
    expect(dialog.getAttribute("aria-modal")).toBe("true");
    expect(dialog.getAttribute("aria-labelledby")).toBeTruthy();
    expect(dialog.getAttribute("aria-describedby")).toBeTruthy();
    await waitFor(() =>
      expect(document.activeElement?.getAttribute("aria-label")).toBe("关闭"),
    );
  });

  it("Tab / Shift+Tab 在浮层内循环（焦点陷阱）", async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.click(screen.getByRole("button", { name: "打开浮层" }));
    const dialog = await screen.findByRole("dialog");

    const focusables = withinDialog(dialog);
    focusables[focusables.length - 1].focus();
    await user.tab();
    expect(document.activeElement).toBe(focusables[0]);

    focusables[0].focus();
    await user.tab({ shift: true });
    expect(document.activeElement).toBe(focusables[focusables.length - 1]);
  });

  it("Esc 关闭浮层并把焦点还给触发按钮", async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const trigger = screen.getByRole("button", { name: "打开浮层" });
    await user.click(trigger);
    await screen.findByRole("dialog");

    await user.keyboard("{Escape}");

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(document.activeElement).toBe(trigger);
  });

  it("Enter 激活浮层内获得焦点的动作；关闭按钮可点击", async () => {
    const user = userEvent.setup();
    const onAction = vi.fn();
    render(<Harness onAction={onAction} />);
    await user.click(screen.getByRole("button", { name: "打开浮层" }));
    await screen.findByRole("dialog");

    screen.getByRole("button", { name: "动作一" }).focus();
    await user.keyboard("{Enter}");
    expect(onAction).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole("button", { name: "关闭" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("footer 槽位在滚动区外、与内容同一面板；flush 变体只收紧留白", async () => {
    render(
      <div className="app">
        <Sheet
          open
          onClose={() => undefined}
          title="选择位置"
          footer={<button type="button">确认选择</button>}
          footerVariant="flush"
        >
          <button type="button">位置一</button>
        </Sheet>
      </div>,
    );
    const dialog = await screen.findByRole("dialog");
    const foot = dialog.querySelector(".sheet__foot");
    expect(foot?.classList.contains("sheet__foot--flush")).toBe(true);
    // 页脚移出滚动区：作为滚动 body 的兄弟节点，内容滚动时操作区始终可见。
    expect(foot?.closest(".sheet__body")).toBeNull();
    expect(foot?.closest(".sheet")).toBe(dialog);
    expect(foot?.querySelector("button")?.textContent).toBe("确认选择");
    expect(dialog.innerHTML).not.toContain("placement-sheet__foot");
  });
});

/** 浮层内可聚焦控件：与实现同序（关闭按钮在最前）。 */
function withinDialog(dialog: HTMLElement): HTMLElement[] {
  return Array.from(
    dialog.querySelectorAll<HTMLElement>(
      "a[href], button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex='-1'])",
    ),
  );
}
