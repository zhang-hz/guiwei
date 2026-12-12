// @vitest-environment jsdom
import type { ReactNode } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, useLocation } from "react-router-dom";

import { PlatformProvider } from "../PlatformContext";
import { navForSurface } from "../navigation";
import { PhoneTabBar } from "./PhoneTabBar";
import { TabletTopBar } from "./TabletTopBar";
import { WideSidebar } from "./WideSidebar";
import type { ShellSidebarSummary } from "./shell-summary";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
  window.sessionStorage.clear();
});

const summary: ShellSidebarSummary = {
  familyName: "测试家庭",
  memberCount: 5,
  itemCount: 12,
  cabinetCount: 3,
  inboxCount: 2,
  members: [
    { id: "m1", displayName: "林", initial: "林", color: "#a55" },
    { id: "m2", displayName: "周", initial: "周", color: "#57a" },
  ],
};

function CurrentPath() {
  const location = useLocation();
  return <div data-testid="path">{location.pathname}</div>;
}

function renderShell(node: ReactNode) {
  return render(
    <MemoryRouter initialEntries={["/"]}>
      <PlatformProvider kind="desktop">
        {node}
        <CurrentPath />
      </PlatformProvider>
    </MemoryRouter>,
  );
}

describe("iPhone 底部 TabBar", () => {
  it("所有主导航 Tab 均来自 PRIMARY_NAV，激活态使用 aria-current", () => {
    render(
      <MemoryRouter initialEntries={["/spaces"]}>
        <PhoneTabBar />
      </MemoryRouter>,
    );
    const nav = screen.getByRole("navigation", { name: "主导航" });
    const links = within(nav).getAllByRole("link");
    expect(links.map((link) => link.textContent)).toEqual(
      navForSurface("tabbar").map((item) => item.label),
    );
    expect(links.map((link) => link.getAttribute("href"))).toEqual(
      navForSurface("tabbar").map((item) => item.to),
    );
    expect(within(nav).getByRole("link", { name: /空间/u }).getAttribute("aria-current")).toBe(
      "page",
    );
  });

  it("点击 Tab 跳转到对应路由", async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={["/"]}>
        <PhoneTabBar />
        <CurrentPath />
      </MemoryRouter>,
    );
    await user.click(screen.getByRole("link", { name: /家庭/u }));
    expect(screen.getByTestId("path").textContent).toBe("/family");
  });
});

describe("iPad 竖屏顶部标签栏", () => {
  it("渲染 PRIMARY_NAV 的全部标签与添加入口", () => {
    render(
      <MemoryRouter>
        <PlatformProvider kind="ipad-portrait">
          <TabletTopBar />
        </PlatformProvider>
      </MemoryRouter>,
    );
    const nav = screen.getByRole("navigation", { name: "主导航" });
    expect(within(nav).getAllByRole("link")).toHaveLength(navForSurface("tablet-topbar").length);
    expect(within(nav).getByRole("button", { name: "添加物品" })).toBeTruthy();
  });

  it("viewer 不渲染写入口（showAdd=false），导航本身仍完整", () => {
    render(
      <MemoryRouter>
        <PlatformProvider kind="ipad-portrait">
          <TabletTopBar items={navForSurface("tablet-topbar")} showAdd={false} />
        </PlatformProvider>
      </MemoryRouter>,
    );
    const nav = screen.getByRole("navigation", { name: "主导航" });
    expect(within(nav).queryByRole("button", { name: "添加物品" })).toBeNull();
    expect(within(nav).getAllByRole("link")).toHaveLength(navForSurface("tablet-topbar").length);
  });

  it("点击添加按钮走平台导航进入 /add", async () => {
    const user = userEvent.setup();
    renderShell(<TabletTopBar />);
    await user.click(screen.getByRole("button", { name: "添加物品" }));
    expect(screen.getByTestId("path").textContent).toBe("/add");
  });
});

describe("iPad 横屏 / PC 侧边栏", () => {
  it("渲染品牌、五个导航项与注入的统计摘要", () => {
    renderShell(<WideSidebar role="owner" summary={summary} />);
    const aside = screen.getByRole("complementary", { name: "主导航" });
    expect(within(aside).getAllByRole("link")).toHaveLength(navForSurface("sidebar").length);
    expect(within(aside).getByText("12 件")).toBeTruthy();
    expect(within(aside).getByText("3 柜")).toBeTruthy();
    expect(within(aside).getByText("待归位 2")).toBeTruthy();
    expect(within(aside).getByText("5 人")).toBeTruthy();
    expect(within(aside).getByText("测试家庭")).toBeTruthy();
  });

  it("owner 看到管理台与安装入口；editor 不看到管理台（REQ-1204）", () => {
    const { unmount } = renderShell(<WideSidebar role="owner" summary={summary} />);
    expect(screen.getByRole("button", { name: /管理台/u })).toBeTruthy();
    expect(screen.getByRole("button", { name: /安装到主屏/u })).toBeTruthy();
    unmount();

    renderShell(<WideSidebar role="editor" summary={summary} />);
    expect(screen.queryByRole("button", { name: /管理台/u })).toBeNull();
    expect(screen.getByRole("button", { name: /安装到主屏/u })).toBeTruthy();
  });

  it("viewer 不渲染添加入口，但浏览与搜索仍可用", () => {
    renderShell(<WideSidebar role="viewer" summary={summary} />);
    expect(screen.queryByRole("button", { name: "添加物品" })).toBeNull();
    expect(screen.getByRole("button", { name: /搜索/u })).toBeTruthy();
  });

  it("汇总未就绪时不渲染假计数与成员区", () => {
    renderShell(<WideSidebar role="owner" summary={null} />);
    expect(screen.queryByText("12 件")).toBeNull();
    expect(screen.queryByText("成员")).toBeNull();
  });

  it("品牌按钮回首页，成员区域进入 /family", async () => {
    const user = userEvent.setup();
    const { unmount } = renderShell(<WideSidebar role="owner" summary={summary} />);
    await user.click(screen.getByRole("button", { name: /家庭收纳/u }));
    expect(screen.getByTestId("path").textContent).toBe("/");
    unmount();

    renderShell(<WideSidebar role="owner" summary={summary} />);
    await user.click(screen.getByRole("button", { name: /测试家庭/u }));
    expect(screen.getByTestId("path").textContent).toBe("/family");
  });

  it("侧栏动作按钮进入添加与找物，管理台入口进入 /admin（设备壳外独立入口路由）", async () => {
    const user = userEvent.setup();
    const { unmount } = renderShell(<WideSidebar role="admin" summary={summary} />);

    await user.click(screen.getByRole("button", { name: /添加物品/u }));
    expect(screen.getByTestId("path").textContent).toBe("/add");

    await user.click(screen.getByRole("button", { name: /搜索/u }));
    expect(screen.getByTestId("path").textContent).toBe("/find");

    await user.click(screen.getByRole("button", { name: /管理台/u }));
    expect(screen.getByTestId("path").textContent).toBe("/admin");
    unmount();
  });

  it("键盘快捷键：⌘K 进找物，G S 进空间，G A 进添加（宽屏输入方式）", async () => {
    const user = userEvent.setup();
    renderShell(<WideSidebar role="editor" summary={summary} />);

    await user.keyboard("{Control>}k{/Control}");
    expect(screen.getByTestId("path").textContent).toBe("/find");

    await user.keyboard("gs");
    expect(screen.getByTestId("path").textContent).toBe("/spaces");

    await user.keyboard("ga");
    expect(screen.getByTestId("path").textContent).toBe("/add");
  });

  it("输入框内不拦截 G 快捷键，避免与表单输入冲突", async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={["/"]}>
        <PlatformProvider kind="desktop">
          <WideSidebar role="owner" summary={summary} />
          <input aria-label="备注" />
          <CurrentPath />
        </PlatformProvider>
      </MemoryRouter>,
    );
    const input = screen.getByRole("textbox", { name: "备注" });
    await user.click(input);
    await user.keyboard("gs");
    expect(input).toHaveProperty("value", "gs");
    expect(screen.getByTestId("path").textContent).toBe("/");
  });
});
