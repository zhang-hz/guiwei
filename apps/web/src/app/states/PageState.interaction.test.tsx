// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { PageState } from "./PageState";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
});

describe("页面七态交互", () => {
  it("empty 态：事实句 + 一个可点击行动", async () => {
    const user = userEvent.setup();
    const onAction = vi.fn();
    render(
      <PageState
        state="empty"
        title="还没有收纳盒"
        description="创建第一个收纳盒，把散件分层放好。"
        actionLabel="新建收纳盒"
        onAction={onAction}
      />,
    );
    expect(screen.getByText("还没有收纳盒")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "新建收纳盒" }));
    expect(onAction).toHaveBeenCalledTimes(1);
  });

  it("offline-readonly：提示细条 + 缓存内容仍在 + 可选重试动作（REQ-1171）", async () => {
    const user = userEvent.setup();
    const onRetry = vi.fn();
    render(
      <PageState
        state="offline-readonly"
        title="当前离线 · 只读"
        description="网络恢复后会自动继续。"
        actionLabel="重试联网"
        onAction={onRetry}
      >
        <div data-testid="cached">缓存内容</div>
      </PageState>,
    );
    const banner = screen.getByRole("status");
    expect(banner.textContent).toContain("当前离线 · 只读");
    expect(screen.getByTestId("cached")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "重试联网" }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("conflict：两个动作都可点击（重新加载 / 保留并重做，REQ-0788/1362/1462）", async () => {
    const user = userEvent.setup();
    const reload = vi.fn();
    const redo = vi.fn();
    render(
      <PageState
        state="conflict"
        onAction={reload}
        onSecondaryAction={redo}
      />,
    );
    expect(screen.getByText("家人刚修改过")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "重新加载" }));
    await user.click(screen.getByRole("button", { name: "保留并重做" }));
    expect(reload).toHaveBeenCalledTimes(1);
    expect(redo).toHaveBeenCalledTimes(1);
  });

  it("permission-denied 说明所需角色并提供返回", async () => {
    const user = userEvent.setup();
    const onBack = vi.fn();
    render(
      <PageState state="permission-denied" requiredPermission="admin" onAction={onBack} />,
    );
    expect(screen.getByText("需要管理员权限才能访问这个页面。")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "返回" }));
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it("loading 标记 busy 并渲染骨架，ready 不渲染状态面板", () => {
    const { rerender } = render(<PageState state="loading" />);
    expect(screen.getByRole("status").getAttribute("aria-busy")).toBe("true");

    rerender(
      <PageState state="ready">
        <main>内容</main>
      </PageState>,
    );
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.getByText("内容")).toBeTruthy();
  });
});
