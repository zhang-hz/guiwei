// @vitest-environment jsdom
/**
 * ConfirmDialog / ConfirmFlow 确认流程契约。
 *
 * 覆盖：标题/后果说明、取消与确认回调、受控 pending 防重复、错误内联不关闭、
 * ConfirmFlow 的开关状态机。桌面确认层显式传 surface="dialog"（jsdom 无视口媒体查询）。
 */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ConfirmDialog } from "../layout/ConfirmDialog";
import { ConfirmFlow, useConfirmFlow } from "./ConfirmFlow";

afterEach(cleanup);

function renderConfirm(props: Partial<Parameters<typeof ConfirmDialog>[0]> = {}) {
  const onConfirm = vi.fn();
  const onCancel = vi.fn();
  render(
    <ConfirmDialog
      open
      title="删除这个收纳盒？"
      description="里面的 12 件物品会移到待归位，不会丢失。"
      confirmLabel="删除收纳盒"
      tone="danger"
      surface="dialog"
      onConfirm={onConfirm}
      onCancel={onCancel}
      testId="confirm"
      {...props}
    />,
  );
  return { onConfirm, onCancel };
}

describe("ConfirmDialog", () => {
  it("标题=动词+对象，正文写后果与可逆性", () => {
    renderConfirm();
    expect(screen.getByText("删除这个收纳盒？")).toBeTruthy();
    expect(screen.getByText("里面的 12 件物品会移到待归位，不会丢失。")).toBeTruthy();
  });

  it("确认/取消分别触发回调，确认按钮使用动词文案", () => {
    const { onConfirm, onCancel } = renderConfirm();
    fireEvent.click(screen.getByRole("button", { name: "取消" }));
    expect(onCancel).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "删除收纳盒" }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it("受控 pending：所有关闭路径不可用，确认按钮 aria-busy", () => {
    const { onConfirm, onCancel } = renderConfirm({ pending: true });
    const confirm = screen.getByTestId("confirm-confirm");
    expect(confirm.getAttribute("aria-busy")).toBe("true");
    fireEvent.click(confirm);
    fireEvent.click(screen.getByTestId("confirm-cancel"));
    expect(onConfirm).not.toHaveBeenCalled();
    expect(onCancel).not.toHaveBeenCalled();
  });

  it("失败时内联展示错误且不关闭（层的关闭只能由调用方 open 控制）", () => {
    renderConfirm({ error: "这次删除没有完成，可以重试。" });
    expect(screen.getByTestId("confirm-error").textContent).toContain("这次删除没有完成");
    // 传了错误仍保持打开：确认按钮仍可重试。
    expect(screen.getByTestId("confirm-confirm")).toBeTruthy();
  });

  it("异步 onConfirm 期间自动 pending，rejection 后展示兜底错误", async () => {
    const onConfirm = vi.fn(() => Promise.reject(new Error("network")));
    renderConfirm({ onConfirm });
    fireEvent.click(screen.getByTestId("confirm-confirm"));
    expect(await screen.findByTestId("confirm-error")).toBeTruthy();
  });

  it("open=false 不渲染确认层", () => {
    const { container } = render(
      <ConfirmDialog
        open={false}
        title="删除这个收纳盒？"
        confirmLabel="删除收纳盒"
        surface="dialog"
        onConfirm={() => undefined}
        onCancel={() => undefined}
        testId="confirm"
      />,
    );
    expect(container.querySelector("[data-testid='confirm']")).toBeNull();
  });
});

describe("ConfirmFlow", () => {
  function Harness() {
    const flow = useConfirmFlow();
    return (
      <>
        <button type="button" onClick={flow.request}>
          打开确认
        </button>
        <ConfirmFlow
          open={flow.open}
          title="移除成员？"
          description="对方会立即失去访问权限。"
          confirmLabel="移除成员"
          surface="dialog"
          onConfirm={flow.close}
          onClose={flow.close}
          testId="flow"
        />
      </>
    );
  }

  it("打开后触发真实动作并关闭确认层", () => {
    render(<Harness />);
    expect(screen.queryByTestId("flow-confirm")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "打开确认" }));
    expect(screen.getByTestId("flow-confirm")).toBeTruthy();
    fireEvent.click(screen.getByTestId("flow-confirm"));
    expect(screen.queryByTestId("flow-confirm")).toBeNull();
  });
});
