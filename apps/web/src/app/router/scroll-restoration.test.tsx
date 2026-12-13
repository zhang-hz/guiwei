// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Link, MemoryRouter, useLocation, useNavigationType, useNavigate } from "react-router-dom";

import {
  createRouteScrollMemory,
  findScrollContainer,
  resolveScrollRestoreMode,
  routeScrollMemory,
  scrollRouteKey,
  useRouteScrollRestoration,
} from "./scroll-restoration";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

beforeEach(() => {
  routeScrollMemory.clear();
  window.history.replaceState(null, "", "/");
});

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
});

describe("滚动位置记忆存储", () => {
  it("按路由键读写，负数归零，clear 清空", () => {
    const memory = createRouteScrollMemory();
    memory.write("/spaces", 240);
    expect(memory.read("/spaces")).toBe(240);
    expect(memory.read("/find")).toBe(0);

    memory.write("/spaces", -12);
    expect(memory.read("/spaces")).toBe(0);

    memory.clear();
    expect(memory.read("/spaces")).toBe(0);
  });

  it("滚动键包含查询串：不同筛选不串位置", () => {
    expect(scrollRouteKey("/find", "?q=书")).not.toBe(scrollRouteKey("/find", ""));
    expect(scrollRouteKey("/find", "?q=书")).toBe("/find?q=书");
  });

  it("只有 POP 恢复位置，PUSH/REPLACE 回顶", () => {
    expect(resolveScrollRestoreMode("POP")).toBe("restore");
    expect(resolveScrollRestoreMode("PUSH")).toBe("top");
    expect(resolveScrollRestoreMode("REPLACE")).toBe("top");
  });
});

/** 最小壳层替身：与 RouteView 相同的 data-route-key + data-scroll-root 结构。 */
function Harness() {
  const location = useLocation();
  const navigationType = useNavigationType();
  const navigate = useNavigate();
  useRouteScrollRestoration({
    routeKey: location.key,
    scrollKey: scrollRouteKey(location.pathname, location.search),
    mode: resolveScrollRestoreMode(navigationType),
  });

  return (
    <div className="route-layer" data-route-key={location.key}>
      <div className="screen">
        <div className="screen__body" data-scroll-root data-testid="scroll-root" tabIndex={-1}>
          <span data-testid="path">{location.pathname}</span>
          <Link to="/b">去 B</Link>
          <button onClick={() => navigate(-1)}>返回上一页</button>
        </div>
      </div>
    </div>
  );
}

describe("滚动容器定位", () => {
  it("优先 [data-scroll-root]，并为未迁移页面回退 .screen", () => {
    document.body.innerHTML = `
      <div data-route-key="scaffold">
        <div class="screen">
          <div class="screen__body" data-scroll-root id="body"></div>
        </div>
      </div>
      <div data-route-key="legacy"><div class="screen" id="legacy"></div></div>
    `;

    expect(findScrollContainer("scaffold")?.id).toBe("body");
    expect(findScrollContainer("legacy")?.id).toBe("legacy");
    expect(findScrollContainer("missing")).toBeNull();
  });
});

describe("Tab 切换与返回的滚动位置", () => {
  it("前进到新页面回顶，浏览器返回恢复来源页位置", async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={["/"]}>
        <Harness />
      </MemoryRouter>,
    );

    const scrollRoot = screen.getByTestId("scroll-root");
    scrollRoot.scrollTop = 320;
    fireEvent.scroll(scrollRoot);

    await user.click(screen.getByRole("link", { name: "去 B" }));
    expect(screen.getByTestId("path").textContent).toBe("/b");
    await waitFor(() => expect(scrollRoot.scrollTop).toBe(0));

    scrollRoot.scrollTop = 90;
    fireEvent.scroll(scrollRoot);

    await user.click(screen.getByRole("button", { name: "返回上一页" }));
    expect(screen.getByTestId("path").textContent).toBe("/");
    await waitFor(() => expect(scrollRoot.scrollTop).toBe(320), { timeout: 1000 });
  });

  it("切换 Tab 后回到原 Tab，仍为原滚动位置", async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={["/"]}>
        <Harness />
      </MemoryRouter>,
    );
    const scrollRoot = screen.getByTestId("scroll-root");
    scrollRoot.scrollTop = 180;
    fireEvent.scroll(scrollRoot);

    await user.click(screen.getByRole("link", { name: "去 B" }));
    await waitFor(() => expect(scrollRoot.scrollTop).toBe(0));

    await user.click(screen.getByRole("button", { name: "返回上一页" }));
    await waitFor(() => expect(scrollRoot.scrollTop).toBe(180), { timeout: 1000 });
  });
});
