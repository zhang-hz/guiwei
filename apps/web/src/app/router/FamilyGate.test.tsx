// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";

import { createSessionFixture } from "../../data/datasource/memory-datasource";
import type { SessionSnapshot } from "../../features/session/model";
import { SessionProvider } from "../providers/SessionProvider";
import { FamilyGate } from "./FamilyGate";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
});

/** 半注册：已登录、无家庭。 */
function halfRegisteredSession(): SessionSnapshot {
  return { ...createSessionFixture("owner"), family: null };
}

/** 认证页占位：输出 `next` 查询串，验证重定向保留了目标路径。 */
function FamilySetupProbe() {
  const location = useLocation();
  return <div data-testid="family-setup">{location.search}</div>;
}

function renderAt(pathname: string, session: SessionSnapshot) {
  return render(
    <MemoryRouter initialEntries={[pathname]}>
      <SessionProvider source={{ load: async () => session }}>
        <Routes>
          <Route
            path="/onboarding"
            element={
              <FamilyGate>
                <FamilySetupProbe />
              </FamilyGate>
            }
          />
          <Route
            path="/admin/*"
            element={
              <FamilyGate>
                <div data-testid="admin-content">管理台</div>
              </FamilyGate>
            }
          />
          <Route
            path="*"
            element={
              <FamilyGate>
                <div data-testid="page-content">业务页面</div>
              </FamilyGate>
            }
          />
        </Routes>
      </SessionProvider>
    </MemoryRouter>,
  );
}

describe("已登录无家庭：业务入口统一进入创建/加入家庭", () => {
  it.each([
    ["/", "%2F"],
    ["/family", "%2Ffamily"],
    ["/add", "%2Fadd"],
  ])("访问 %s 重定向到 onboarding 并保留 next=%s", async (pathname, encoded) => {
    renderAt(pathname, halfRegisteredSession());

    expect(await screen.findByTestId("family-setup")).toBeTruthy();
    expect(screen.getByTestId("family-setup").textContent).toContain(`next=${encoded}`);
    expect(screen.queryByTestId("page-content")).toBeNull();
    expect(screen.queryByText("没有权限")).toBeNull();
  });

  it("管理台深链同样被拦截，不渲染管理台壳", async () => {
    renderAt("/admin/branding", halfRegisteredSession());

    expect(await screen.findByTestId("family-setup")).toBeTruthy();
    expect(screen.queryByTestId("admin-content")).toBeNull();
  });

  it("认证页不拦截：/onboarding 自身渲染家庭设置分支", async () => {
    renderAt("/onboarding", halfRegisteredSession());

    expect(await screen.findByTestId("family-setup")).toBeTruthy();
    expect(screen.queryByTestId("page-content")).toBeNull();
  });

  it("邀请落地页不拦截：已登录无家庭可直接接受邀请", async () => {
    renderAt("/join/invite-token", halfRegisteredSession());

    expect(await screen.findByTestId("page-content")).toBeTruthy();
    expect(screen.queryByTestId("family-setup")).toBeNull();
  });

  it("有家庭的会话正常渲染业务页", async () => {
    renderAt("/", createSessionFixture("viewer"));

    expect(await screen.findByTestId("page-content")).toBeTruthy();
    expect(screen.queryByTestId("family-setup")).toBeNull();
  });
});
