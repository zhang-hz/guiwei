// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { LocationTreeResponse } from "@guiwei/shared";

import { PlatformProvider } from "../../../platform/PlatformContext";
import { AddLocationPicker } from "./AddLocationPicker";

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
                  itemCount: 1,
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

const EMPTY_TREE = LocationTreeResponse.parse({
  rooms: [{ id: "room-1", name: "书房", sortOrder: 0, cabinets: [] }],
  inbox: { itemCount: 0, containerCount: 0 },
});

function renderPicker(options: {
  tree?: LocationTreeResponse;
  noTree?: boolean;
  loading?: boolean;
  error?: boolean;
  current?: Parameters<typeof AddLocationPicker>[0]["current"];
} = {}) {
  const onSelect = vi.fn();
  const onClose = vi.fn();
  render(
    <MemoryRouter>
      <PlatformProvider kind="iphone">
        <AddLocationPicker
          open
          current={options.current ?? { kind: "inbox" }}
          tree={options.noTree ? undefined : options.tree ?? TREE}
          loading={options.loading ?? false}
          error={options.error ?? false}
          onClose={onClose}
          onSelect={onSelect}
        />
      </PlatformProvider>
    </MemoryRouter>,
  );
  return { onSelect, onClose };
}

describe("添加物品位置选择器", () => {
  it("房间 → 柜子 → 格位后底部确认，返回格位位置", async () => {
    const { onSelect, onClose } = renderPicker();
    await screen.findByTestId("add-location-sheet");

    fireEvent.click(screen.getByTestId("add-location-room-room-1"));
    fireEvent.click(await screen.findByTestId("add-location-cabinet-cab-1"));
    fireEvent.click(await screen.findByTestId("add-location-cell-cell-1"));
    const confirm = screen.getByTestId("add-location-confirm") as HTMLButtonElement;
    expect(confirm.textContent).toContain("确认选择「第 1 层」");
    fireEvent.click(confirm);

    expect(onSelect).toHaveBeenCalledWith({ kind: "cell", cellKey: "cell-1" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("选择收纳盒时补出所在格位键", async () => {
    const { onSelect } = renderPicker();
    await screen.findByTestId("add-location-sheet");
    fireEvent.click(screen.getByTestId("add-location-room-room-1"));
    fireEvent.click(await screen.findByTestId("add-location-cabinet-cab-1"));
    fireEvent.click(await screen.findByTestId("add-location-cell-cell-1"));
    fireEvent.click(await screen.findByTestId("add-location-container-box-1"));
    expect((screen.getByTestId("add-location-confirm") as HTMLButtonElement).textContent).toContain(
      "证件盒",
    );
    fireEvent.click(screen.getByTestId("add-location-confirm"));
    expect(onSelect).toHaveBeenCalledWith({
      kind: "container",
      containerId: "box-1",
      cellKey: "cell-1",
    });
  });

  it("格位层级显示子盒并可单独选择，回传子盒 id 与所在格位键", async () => {
    const { onSelect, onClose } = renderPicker();
    await screen.findByTestId("add-location-sheet");
    fireEvent.click(screen.getByTestId("add-location-room-room-1"));
    fireEvent.click(await screen.findByTestId("add-location-cabinet-cab-1"));
    fireEvent.click(await screen.findByTestId("add-location-cell-cell-1"));

    expect(screen.getByTestId("add-location-children-box-1").textContent).toContain("内格");
    fireEvent.click(screen.getByTestId("add-location-container-box-child"));
    expect((screen.getByTestId("add-location-confirm") as HTMLButtonElement).textContent).toContain(
      "确认选择「内格」",
    );
    fireEvent.click(screen.getByTestId("add-location-confirm"));

    expect(onSelect).toHaveBeenCalledWith({
      kind: "container",
      containerId: "box-child",
      cellKey: "cell-1",
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("当前在子盒时预选并展示完整父子路径", async () => {
    const { onSelect } = renderPicker({
      current: { kind: "container", containerId: "box-child", cellKey: "cell-1" },
    });
    await screen.findByTestId("add-location-sheet");

    expect(screen.getByTestId("add-location-selected").textContent).toContain(
      "书房 / 抽屉柜 / 第 1 层 / 证件盒 / 内格",
    );
    expect(
      (screen.getByTestId("add-location-confirm") as HTMLButtonElement).textContent,
    ).toContain("确认选择「内格」");
    fireEvent.click(screen.getByTestId("add-location-confirm"));
    expect(onSelect).toHaveBeenCalledWith({
      kind: "container",
      containerId: "box-child",
      cellKey: "cell-1",
    });
  });

  it("默认待归位可以直接确认；空位置树引导建柜", async () => {
    const { onSelect } = renderPicker({ tree: EMPTY_TREE });
    await screen.findByTestId("add-location-sheet");
    expect(screen.getByTestId("add-location-empty")).toBeTruthy();
    expect(screen.getByTestId("add-location-inbox").getAttribute("aria-pressed")).toBe("true");
    expect((screen.getByTestId("add-location-confirm") as HTMLButtonElement).textContent).toContain(
      "确认暂不归位",
    );
    fireEvent.click(screen.getByTestId("add-location-confirm"));
    expect(onSelect).toHaveBeenCalledWith({ kind: "inbox" });
  });

  it("位置树未加载且当前在容器内时禁用并解释，改选待归位后可保存", async () => {
    renderPicker({
      noTree: true,
      loading: true,
      current: { kind: "container", containerId: "box-1", cellKey: "cell-1" },
    });
    await screen.findByTestId("add-location-sheet");
    expect((screen.getByTestId("add-location-confirm") as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByTestId("add-location-notice").textContent).toContain("待归位");
    fireEvent.click(screen.getByTestId("add-location-inbox"));
    expect((screen.getByTestId("add-location-confirm") as HTMLButtonElement).disabled).toBe(false);
  });
});
