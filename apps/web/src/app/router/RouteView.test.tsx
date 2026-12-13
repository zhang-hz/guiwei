// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";

/**
 * 转场层的 Suspense 契约测试。
 *
 * 用可控的 deferred chunk 替换路由装配，验证两件事：
 * 1. 首次加载（没有上一屏）显示中性骨架，且不出现「正在加载/正在准备」整页加载文案；
 * 2. chunk 未就绪期间的导航由 React Router 的 transition 挂起，上一屏保持可见，
 *    不会闪骨架；chunk 就绪后才切到新页面。
 *
 * 两个场景各用一个独立的 lazy 组件：React.lazy 会按组件缓存加载结果，
 * 共用同一个组件会让第二个场景直接命中已解析的 chunk，无法复现挂起。
 */
const lazyChunks = vi.hoisted(() => ({
  first: { resolve: null as null | (() => void) },
  retained: { resolve: null as null | (() => void) },
  reset() {
    this.first.resolve = null;
    this.retained.resolve = null;
  },
}));

vi.mock("./routes", async () => {
  const React = await import("react");
  const { Route, useNavigate } = await import("react-router-dom");

  /** 首次渲染时挂起，直到测试调用 resolve：模拟未进缓存的页面 chunk。 */
  function deferredLazy(slot: { resolve: null | (() => void) }, text: string) {
    return React.lazy(
      () =>
        new Promise<{ default: React.ComponentType }>((resolve) => {
          slot.resolve = () => resolve({ default: () => React.createElement("div", null, text) });
        }),
    );
  }

  const FirstLazy = deferredLazy(lazyChunks.first, "懒页面内容");
  const RetainedLazy = deferredLazy(lazyChunks.retained, "保留后进入的页面");

  function HomeProbe() {
    const navigate = useNavigate();
    return React.createElement(
      "div",
      null,
      React.createElement("span", null, "首页内容"),
      React.createElement("button", { type: "button", onClick: () => navigate("/lazy") }, "去懒页面"),
      React.createElement(
        "button",
        { type: "button", onClick: () => navigate("/retained") },
        "去保留页面",
      ),
    );
  }

  return {
    deviceRoutes: () => [
      React.createElement(Route, { key: "home", path: "/", element: React.createElement(HomeProbe) }),
      React.createElement(Route, { key: "lazy", path: "/lazy", element: React.createElement(FirstLazy) }),
      React.createElement(Route, {
        key: "retained",
        path: "/retained",
        element: React.createElement(RetainedLazy),
      }),
    ],
  };
});

import { RouteView } from "./RouteView";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
  lazyChunks.reset();
});

describe("路由转场层 Suspense", () => {
  it("首次加载显示中性骨架，且不出现整页加载文案", async () => {
    render(
      <MemoryRouter initialEntries={["/lazy"]}>
        <RouteView />
      </MemoryRouter>,
    );

    expect(screen.getByTestId("route-view-skeleton")).toBeTruthy();
    expect(document.body.textContent ?? "").not.toMatch(/正在加载|正在准备/);
    expect(lazyChunks.first.resolve).not.toBeNull();

    await act(async () => {
      lazyChunks.first.resolve?.();
    });
    expect(await screen.findByText("懒页面内容")).toBeTruthy();
    expect(screen.queryByTestId("route-view-skeleton")).toBeNull();
  });

  it("chunk 未就绪时保留上一屏，不闪骨架、不出现加载文案", async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={["/"]}>
        <RouteView />
      </MemoryRouter>,
    );
    expect(screen.getByText("首页内容")).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "去保留页面" }));
    // 新页面开始按需加载（lazy factory 被调用）并挂起在 transition 中。
    await waitFor(() => expect(lazyChunks.retained.resolve).not.toBeNull());

    expect(screen.getByText("首页内容")).toBeTruthy();
    expect(screen.queryByTestId("route-view-skeleton")).toBeNull();
    expect(document.body.textContent ?? "").not.toMatch(/正在加载|正在准备/);

    await act(async () => {
      lazyChunks.retained.resolve?.();
    });
    expect(await screen.findByText("保留后进入的页面")).toBeTruthy();
  });
});
