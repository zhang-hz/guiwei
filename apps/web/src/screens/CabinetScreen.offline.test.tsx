// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { QueryClientProvider } from "@tanstack/react-query";
import { onlineManager } from "@tanstack/react-query";

import { createAppQueryClient } from "../data/query/query-client";
import { createMemoryDataSource } from "../data/datasource/memory-datasource";
import { DataSourceProvider } from "../data/datasource/context";
import { PlatformProvider } from "../platform/PlatformContext";
import { SessionProvider } from "../app/providers/SessionProvider";
import { AppError } from "../data/http/app-error";
import { CabinetScreen } from "./CabinetScreen";

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
  Reflect.deleteProperty(window.navigator, "onLine");
  onlineManager.setOnline(true);
});

function renderCabinet(getScene: ReturnType<typeof vi.fn>) {
  const dataSource = createMemoryDataSource({
    cabinets: { getScene: getScene as never },
  });
  const queryClient = createAppQueryClient({ persistence: false });
  render(
    <MemoryRouter initialEntries={["/cabinets/cab-1"]}>
      <QueryClientProvider client={queryClient}>
        <DataSourceProvider dataSource={dataSource}>
          <PlatformProvider kind="iphone">
            <SessionProvider>
              <Routes>
                <Route path="/cabinets/:cabinetId" element={<CabinetScreen />} />
              </Routes>
            </SessionProvider>
          </PlatformProvider>
        </DataSourceProvider>
      </QueryClientProvider>
    </MemoryRouter>,
  );
}

describe("柜体页七态（无 3D 舞台的失败路径）", () => {
  it("离线且没有内容时明确说明「还没有离线内容」并可重试", async () => {
    Object.defineProperty(window.navigator, "onLine", { value: false, configurable: true });
    onlineManager.setOnline(false);
    const getScene = vi.fn(async () => {
      throw new AppError({ code: "INTERNAL", status: 0, title: "网络不可用" });
    });
    renderCabinet(getScene);
    const missing = await screen.findByTestId("cabinet-offline-cache-missing");
    expect(missing.textContent).toContain("离线时只能查看之前加载过的柜体");
    expect(screen.getByTestId("cabinet-scene").dataset.state).toBe("offline-readonly");
    expect(screen.getByText("这个柜子还没有离线内容")).toBeTruthy();
    const callsBefore = getScene.mock.calls.length;
    fireEvent.click(screen.getByText("重试"));
    // 离线时查询被 networkMode=online 暂停；恢复网络后重试继续执行。
    Object.defineProperty(window.navigator, "onLine", { value: true, configurable: true });
    onlineManager.setOnline(true);
    window.dispatchEvent(new Event("online"));
    await waitFor(() => expect(getScene.mock.calls.length).toBeGreaterThan(callsBefore));
  });

  it("403 渲染权限态，404 渲染「这个柜子不在了」空态", async () => {
    renderCabinet(
      vi.fn(async () => {
        throw new AppError({ code: "FORBIDDEN", status: 403, title: "无权限" });
      }),
    );
    expect(await screen.findByText("没有权限")).toBeTruthy();
    expect(screen.getByTestId("cabinet-scene").dataset.state).toBe("permission-denied");
    cleanup();

    renderCabinet(
      vi.fn(async () => {
        throw new AppError({ code: "NOT_FOUND", status: 404, title: "不存在" });
      }),
    );
    expect(await screen.findByText("这个柜子不在了")).toBeTruthy();
    expect(screen.getByTestId("cabinet-scene").dataset.state).toBe("empty");
    expect(screen.getByText("回空间页")).toBeTruthy();
  });

  it("409 渲染冲突态并提供重新加载与回空间页", async () => {
    renderCabinet(
      vi.fn(async () => {
        throw new AppError({ code: "CONFLICT", status: 409, title: "冲突" });
      }),
    );
    expect(await screen.findByText("重新加载")).toBeTruthy();
    expect(screen.getByTestId("cabinet-scene").dataset.state).toBe("conflict");
    expect(screen.getByText("回空间页")).toBeTruthy();
  });
});
