// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { BrowserRouter, Link, MemoryRouter, Route, Routes, useLocation } from "react-router-dom";

import {
  createSessionFixture,
  type FixtureRole,
} from "../../data/datasource/memory-datasource";
import { PlatformProvider } from "../../platform/PlatformContext";
import { SessionProvider } from "../providers/SessionProvider";
import { EntryRoute } from "./EntryRoute";
import { NotFoundPage } from "./NotFoundPage";
import { RoleGuard } from "./RoleGuard";
import { PAGE_ROUTES } from "./route-table";

/** 从路由表取元数据，避免测试触碰页面 chunk。 */
function routeMeta(id: (typeof PAGE_ROUTES)[number]["id"]) {
  const meta = PAGE_ROUTES.find((route) => route.id === id);
  if (!meta) throw new Error(`缺少路由 ${id}`);
  return meta;
}

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
  window.history.replaceState(null, "", "/");
});

function CurrentPath() {
  const location = useLocation();
  return <div data-testid="path">{location.pathname}</div>;
}

function renderGuarded(role: FixtureRole, meta = routeMeta("add")) {
  return render(
    <MemoryRouter initialEntries={["/add"]}>
      <PlatformProvider kind="iphone">
        <SessionProvider source={{ load: async () => createSessionFixture(role) }}>
          <Routes>
            <Route
              path="/add"
              element={
                <RoleGuard meta={meta}>
                  <div data-testid="page-content">可写页面</div>
                </RoleGuard>
              }
            />
            <Route path="/" element={<div>首页</div>} />
          </Routes>
        </SessionProvider>
      </PlatformProvider>
    </MemoryRouter>,
  );
}

describe("viewer 写页面权限呈现（REQ-1270）", () => {
  it("viewer 进入 /add 渲染 permission-denied，而不是半可用表单", async () => {
    renderGuarded("viewer");
    expect(await screen.findByText("没有权限")).toBeTruthy();
    expect(screen.getByText("需要编辑权限才能访问这个页面。")).toBeTruthy();
    expect(screen.queryByTestId("page-content")).toBeNull();
    expect(screen.getByRole("button", { name: "回首页" })).toBeTruthy();
  });

  it("editor 与 admin 可进入写页面", async () => {
    renderGuarded("editor");
    expect(await screen.findByTestId("page-content")).toBeTruthy();
    cleanup();
    renderGuarded("admin");
    expect(await screen.findByTestId("page-content")).toBeTruthy();
  });

  it("回首页动作走平台导航，离开权限态", async () => {
    const user = userEvent.setup();
    renderGuarded("viewer");
    await screen.findByText("没有权限");
    await user.click(screen.getByRole("button", { name: "回首页" }));
    await waitFor(() => expect(screen.getByText("首页")).toBeTruthy());
  });
});

describe("管理台入口权限（REQ-1204）", () => {
  it.each([
    ["viewer", false],
    ["editor", false],
    ["admin", true],
    ["owner", true],
  ] as const)("角色 %s 进入 /admin：%s", async (role, allowed) => {
    render(
      <MemoryRouter initialEntries={["/admin"]}>
        <PlatformProvider kind="desktop">
          <SessionProvider source={{ load: async () => createSessionFixture(role) }}>
            <Routes>
              <Route
                path="/admin"
                element={
                  <RoleGuard meta={routeMeta("admin")}>
                    <div data-testid="workspace">管理台内容</div>
                  </RoleGuard>
                }
              />
              <Route path="/" element={<div>首页</div>} />
            </Routes>
          </SessionProvider>
        </PlatformProvider>
      </MemoryRouter>,
    );
    if (allowed) {
      expect(await screen.findByTestId("workspace")).toBeTruthy();
    } else {
      expect(await screen.findByText("没有权限")).toBeTruthy();
      expect(screen.queryByTestId("workspace")).toBeNull();
      expect(screen.getByText("需要管理员权限才能访问这个页面。")).toBeTruthy();
    }
  });

  it("角色未知（已登录无家庭）时管理台不放行", async () => {
    const halfRegistered = { ...createSessionFixture("owner"), family: null };
    render(
      <MemoryRouter initialEntries={["/admin"]}>
        <PlatformProvider kind="desktop">
          <SessionProvider source={{ load: async () => halfRegistered }}>
            <Routes>
              <Route
                path="/admin"
                element={
                  <RoleGuard meta={routeMeta("admin")}>
                    <div data-testid="workspace">管理台内容</div>
                  </RoleGuard>
                }
              />
            </Routes>
          </SessionProvider>
        </PlatformProvider>
      </MemoryRouter>,
    );
    expect(await screen.findByText("没有权限")).toBeTruthy();
    expect(screen.queryByTestId("workspace")).toBeNull();
  });

  it("回收站仅 owner/admin 可进入", async () => {
    render(
      <MemoryRouter>
        <PlatformProvider kind="desktop">
          <SessionProvider source={{ load: async () => createSessionFixture("editor") }}>
            <Routes>
              <Route
                path="/"
                element={
                  <RoleGuard meta={routeMeta("trash")}>
                    <div data-testid="trash">回收站</div>
                  </RoleGuard>
                }
              />
            </Routes>
          </SessionProvider>
        </PlatformProvider>
      </MemoryRouter>,
    );
    expect(await screen.findByText("没有权限")).toBeTruthy();
    expect(screen.queryByTestId("trash")).toBeNull();
  });
});

describe("未知路径 404（UI-0009 / UI-0010）", () => {
  it("返回上一页：历史栈有上一页时回到来源页", async () => {
    const user = userEvent.setup();
    window.history.replaceState({ idx: 0 }, "", "/");
    render(
      <PlatformProvider kind="desktop">
        <BrowserRouter>
          <Routes>
            <Route
              path="/"
              element={
                <>
                  <Link to="/nope">坏链接</Link>
                  <CurrentPath />
                </>
              }
            />
            <Route path="*" element={<NotFoundPage />} />
          </Routes>
        </BrowserRouter>
      </PlatformProvider>,
    );
    await user.click(screen.getByRole("link", { name: "坏链接" }));
    expect(await screen.findByText("页面不存在")).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "返回上一页" }));
    await waitFor(() => expect(screen.getByTestId("path").textContent).toBe("/"));
  });

  it("回首页：无论历史栈如何都能回到首页", async () => {
    const user = userEvent.setup();
    window.history.replaceState(null, "", "/nope");
    render(
      <PlatformProvider kind="desktop">
        <BrowserRouter>
          <Routes>
            <Route path="/" element={<CurrentPath />} />
            <Route path="*" element={<NotFoundPage />} />
          </Routes>
        </BrowserRouter>
      </PlatformProvider>,
    );
    expect(await screen.findByText("页面不存在")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "回首页" }));
    await waitFor(() => expect(screen.getByTestId("path").textContent).toBe("/"));
  });
});

describe("端入口重定向", () => {
  it.each([
    ["/m", "iphone", "/"],
    ["/pad", "ipad-landscape", "/"],
    ["/pc", "desktop", "/"],
    ["/manage", "desktop", "/admin"],
  ] as const)("%s → 设备档 %s、目标 %s", async (entry, device, target) => {
    const onEntryDevice = vi.fn();
    render(
      <MemoryRouter initialEntries={[entry]}>
        <EntryRoute onEntryDevice={onEntryDevice}>
          <Routes>
            <Route path="*" element={<CurrentPath />} />
          </Routes>
        </EntryRoute>
      </MemoryRouter>,
    );
    await waitFor(() => expect(onEntryDevice).toHaveBeenCalledWith(device));
    await waitFor(() => expect(screen.getByTestId("path").textContent).toBe(target));
  });

  it("普通路径不触发入口重定向", () => {
    const onEntryDevice = vi.fn();
    render(
      <MemoryRouter initialEntries={["/"]}>
        <EntryRoute onEntryDevice={onEntryDevice}>
          <CurrentPath />
        </EntryRoute>
      </MemoryRouter>,
    );
    expect(screen.getByTestId("path").textContent).toBe("/");
    expect(onEntryDevice).not.toHaveBeenCalled();
  });
});

