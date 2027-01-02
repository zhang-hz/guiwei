// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { LocationTreeResponse } from "@guiwei/shared";

import { PlacementTargetList } from "./PlacementTargetList";

afterEach(cleanup);

/** 空位置树：房间存在但没有柜子/格位。 */
const EMPTY_TREE = LocationTreeResponse.parse({
  rooms: [{ id: "room-1", name: "书房", sortOrder: 0, cabinets: [] }],
  inbox: { itemCount: 2, containerCount: 0 },
});

/** 有目标的位置树。 */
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
              key: "s0:r0:c0",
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
                  id: "cont-1",
                  name: "零件盒",
                  depth: 0,
                  itemCount: 1,
                  children: [{ id: "child-1", name: "小格", depth: 1, itemCount: 1 }],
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

describe("位置目标列表", () => {
  it("位置树加载中不误报空态", () => {
    render(
      <PlacementTargetList tree={undefined} onSelect={vi.fn()} testIdPrefix="inbox-move" />,
    );
    expect(screen.getByTestId("inbox-move-loading")).toBeTruthy();
    expect(screen.queryByTestId("inbox-move-empty")).toBeNull();
  });

  it("已加载但没有格位时展示空态文案与「去新建柜子」行动", () => {
    const onCreateCabinet = vi.fn();
    render(
      <PlacementTargetList
        tree={EMPTY_TREE}
        onSelect={vi.fn()}
        onCreateCabinet={onCreateCabinet}
        testIdPrefix="inbox-move"
      />,
    );
    expect(screen.getByTestId("inbox-move-empty").textContent).toContain(
      "还没有可用的格位。先新建柜子，或把物品放进收纳盒。",
    );
    fireEvent.click(screen.getByTestId("inbox-move-empty-create-cabinet"));
    expect(onCreateCabinet).toHaveBeenCalledTimes(1);
  });

  it("选择格位/收纳盒时回传目标与可读路径", () => {
    const onSelect = vi.fn();
    render(<PlacementTargetList tree={TREE} onSelect={onSelect} testIdPrefix="inbox-batch" />);
    fireEvent.click(screen.getByTestId("inbox-batch-cell-s0:r0:c0"));
    expect(onSelect).toHaveBeenLastCalledWith(
      { cellKey: "s0:r0:c0" },
      "书房 / 抽屉柜 / 第 1 层",
    );
    fireEvent.click(screen.getByTestId("inbox-batch-container-cont-1"));
    expect(onSelect).toHaveBeenLastCalledWith(
      { containerId: "cont-1" },
      "书房 / 抽屉柜 / 第 1 层 / 零件盒",
    );
  });

  it("子盒嵌套在父盒之后，回传子盒 id 与完整父子路径", () => {
    const onSelect = vi.fn();
    render(<PlacementTargetList tree={TREE} onSelect={onSelect} testIdPrefix="inbox-batch" />);
    const child = screen.getByTestId("inbox-batch-container-child-1");
    expect(child.getAttribute("data-parent-container-id")).toBe("cont-1");
    expect(child.textContent).toContain("父盒 零件盒");
    fireEvent.click(child);
    expect(onSelect).toHaveBeenLastCalledWith(
      { containerId: "child-1" },
      "书房 / 抽屉柜 / 第 1 层 / 零件盒 / 小格",
    );
  });

  it("提交中禁用目标按钮", () => {
    render(
      <PlacementTargetList tree={TREE} onSelect={vi.fn()} disabled testIdPrefix="inbox-move" />,
    );
    expect((screen.getByTestId("inbox-move-cell-s0:r0:c0") as HTMLButtonElement).disabled).toBe(true);
  });
});
