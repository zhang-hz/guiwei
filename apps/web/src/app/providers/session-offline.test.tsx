// @vitest-environment jsdom
import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";

import { AppError } from "../../data/http/app-error";
import { createSessionFixture } from "../../data/datasource/memory-datasource";
import { SessionGate, SessionProvider, type SessionSource } from "./SessionProvider";
import {
  clearSessionSnapshot,
  readSessionSnapshot,
  storeSessionSnapshot,
} from "./session-store";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let online = true;

/** jsdom 的 navigator.onLine 是只读 getter；测试用可配置属性替换并恢复。 */
function setOnline(value: boolean): void {
  online = value;
  Object.defineProperty(window.navigator, "onLine", {
    configurable: true,
    get: () => online,
  });
}

function dispatchOnline(): void {
  act(() => {
    window.dispatchEvent(new Event("online"));
  });
}

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
  window.sessionStorage.clear();
  online = true;
  // 移除测试注入的 getter，恢复 jsdom 默认行为。
  delete (window.navigator as { onLine?: boolean }).onLine;
});

function renderGate(source: SessionSource) {
  return render(
    <MemoryRouter initialEntries={["/"]}>
      <SessionProvider source={source}>
        <Routes>
          <Route
            path="/"
            element={
              <SessionGate>
                <div data-testid="app-content">业务内容</div>
              </SessionGate>
            }
          />
          <Route path="/onboarding" element={<div data-testid="login">登录页</div>} />
        </Routes>
      </SessionProvider>
    </MemoryRouter>,
  );
}

describe("离线会话：缓存只读与重连（REQ-1372）", () => {
  it("离线冷启动有缓存会话：直接以只读内容启动，不发会话请求", () => {
    setOnline(false);
    storeSessionSnapshot(createSessionFixture("viewer"));
    const load = vi.fn(async () => createSessionFixture("viewer"));

    renderGate({ load });

    expect(screen.getByTestId("app-content")).toBeTruthy();
    expect(load).not.toHaveBeenCalled();
  });

  it("离线冷启动无缓存会话：显示离线只读边界与重试动作，不跳登录页", () => {
    setOnline(false);
    const load = vi.fn(async () => createSessionFixture("owner"));

    renderGate({ load });

    expect(screen.getByText("当前离线 · 只读")).toBeTruthy();
    expect(screen.getByText("还没有可离线查看的内容；联网后会自动继续。")).toBeTruthy();
    expect(screen.getByRole("button", { name: "重试联网" })).toBeTruthy();
    expect(screen.queryByTestId("app-content")).toBeNull();
    expect(screen.queryByTestId("login")).toBeNull();
    expect(load).not.toHaveBeenCalled();
  });

  it("恢复网络自动重新校验会话：成功后进入业务内容", async () => {
    setOnline(false);
    const load = vi.fn(async () => createSessionFixture("owner"));
    renderGate({ load });
    expect(screen.getByText("当前离线 · 只读")).toBeTruthy();

    setOnline(true);
    dispatchOnline();

    await waitFor(() => expect(screen.getByTestId("app-content")).toBeTruthy());
    expect(load).toHaveBeenCalledTimes(1);
    expect(readSessionSnapshot()?.family?.role).toBe("owner");
  });

  it("离线缓存启动后恢复网络且服务端返回 401：清缓存并跳登录页", async () => {
    setOnline(false);
    storeSessionSnapshot(createSessionFixture("owner"));
    const load = vi.fn(async () => null);
    renderGate({ load });
    expect(screen.getByTestId("app-content")).toBeTruthy();

    setOnline(true);
    dispatchOnline();

    await waitFor(() => expect(screen.getByTestId("login")).toBeTruthy());
    expect(readSessionSnapshot()).toBeNull();
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("在线检查失败（非 401）：保留离线快照并退避重试，不把用户踢回登录页", async () => {
    storeSessionSnapshot(createSessionFixture("owner"));
    const load = vi
      .fn<SessionSource["load"]>()
      .mockRejectedValueOnce(new AppError({ code: "INTERNAL", status: 500, title: "服务异常" }))
      .mockResolvedValueOnce(createSessionFixture("owner"));

    renderGate({ load });

    // 缓存会话立即用于渲染，失败不清空快照，也不出现登录页。
    expect(await screen.findByTestId("app-content")).toBeTruthy();
    expect(readSessionSnapshot()).not.toBeNull();
    expect(screen.queryByTestId("login")).toBeNull();

    // 后台按退避重试恢复；成功后仍保留会话快照。
    await waitFor(() => expect(load).toHaveBeenCalledTimes(2), { timeout: 3_000 });
    expect(screen.getByTestId("app-content")).toBeTruthy();
    expect(readSessionSnapshot()?.family?.role).toBe("owner");
  });

  it("离线无缓存时点击「重试联网」：仍离线不请求；联网后点击可恢复", async () => {
    setOnline(false);
    const user = userEvent.setup();
    const load = vi.fn(async () => createSessionFixture("editor"));
    renderGate({ load });

    await user.click(screen.getByRole("button", { name: "重试联网" }));
    expect(load).not.toHaveBeenCalled();

    setOnline(true);
    await user.click(screen.getByRole("button", { name: "重试联网" }));
    await waitFor(() => expect(screen.getByTestId("app-content")).toBeTruthy());
    expect(load).toHaveBeenCalledTimes(1);
  });
});

describe("会话快照缓存", () => {
  it("只接受共享契约形状；篡改或损坏按无缓存处理", () => {
    storeSessionSnapshot(createSessionFixture("admin"));
    expect(readSessionSnapshot()?.family?.role).toBe("admin");

    window.sessionStorage.setItem("guiwei.session-snapshot.v1", "{not json");
    expect(readSessionSnapshot()).toBeNull();

    window.sessionStorage.setItem(
      "guiwei.session-snapshot.v1",
      JSON.stringify({ user: {}, family: {} }),
    );
    expect(readSessionSnapshot()).toBeNull();
  });

  it("clear 后不再返回缓存（登出/401 防串家庭）", () => {
    storeSessionSnapshot(createSessionFixture("owner"));
    clearSessionSnapshot();
    expect(readSessionSnapshot()).toBeNull();
  });
});
