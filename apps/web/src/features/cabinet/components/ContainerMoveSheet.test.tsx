// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { LocationTreeResponse } from "@guiwei/shared";

import type { SceneContainer } from "../scene/adapter";
import type { CabinetScreenState } from "../useCabinetScreenState";
import { ContainerMoveSheet } from "./ContainerMoveSheet";

beforeEach(() => {
  document.body.innerHTML = '<div class="app"></div>';
});

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
});

const TREE = LocationTreeResponse.parse({
  rooms: [
    {
      id: "room-1",
      name: "玄关",
      sortOrder: 0,
      cabinets: [
        {
          id: "cab-1",
          name: "玄关柜",
          template: "wardrobe",
          structureRevision: 1,
          cells: [
            {
              key: "cab-1-s0:r0:c0",
              kind: "shelf",
              x: 0,
              y: 0,
              w: 0.5,
              h: 1,
              capacity: { usedPoints: 3, capacityPoints: 4, over: 0, displayOnly: true },
              itemCount: 2,
              containerCount: 1,
              structureRevision: 1,
              label: "第 1 层",
              containers: [],
            },
            {
              key: "cab-1-s0:r0:c1",
              kind: "shelf",
              x: 0.5,
              y: 0,
              w: 0.5,
              h: 1,
              capacity: { usedPoints: 1, capacityPoints: 2, over: 0, displayOnly: true },
              itemCount: 1,
              containerCount: 0,
              structureRevision: 1,
              label: "第 2 格",
              containers: [],
            },
          ],
        },
      ],
    },
  ],
  inbox: { itemCount: 2, containerCount: 0 },
});

function container(): SceneContainer {
  return {
    id: "box-1",
    cabinetId: "cab-1",
    cellKey: "cab-1-s0:r0:c0",
    kind: "box",
    name: "证件盒",
    color: "#C9B6A0",
    placement: { layer: 0, column: 0, units: 1 },
    itemCount: 2,
    childCount: 0,
    displayCapacity: { usedPoints: 3, capacityPoints: 4, over: 0, displayOnly: true },
    cellLabel: "第 1 层",
    version: 1,
  } as SceneContainer;
}

function Harness({
  listOpen = true,
  moveContainerId = null,
  overrides = {},
}: {
  listOpen?: boolean;
  moveContainerId?: string | null;
  overrides?: Record<string, unknown>;
} = {}) {
  const active = container();
  const groups = [
    {
      key: "cell:cab-1-s0:r0:c0",
      label: "第 1 层",
      items: [
        { id: "item-1", name: "护照", category: "证件", quantity: 1, cellKey: active.cellKey, containerId: "box-1" },
        { id: "item-2", name: "充电器", category: "数码", quantity: 2, cellKey: active.cellKey, containerId: null },
      ],
    },
  ] as unknown as CabinetScreenState["listGroups"];
  const state = {
    cabinet: { id: "cab-1", name: "玄关柜" },
    room: { id: "room-1", name: "玄关" },
    cells: [
      {
        key: "cab-1-s0:r0:c0",
        label: "第 1 层",
        capacity: { usedPoints: 3, capacityPoints: 4, over: 0, displayOnly: true },
      },
    ],
    cabinetItems: [
      { id: "item-1", name: "护照", category: "证件", quantity: 1, cellKey: "cab-1-s0:r0:c0", containerId: "box-1" },
      { id: "item-2", name: "充电器", category: "数码", quantity: 2, cellKey: "cab-1-s0:r0:c0", containerId: undefined },
    ],
    containers: [active],
    listOpen,
    setListOpen: vi.fn(),
    moveContainerId,
    setMoveContainerId: vi.fn(),
    listQuery: "",
    setListQuery: vi.fn(),
    listGroupBy: "cell",
    setListGroupBy: vi.fn(),
    collapsedGroups: [],
    expandedGroups: [],
    activeContainer: active,
    openItem: vi.fn(),
    moveActiveContainer: vi.fn(async () => undefined),
    listQueryClean: "",
    listGroups: groups,
    toggleListGroup: vi.fn(),
    locationTree: TREE,
    selectCell: vi.fn(),
    itemPathText: (item: { id: string }) =>
      item.id === "item-1" ? "玄关 · 玄关柜 · 第 1 层 · 证件盒" : "玄关 · 玄关柜 · 第 1 层",
    ...overrides,
  } as unknown as CabinetScreenState;
  render(<ContainerMoveSheet state={state} />);
  return state;
}

describe("柜内物品列表与收纳盒移动", () => {
  it("列表条目显示完整位置路径，点击打开物品", () => {
    const state = Harness();
    expect(screen.getAllByTestId("cabinet-list-item-location")[0]?.textContent).toBe(
      "玄关 · 玄关柜 · 第 1 层 · 证件盒",
    );
    const chargingRow = screen.getByTestId("cabinet-list-item-item-2").closest(".list-row") as HTMLElement;
    const trailing = chargingRow.querySelector(".list-row__trailing") as HTMLElement;
    expect(within(trailing).getByText("×2")).toBeTruthy();
    expect(chargingRow.querySelector(".list-row__title")?.textContent).not.toContain("×2");
    expect(
      Array.from(chargingRow.querySelectorAll(".list-row__caption")).some((node) =>
        node.textContent?.includes("×2"),
      ),
    ).toBe(false);
    fireEvent.click(screen.getByText("护照"));
    expect(state.openItem).toHaveBeenCalledWith("item-1");
    fireEvent.click(within(chargingRow).getByText("充电器"));
    expect(state.openItem).toHaveBeenCalledWith("item-2");
  });

  it("格位索引可定位格位并关闭列表", () => {
    const state = Harness();
    fireEvent.click(screen.getByTestId("cabinet-cell-cab-1-s0:r0:c0"));
    expect(state.selectCell).toHaveBeenCalledWith("cab-1-s0:r0:c0");
    expect(state.setListOpen).toHaveBeenCalledWith(false);
  });

  it("搜索与分组切换可用", () => {
    const state = Harness();
    fireEvent.change(screen.getByLabelText("搜索柜内物品"), { target: { value: "护照" } });
    expect(state.setListQuery).toHaveBeenCalledWith("护照");
    fireEvent.click(screen.getByText("按分类"));
    expect(state.setListGroupBy).toHaveBeenCalledWith("category");
  });

  it("分组标题折叠与超过 12 件的展开入口", () => {
    const items = Array.from({ length: 13 }, (_, index) => ({
      id: `item-${index}`,
      name: `物品 ${index}`,
      category: "证件",
      quantity: 1,
      cellKey: "cab-1-s0:r0:c0",
      containerId: undefined,
    }));
    const state = Harness({
      overrides: {
        listGroups: [{ key: "cell:x", label: "第 1 层", items }],
      },
    });
    fireEvent.click(screen.getByTestId("cabinet-list-group-cell:x"));
    expect(state.toggleListGroup).toHaveBeenCalledWith("cell:x", "collapsed");
    expect(screen.queryByText("物品 12")).toBeNull();
    fireEvent.click(screen.getByText("显示其余 1 件"));
    expect(state.toggleListGroup).toHaveBeenCalledWith("cell:x", "expanded");
  });

  it("移动收纳盒：默认在当前柜子的格位步选择目标", () => {
    const state = Harness({ listOpen: false, moveContainerId: "box-1" });
    expect(screen.getByTestId("cabinet-move-picker")).toBeTruthy();
    expect(screen.getAllByText("选择格位").length).toBeGreaterThan(0);
    fireEvent.click(screen.getByText(/第 2 格/));
    expect(state.moveActiveContainer).toHaveBeenCalledWith("cab-1-s0:r0:c1");
  });

  it("位置未知时从房间步开始，逐级选择房间/柜子/格位", () => {
    const state = Harness({
      listOpen: false,
      moveContainerId: "box-1",
      overrides: {
        containers: [],
        activeContainer: { ...container(), cellKey: "unknown-cell" },
      },
    });
    expect(screen.getAllByText("选择房间").length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole("button", { name: /玄关/ }));
    expect(screen.getAllByText("选择柜子").length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole("button", { name: /玄关柜/ }));
    fireEvent.click(screen.getByRole("button", { name: /第 1 层/ }));
    expect(state.moveActiveContainer).toHaveBeenCalledWith("cab-1-s0:r0:c0");
  });
});
