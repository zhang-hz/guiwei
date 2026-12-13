// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";

import { PlatformProvider } from "../../platform/PlatformContext";
import { RouteErrorBoundary } from "./RouteErrorBoundary";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let shouldThrow = true;

function UnstablePage() {
  if (shouldThrow) throw new Error("渲染失败：测试注入");
  return <div data-testid="recovered">页面恢复</div>;
}

function PathProbe() {
  const location = useLocation();
  return <div data-testid="path">{location.pathname}</div>;
}

beforeEach(() => {
  shouldThrow = true;
  // 错误边界会把异常打到 console.error；测试中抑制输出但仍可断言调用。
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  document.body.innerHTML = "";
});

function renderBoundary() {
  return render(
    <MemoryRouter initialEntries={["/items/item-1"]}>
      <PlatformProvider kind="iphone">
        <RouteErrorBoundary routeTitle="物品详情">
          <UnstablePage />
        </RouteErrorBoundary>
        <PathProbe />
        <Routes>
          <Route path="*" element={null} />
        </Routes>
      </PlatformProvider>
    </MemoryRouter>,
  );
}

describe("路由级错误边界（REQ-0233）", () => {
  it("页面渲染异常时给出可读错误与两条退路，不白屏", () => {
    renderBoundary();
    expect(screen.getByText("「物品详情」没有加载出来")).toBeTruthy();
    expect(screen.getByText("页面遇到意外错误，可以重试或回到首页。")).toBeTruthy();
    expect(screen.getByRole("button", { name: "重试" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "返回首页" })).toBeTruthy();
  });

  it("重试重建子树：瞬时异常恢复后渲染真实内容", async () => {
    const user = userEvent.setup();
    renderBoundary();
    shouldThrow = false;
    await user.click(screen.getByRole("button", { name: "重试" }));
    await waitFor(() => expect(screen.getByTestId("recovered")).toBeTruthy());
  });

  it("返回首页走平台导航，离开错误页", async () => {
    const user = userEvent.setup();
    renderBoundary();
    await user.click(screen.getByRole("button", { name: "返回首页" }));
    await waitFor(() => expect(screen.getByTestId("path").textContent).toBe("/"));
  });

  it("错误详情不进入界面：只展示可读标题，不泄漏堆栈", () => {
    renderBoundary();
    expect(document.body.textContent).not.toContain("渲染失败：测试注入");
  });
});
