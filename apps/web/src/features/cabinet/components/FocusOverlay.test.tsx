// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

import type { CabinetScreenState } from "../useCabinetScreenState";
import { FocusOverlay } from "./FocusOverlay";

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
});

const CELLS = [
  { key: "cab-1-s0:r0:c0", kind: "shelf", label: "第 1 层" },
  { key: "cab-1-s0:r1:c0", kind: "drawer", label: "抽屉" },
];

function renderOverlay(overrides: Record<string, unknown> = {}) {
  const setDoorsOpen = vi.fn();
  const setOpenDrawerKey = vi.fn();
  const setQuickContainerOpen = vi.fn();
  const state = {
    navigate: vi.fn(),
    doorsOpen: false,
    setDoorsOpen,
    cells: CELLS,
    counts: { items: 3, containers: 1, cells: 4, inboxItems: 2, inboxContainers: 0 },
    inboxCount: 2,
    isEmptyCabinet: false,
    canWrite: true,
    offline: false,
    readOnlyReason: null,
    setQuickContainerOpen,
    openDrawerKey: null,
    setOpenDrawerKey,
    focusItem: {
      id: "item-1",
      name: "护照",
      cellKey: "cab-1-s0:r0:c0",
      containerId: undefined,
    },
    focusPathText: "玄关 · 玄关柜 · 第 1 层",
    focusHudVisible: true,
    pickedCell: { label: "第 1 层" },
    addItemPath: "/add?cabinet=cab-1&cell=cab-1-s0%3Ar0%3Ac0",
    ...overrides,
  } as unknown as CabinetScreenState;
  render(
    <MemoryRouter initialEntries={["/cabinets/cab-1?focus=item-1&cell=cab-1-s0%3Ar0%3Ac0"]}>
      <FocusOverlay state={state} />
    </MemoryRouter>,
  );
  return { state, setDoorsOpen, setOpenDrawerKey };
}

describe("柜体找物 HUD 与快捷操作", () => {
  it("HUD 出现时显示物品名与完整位置路径，查看跳物品详情", () => {
    const { state } = renderOverlay();
    expect(screen.getByTestId("cabinet-found-hud").textContent).toContain("护照");
    expect(screen.getByTestId("cabinet-found-location").textContent).toBe(
      "玄关 · 玄关柜 · 第 1 层",
    );
    fireEvent.click(screen.getByTestId("cabinet-found-open-item"));
    expect(state.navigate).toHaveBeenCalledWith("/items/item-1");
  });

  it("分镜未到 1300ms 时不提前渲染 HUD", () => {
    renderOverlay({ focusHudVisible: false });
    expect(screen.queryByTestId("cabinet-found-hud")).toBeNull();
  });

  it("「+」携带当前柜子与格位上下文", () => {
    const { state } = renderOverlay();
    fireEvent.click(screen.getByTestId("cabinet-hud-add"));
    expect(state.navigate).toHaveBeenCalledWith(
      "/add?cabinet=cab-1&cell=cab-1-s0%3Ar0%3Ac0",
    );
  });

  it("开门/抽屉为本地交互并选择第一个抽屉", () => {
    const { setDoorsOpen, setOpenDrawerKey } = renderOverlay();
    fireEvent.click(screen.getByTestId("cabinet-hud-doors"));
    expect(setDoorsOpen).toHaveBeenCalledWith(true);
    fireEvent.click(screen.getByTestId("cabinet-hud-drawer"));
    expect(setOpenDrawerKey).toHaveBeenCalledTimes(1);
  });

  it("只读成员看到禁用的添加入口；待归位入口按计数禁用并跳转", () => {
    const { state } = renderOverlay({ canWrite: false, inboxCount: 0 });
    expect((screen.getByTestId("cabinet-hud-add") as HTMLButtonElement).disabled).toBe(true);
    const inbox = screen.getByTestId("cabinet-inbox-entry") as HTMLButtonElement;
    expect(inbox.disabled).toBe(true);
    expect(inbox.dataset.count).toBe("0");
    expect(state.navigate).not.toHaveBeenCalled();
  });

  it("有空柜子提示与待归位入口跳转", () => {
    const { state } = renderOverlay({ isEmptyCabinet: true, inboxCount: 2 });
    expect(screen.getByTestId("cabinet-empty-state")).toBeTruthy();
    fireEvent.click(screen.getByTestId("cabinet-inbox-entry"));
    expect(state.navigate).toHaveBeenCalledWith("/inbox");
  });

  it("柜体页快捷「添加收纳盒」始终可见，点击打开格位选择入口", () => {
    const { state } = renderOverlay();
    fireEvent.click(screen.getByTestId("cabinet-quick-create-container"));
    expect(state.setQuickContainerOpen).toHaveBeenCalledWith(true);
  });

  it("只读成员仍可打开快捷入口，但无障碍名称说明只读原因", () => {
    renderOverlay({ canWrite: false, readOnlyReason: "只读成员不能创建收纳盒" });
    const button = screen.getByTestId("cabinet-quick-create-container");
    expect(button.getAttribute("aria-label")).toContain("只读成员不能创建收纳盒");
  });
});
