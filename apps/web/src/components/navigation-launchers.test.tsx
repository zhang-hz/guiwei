// @vitest-environment jsdom
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, useLocation } from "react-router-dom";

import { SearchField, SearchLauncher } from "./GlassSearch";
import { ShellFab } from "../app/shell/ShellFab";
import { SHELL_ENTRIES } from "../platform/navigation";
import { NavBar, NavCircle } from "./NavBar";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
});

function CurrentPath() {
  const location = useLocation();
  return <div data-testid="path">{location.pathname}</div>;
}

function SearchHarness({ onSubmit }: { onSubmit?: () => void }) {
  const [value, setValue] = useState("");
  return (
    <SearchField
      value={value}
      onChange={setValue}
      onSubmit={onSubmit}
      testId="search-field"
    />
  );
}

describe("找物入口（UI-0027 / REQ-1025）", () => {
  it("首页搜索启动器点击进入 /find", async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <SearchLauncher />
        <CurrentPath />
      </MemoryRouter>,
    );
    await user.click(screen.getByRole("button", { name: /找东西、柜子、位置/u }));
    expect(screen.getByTestId("path").textContent).toBe("/find");
  });

  it("输入后出现清除按钮，点击清空并保持焦点（UI-0029）", async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <SearchHarness />
      </MemoryRouter>,
    );
    const input = screen.getByRole("textbox", { name: "搜索" });
    expect(screen.queryByRole("button", { name: "清除" })).toBeNull();

    await user.type(input, "螺丝刀");
    expect((input as HTMLInputElement).value).toBe("螺丝刀");

    await user.click(screen.getByRole("button", { name: "清除" }));
    expect((input as HTMLInputElement).value).toBe("");
    expect(document.activeElement).toBe(input);
    expect(screen.queryByRole("button", { name: "清除" })).toBeNull();
  });

  it("不渲染麦克风入口（首版边界）；Enter 提交当前关键词", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(
      <MemoryRouter>
        <SearchHarness onSubmit={onSubmit} />
      </MemoryRouter>,
    );
    expect(document.querySelector('[data-testid="search-mic"]')).toBeNull();

    await user.type(screen.getByRole("textbox", { name: "搜索" }), "雨伞{Enter}");
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });
});

describe("固定添加入口（UI-0013 / REQ-1016）", () => {
  it("点击 FAB 进入 /add，具备可读名称", async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <ShellFab entry={SHELL_ENTRIES.add} />
        <CurrentPath />
      </MemoryRouter>,
    );
    const fab = screen.getByRole("button", { name: "添加物品" });
    await user.click(fab);
    expect(screen.getByTestId("path").textContent).toBe("/add");
  });
});

describe("推入页顶部返回（REQ-0962 / UI-0009）", () => {
  it("返回按钮有可读名称并触发页面返回回调", async () => {
    const user = userEvent.setup();
    const onBack = vi.fn();
    render(
      <MemoryRouter>
        <NavBar title="物品" subtitle="客厅 · 第二层" onBack={onBack} />
      </MemoryRouter>,
    );
    expect(screen.getByText("物品")).toBeTruthy();
    expect(screen.getByText("客厅 · 第二层")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "返回" }));
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it("圆形图标按钮携带 aria-label，供读屏识别", () => {
    render(
      <MemoryRouter>
        <NavCircle icon="share" label="分享" />
      </MemoryRouter>,
    );
    expect(screen.getByRole("button", { name: "分享" })).toBeTruthy();
  });
});
