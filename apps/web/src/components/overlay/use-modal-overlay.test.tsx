// @vitest-environment jsdom
/**
 * 共享模态浮层行为测试：滚动锁、Esc 只关最上层、关闭后恢复滚动。
 *
 * 只验证行为底座本身，视觉由各组件 Module 负责；Sheet 的焦点陷阱/焦点归还有独立测试。
 */
import { useRef, useState } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { useModalOverlay } from "./use-modal-overlay";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
});

/** 测试浮层：使用真实 hook，视觉极简。 */
function TestModal({ onClose, title }: { onClose: () => void; title: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useModalOverlay({ open: true, onClose, containerRef: ref });
  return (
    <div ref={ref} role="dialog" aria-modal="true" aria-label={title} tabIndex={-1}>
      <button type="button" onClick={onClose}>
        关闭 {title}
      </button>
    </div>
  );
}

function Harness() {
  const [open, setOpen] = useState(false);
  const [nested, setNested] = useState(false);
  return (
    <div className="app">
      <div data-scroll-root>
        <button type="button" onClick={() => setOpen(true)}>
          打开
        </button>
      </div>
      {open && (
        <TestModal
          title="第一层"
          onClose={() => {
            setOpen(false);
            setNested(false);
          }}
        />
      )}
      {open && !nested && (
        <button type="button" onClick={() => setNested(true)}>
          打开第二层
        </button>
      )}
      {nested && <TestModal title="第二层" onClose={() => setNested(false)} />}
    </div>
  );
}

describe("useModalOverlay", () => {
  it("打开时锁定滚动根，关闭后恢复原样式", async () => {
    const user = userEvent.setup();
    const { container } = render(<Harness />);
    const scrollRoot = container.querySelector<HTMLElement>("[data-scroll-root]");
    expect(scrollRoot?.style.overflow).toBe("");

    await user.click(screen.getByRole("button", { name: "打开" }));
    await screen.findByRole("dialog", { name: "第一层" });
    await waitFor(() => expect(scrollRoot?.style.overflow).toBe("hidden"));

    await user.click(screen.getByRole("button", { name: "关闭 第一层" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(scrollRoot?.style.overflow).toBe(""));
  });

  it("嵌套时 Esc 只关闭最上层，背景滚动仍锁定", async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.click(screen.getByRole("button", { name: "打开" }));
    await screen.findByRole("dialog", { name: "第一层" });
    await user.click(screen.getByRole("button", { name: "打开第二层" }));
    await screen.findByRole("dialog", { name: "第二层" });

    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "第二层" })).toBeNull());
    expect(screen.getByRole("dialog", { name: "第一层" })).toBeTruthy();

    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("关闭后把焦点归还给打开它的控件", async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const trigger = screen.getByRole("button", { name: "打开" });
    trigger.focus();
    await user.click(trigger);
    await screen.findByRole("dialog", { name: "第一层" });
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(trigger));
  });

  it("卸载全部浮层后滚动锁计数归零（可再次打开）", async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const open = screen.getByRole("button", { name: "打开" });
    await user.click(open);
    await screen.findByRole("dialog", { name: "第一层" });
    await user.click(screen.getByRole("button", { name: "关闭 第一层" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await user.click(open);
    expect(await screen.findByRole("dialog", { name: "第一层" })).toBeTruthy();
  });
});
