// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { LocationTreeResponse } from "@guiwei/shared";

import { PlacementPicker } from "./PlacementPicker";

afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

/** 位置树：一个格位内含一个父盒与一个子盒。 */
const TREE = LocationTreeResponse.parse({
  rooms: [
    {
      id: "room-1",
      name: "书房",
      sortOrder: 0,
      cabinets: [
        {
          id: "cab-1",
          name: "抽屉柜",
          template: "drawer_unit",
          structureRevision: 1,
          cells: [
            {
              key: "cell-1",
              kind: "drawer",
              x: 0,
              y: 0,
              w: 1,
              h: 1,
              capacity: { usedPoints: 1, capacityPoints: 4, over: 0, displayOnly: true },
              itemCount: 1,
              containerCount: 1,
              structureRevision: 1,
              label: "第 1 层",
              containers: [
                {
                  id: "box-1",
                  name: "证件盒",
                  depth: 0,
                  itemCount: 2,
                  children: [{ id: "box-child", name: "内格", depth: 1, itemCount: 1 }],
                },
              ],
            },
          ],
        },
      ],
    },
  ],
  inbox: { itemCount: 0, containerCount: 0 },
});

/** 进入格位 → 容器步骤。 */
function enterContainers(): void {
  fireEvent.click(screen.getByTestId("picker-room-room-1"));
  fireEvent.click(screen.getByTestId("picker-cabinet-cab-1"));
  fireEvent.click(screen.getByTestId("picker-cell-cell-1"));
}

describe("位置选择器", () => {
  it("格位层级在父盒下渲染子盒，父子可分别选择", () => {
    const onSelect = vi.fn();
    render(
      <PlacementPicker tree={TREE} selected={null} onSelect={onSelect} testIdPrefix="picker" />,
    );
    enterContainers();

    expect(screen.getByTestId("picker-children-box-1").textContent).toContain("内格");
    fireEvent.click(screen.getByTestId("picker-container-box-1"));
    expect(onSelect).toHaveBeenLastCalledWith({ containerId: "box-1" });
    fireEvent.click(screen.getByTestId("picker-container-box-child"));
    expect(onSelect).toHaveBeenLastCalledWith({ containerId: "box-child" });
  });

  it("子盒搜索命中完整路径，选中后展示完整已选路径", () => {
    const onSelect = vi.fn();
    render(
      <PlacementPicker
        tree={TREE}
        selected={{ containerId: "box-child" }}
        onSelect={onSelect}
        testIdPrefix="picker"
      />,
    );

    expect(screen.getByTestId("picker-selected").textContent).toContain(
      "书房 / 抽屉柜 / 第 1 层 / 证件盒 / 内格",
    );
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "内格" } });
    const result = screen.getByTestId("picker-result-container-box-child");
    expect(result.getAttribute("data-path")).toBe("书房 / 抽屉柜 / 第 1 层 / 证件盒 / 内格");
    fireEvent.click(result);
    expect(onSelect).toHaveBeenCalledWith({ containerId: "box-child" });
  });

  it("子盒为当前位置时标记「当前」", () => {
    render(
      <PlacementPicker
        tree={TREE}
        selected={null}
        current={{ containerId: "box-child" }}
        onSelect={vi.fn()}
        testIdPrefix="picker"
      />,
    );
    enterContainers();

    expect(screen.getByTestId("picker-container-box-child").textContent).toContain("当前");
    expect(screen.getByTestId("picker-container-box-1").textContent).not.toContain("当前");
  });
});
