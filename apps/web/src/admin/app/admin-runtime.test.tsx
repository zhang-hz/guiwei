// @vitest-environment jsdom
/**
 * 管理台运行时 store 契约：行控制器/命令/状态栏的注册、去重通知与注销。
 *
 * 壳层依赖“注册状态变化才通知”来避免 effect→setState 循环；
 * 这里固定该语义，防止后续优化把去重删掉。
 */
import { describe, expect, it, vi } from "vitest";
import { renderHook } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import type { ReactNode } from "react";

import {
  AdminRuntimeProvider,
  createAdminRuntimeStore,
  useAdminCommands,
  type AdminCommand,
  type AdminRowController,
} from "./admin-runtime";

function createRows(activeIndex = 0): AdminRowController {
  return {
    rowCount: 5,
    activeIndex,
    selectedCount: 0,
    setActiveIndex: vi.fn(),
    toggleSelection: vi.fn(),
    openActive: vi.fn(),
    clearSelection: vi.fn(),
  };
}

function createCommand(id: string): AdminCommand {
  return { id, label: id, group: "操作", run: vi.fn() };
}

describe("管理台运行时 store", () => {
  it("初始快照为空；行控制器注册/更新/注销", () => {
    const store = createAdminRuntimeStore();
    expect(store.getSnapshot()).toEqual({ rows: null, commands: [], status: null });

    let rows = createRows(0);
    const detach = store.attachRows(() => rows);
    expect(store.getSnapshot().rows).toBe(rows);

    rows = createRows(2);
    store.touchRows();
    expect(store.getSnapshot().rows?.activeIndex).toBe(2);

    detach();
    expect(store.getSnapshot().rows).toBeNull();
  });

  it("行控制器每次 touch 都通知壳层（保证 run/open 闭包最新）", () => {
    const store = createAdminRuntimeStore();
    const listener = vi.fn();
    store.subscribe(listener);
    const detach = store.attachRows(() => createRows(0));
    const callsAfterAttach = listener.mock.calls.length;
    store.touchRows();
    expect(listener.mock.calls.length).toBe(callsAfterAttach + 1);
    detach();
  });

  it("多个命令来源按注册顺序合并，禁用/标题变化会通知", () => {
    const store = createAdminRuntimeStore();
    const first = [createCommand("refresh")];
    const second = [createCommand("export")];
    const detachFirst = store.attachCommands(() => first);
    const detachSecond = store.attachCommands(() => second);
    expect(store.getSnapshot().commands.map((command) => command.id)).toEqual([
      "refresh",
      "export",
    ]);

    const listener = vi.fn();
    store.subscribe(listener);
    const disabledSecond = [{ ...second[0]!, disabled: true }];
    second.length = 0;
    second.push(...disabledSecond);
    store.touchCommands();
    expect(listener).toHaveBeenCalledTimes(1);
    expect(store.getSnapshot().commands[1]?.disabled).toBe(true);

    detachFirst();
    expect(store.getSnapshot().commands.map((command) => command.id)).toEqual(["export"]);
    detachSecond();
    expect(store.getSnapshot().commands).toEqual([]);
  });

  it("状态栏信息注册/更新/注销，仅在内容变化时通知", () => {
    const store = createAdminRuntimeStore();
    const listener = vi.fn();
    let status = { count: "共 10 条", selectedCount: 2 };
    const detach = store.attachStatus(() => status);
    store.subscribe(listener);

    store.touchStatus();
    expect(listener).not.toHaveBeenCalled();

    status = { count: "共 12 条", selectedCount: 3 };
    store.touchStatus();
    expect(listener).toHaveBeenCalledTimes(1);
    expect(store.getSnapshot().status?.count).toBe("共 12 条");

    detach();
    expect(store.getSnapshot().status).toBeNull();
  });
});

describe("useAdminCommands", () => {
  function Wrapper({ children }: { children: ReactNode }) {
    return (
      <MemoryRouter>
        <AdminRuntimeProvider>{children}</AdminRuntimeProvider>
      </MemoryRouter>
    );
  }

  it("不注册视图命令时也返回 16 个视图切换命令", () => {
    const { result } = renderHook(() => useAdminCommands(), { wrapper: Wrapper });
    expect(result.current).toHaveLength(16);
    expect(result.current.map((command) => command.id)).toContain("view-items");
    expect(result.current.map((command) => command.id)).toContain("view-ops-center");
    // 发行链入口拆除后不再有 view-library 命令（发行物并入导入导出、运行时并入运维中心）。
    expect(result.current.map((command) => command.id)).not.toContain("view-library");
    expect(result.current.every((command) => command.group === "视图")).toBe(true);
    expect(result.current.find((command) => command.id === "view-overview")?.keys).toEqual([
      "G",
      "O",
    ]);
  });
});
