// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";

import type { SceneContainer } from "../scene/adapter";
import type { CabinetScreenState } from "../useCabinetScreenState";
import { CellDetailSheet } from "./CellDetailSheet";

vi.mock("../../../components/ItemPreview", () => ({
  ItemThumb: () => <span data-testid="item-thumb" />,
}));

beforeEach(() => {
  document.body.innerHTML = '<div class="app"></div>';
});

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
});

function container(id: string, overrides: Partial<SceneContainer> = {}): SceneContainer {
  return {
    id,
    cabinetId: "cab-1",
    cellKey: "cab-1-s0:r0:c0",
    kind: "box",
    name: `盒子 ${id}`,
    color: "#C9B6A0",
    parentContainerId: undefined,
    placement: { layer: 0, column: 0, units: 1 },
    capacity: undefined,
    itemCount: 1,
    childCount: 0,
    displayCapacity: { usedPoints: 1, capacityPoints: 4, over: 0, displayOnly: true },
    cellLabel: "第 1 层",
    version: 1,
    ...overrides,
  } as SceneContainer;
}

function Harness({
  canWrite = true,
  overrides = {},
}: {
  canWrite?: boolean;
  overrides?: Record<string, unknown>;
} = {}) {
  const containers = [
    container("box-1", { placement: { layer: 0, column: 0, units: 1 } }),
    container("box-2", { placement: { layer: 1, column: 0, units: 1 }, name: "上层盒" }),
  ];
  const state = {
    navigate: vi.fn(),
    updateContainer: vi.fn(async () => true),
    canWrite,
    cabinet: { id: "cab-1", name: "玄关柜" },
    containers,
    sheetOpen: true,
    setSheetOpen: vi.fn(),
    openContainerIds: ["box-1"],
    setContainerSheetId: vi.fn(),
    dragContainerId: null,
    setDragContainerId: vi.fn(),
    toggleContainer: vi.fn(),
    pickedCell: {
      key: "cab-1-s0:r0:c0",
      label: "第 1 层",
      capacity: { usedPoints: 5, capacityPoints: 4, over: 1, displayOnly: true },
      kind: "shelf",
    },
    cellItems: [],
    directItems: [],
    cellContainers: containers,
    drawerCount: 1,
    openItem: vi.fn(),
    setQuickContainerOpen: vi.fn(),
    reorderContainers: vi.fn(async () => undefined),
    applyStackPreset: vi.fn(async () => undefined),
    cellDetailStatus: "ready",
    retryCellDetail: vi.fn(),
    ...overrides,
  } as unknown as CabinetScreenState;
  render(<CellDetailSheet state={state} />);
  return state;
}

const ITEM = {
  id: "item-1",
  name: "护照",
  category: "证件",
  quantity: 1,
  cellKey: "cab-1-s0:r0:c0",
  containerId: undefined,
};

const DIRECT_ITEM = {
  ...ITEM,
  id: "item-2",
  name: "充电器",
  category: "数码",
  quantity: 2,
};

describe("格位详情与叠放", () => {
  it("容量只展示：超出提示存在但收纳盒操作不被禁用", () => {
    const state = Harness();
    expect(screen.getByTestId("cabinet-capacity-note").dataset.over).toBe("1");
    expect(screen.getByText(/超出 1 件位/)).toBeTruthy();
    expect((screen.getByTestId("container-order-up-box-2") as HTMLButtonElement).disabled).toBe(
      false,
    );
    expect(state.canWrite).toBe(true);
  });

  it("收纳盒按叠放层排序并显示容量/开合状态", () => {
    Harness();
    const rows = screen.getAllByTestId(/cabinet-container-/);
    expect(rows[0]?.dataset.testid).toBe("cabinet-container-box-1");
    expect(rows[1]?.dataset.testid).toBe("cabinet-container-box-2");
    expect(within(rows[1] as HTMLElement).getByText(/第 2 层/)).toBeTruthy();
    expect(within(rows[0] as HTMLElement).getByText(/已打开/)).toBeTruthy();
  });

  it("上移/下移按钮提供触屏等价的叠放重排", () => {
    const state = Harness();
    fireEvent.click(screen.getByTestId("container-order-down-box-1"));
    expect(state.reorderContainers).toHaveBeenCalledWith("box-1", "box-2");
    fireEvent.click(screen.getByTestId("container-order-up-box-2"));
    expect(state.reorderContainers).toHaveBeenCalledWith("box-2", "box-1");
    expect((screen.getByTestId("container-order-up-box-1") as HTMLButtonElement).disabled).toBe(
      true,
    );
  });

  it("叠放预设可用；新建收纳盒关闭格位 Sheet 并打开位置感知创建界面", () => {
    const state = Harness();
    fireEvent.click(screen.getByText("2 × 2"));
    expect(state.applyStackPreset).toHaveBeenCalledWith("two-two");
    fireEvent.click(screen.getByTestId("cell-detail-create-container"));
    expect(state.setSheetOpen).toHaveBeenCalledWith(false);
    expect(state.setQuickContainerOpen).toHaveBeenCalledWith(true);
  });

  it("只读成员看到禁用主操作与原因，不隐藏创建入口", () => {
    const readonly = Harness({ canWrite: false });
    expect(readonly.setQuickContainerOpen).not.toHaveBeenCalled();
    const button = screen.getByTestId("cell-detail-create-container") as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    expect(screen.getByTestId("cell-detail-create-readonly").textContent).toContain(
      "只读成员不能创建收纳盒",
    );
    expect(screen.queryByText("2 × 2")).toBeNull();
  });

  it("格位详情加载失败时给出重试，不阻塞场景快照", () => {
    const state = Harness({ overrides: { cellDetailStatus: "error" } });
    expect(screen.getByTestId("cell-detail-status").textContent).toContain("当前显示场景快照");
    fireEvent.click(screen.getByText("重试"));
    expect(state.retryCellDetail).toHaveBeenCalled();
  });

  it("收纳盒行可本地开合、打开详情；直放物品点击进入详情", () => {
    const state = Harness({
      overrides: { cellItems: [DIRECT_ITEM], directItems: [DIRECT_ITEM] },
    });
    const row = screen.getByTestId("cabinet-container-box-1");
    fireEvent.click(within(row).getByText("合上"));
    expect(state.toggleContainer).toHaveBeenCalledWith("box-1");
    fireEvent.click(within(row).getByText("盒子 box-1"));
    expect(state.setContainerSheetId).toHaveBeenCalledWith("box-1");
    const directItemRow = screen.getByTestId("cell-item-item-2").closest(".list-row") as HTMLElement;
    const trailing = directItemRow.querySelector(".list-row__trailing") as HTMLElement;
    expect(within(trailing).getByText("×2")).toBeTruthy();
    expect(directItemRow.querySelector(".list-row__title")?.textContent).not.toContain("×2");
    expect(
      Array.from(directItemRow.querySelectorAll(".list-row__caption")).some((node) =>
        node.textContent?.includes("×2"),
      ),
    ).toBe(false);
    fireEvent.click(within(directItemRow).getByText("充电器"));
    expect(state.openItem).toHaveBeenCalledWith("item-2");
  });

  it("空格位「放入物品」携带当前柜子与格位上下文，且可用主操作新建收纳盒", () => {
    const state = Harness({
      overrides: { cellItems: [], directItems: [], cellContainers: [] },
    });
    expect(screen.getByText("这个格子还是空的")).toBeTruthy();
    expect(screen.getByTestId("cell-empty-hint").textContent).toContain("还没有收纳盒");
    fireEvent.click(screen.getByTestId("cell-detail-create-container"));
    expect(state.setSheetOpen).toHaveBeenCalledWith(false);
    expect(state.setQuickContainerOpen).toHaveBeenCalledWith(true);
    fireEvent.click(screen.getByTestId("cell-empty-add"));
    expect(state.navigate).toHaveBeenCalledWith("/add?cabinet=cab-1&cell=cab-1-s0:r0:c0");
  });
});
