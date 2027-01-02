// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { LocationTreeResponse, type ItemMoveResponse } from "@guiwei/shared";

import { createAppQueryClient } from "../../../data/query/query-client";
import { createMemoryDataSource } from "../../../data/datasource/memory-datasource";
import { DataSourceProvider } from "../../../data/datasource/context";
import { AppError } from "../../../data/http/app-error";
import { RECENT_PLACEMENT_STORAGE_KEY, readRecentPlacementKeys } from "../../placement/recent";
import { makeItemDTO } from "../test-fixtures";
import { MoveItemSheet } from "./MoveItemSheet";

beforeEach(() => {
  document.body.innerHTML = '<div class="app"></div>';
  window.localStorage.clear();
});

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
  window.localStorage.clear();
});

/** 位置树：一个房间、一个柜子、两个格位，第一个格位有一个收纳盒。 */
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
            {
              key: "cell-2",
              kind: "shelf",
              x: 0,
              y: 1,
              w: 1,
              h: 1,
              capacity: { usedPoints: 0, capacityPoints: 6, over: 0, displayOnly: true },
              itemCount: 0,
              containerCount: 0,
              structureRevision: 1,
              label: "第 2 层",
              containers: [],
            },
          ],
        },
      ],
    },
  ],
  inbox: { itemCount: 2, containerCount: 0 },
});

const EMPTY_TREE = LocationTreeResponse.parse({
  rooms: [{ id: "room-1", name: "书房", sortOrder: 0, cabinets: [] }],
  inbox: { itemCount: 2, containerCount: 0 },
});

function renderSheet(
  options: {
    tree?: LocationTreeResponse;
    online?: boolean;
    canWrite?: boolean;
    moveReject?: unknown;
    onCreateCabinet?: () => void;
    itemOverrides?: Parameters<typeof makeItemDTO>[0];
  } = {},
) {
  const item = makeItemDTO({
    cellKey: null,
    containerId: null,
    status: "stored",
    ...options.itemOverrides,
  });
  const move = vi.fn(async (): Promise<{ data: ItemMoveResponse; etag: null; replayed: boolean }> => {
    if (options.moveReject) throw options.moveReject;
    return { data: {} as ItemMoveResponse, etag: null, replayed: false };
  });
  const dataSource = createMemoryDataSource({ items: { move } });
  const queryClient = createAppQueryClient({ persistence: false });
  const onClose = vi.fn();
  const onFeedback = vi.fn();
  render(
    <QueryClientProvider client={queryClient}>
      <DataSourceProvider dataSource={dataSource}>
        <MoveItemSheet
          open
          item={item}
          tree={options.tree === undefined ? TREE : options.tree}
          onClose={onClose}
          onFeedback={onFeedback}
          online={options.online ?? true}
          canWrite={options.canWrite ?? true}
          onCreateCabinet={options.onCreateCabinet}
        />
      </DataSourceProvider>
    </QueryClientProvider>,
  );
  return { item, move, onClose, onFeedback };
}

describe("归位/移动 Sheet", () => {
  it("默认提示先选位置，底部只有一颗确认按钮且未选择时禁用并解释", async () => {
    renderSheet();
    await screen.findByTestId("inbox-move-sheet");
    const confirm = screen.getByTestId("inbox-move-confirm") as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    expect(confirm.textContent).toContain("选择位置后确认");
    expect(screen.getByTestId("inbox-move-notice").textContent).toContain("请选择一个格位");
  });

  it("房间 → 柜子 → 格位可选；选中后只更新底部确认，不立即提交", async () => {
    const { move, onClose } = renderSheet();
    await screen.findByTestId("inbox-move-sheet");

    fireEvent.click(screen.getByTestId("inbox-move-room-room-1"));
    fireEvent.click(await screen.findByTestId("inbox-move-cabinet-cab-1"));
    fireEvent.click(await screen.findByTestId("inbox-move-cell-cell-1"));

    expect(move).not.toHaveBeenCalled();
    const confirm = screen.getByTestId("inbox-move-confirm") as HTMLButtonElement;
    expect(confirm.disabled).toBe(false);
    expect(confirm.textContent).toContain("确认归位到「第 1 层」");
    expect(screen.getByTestId("inbox-move-notice").textContent).toContain("书房 / 抽屉柜 / 第 1 层");

    fireEvent.click(confirm);
    await waitFor(() =>
      expect(move).toHaveBeenCalledWith("item-1", { to: { cellKey: "cell-1" } }, { ifMatch: 3 }),
    );
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(readRecentPlacementKeys()).toEqual(["cell:cell-1"]);
  });

  it("搜索完整路径后选择收纳盒，确认提交容器 id", async () => {
    const { move } = renderSheet();
    await screen.findByTestId("inbox-move-sheet");

    fireEvent.change(screen.getByRole("textbox"), { target: { value: "证件" } });
    const result = await screen.findByTestId("inbox-move-result-container-box-1");
    expect(result.getAttribute("data-path")).toBe("书房 / 抽屉柜 / 第 1 层 / 证件盒");
    fireEvent.click(result);
    expect((screen.getByTestId("inbox-move-confirm") as HTMLButtonElement).textContent).toContain(
      "证件盒",
    );
    fireEvent.click(screen.getByTestId("inbox-move-confirm"));
    await waitFor(() =>
      expect(move).toHaveBeenCalledWith("item-1", { to: { containerId: "box-1" } }, { ifMatch: 3 }),
    );
  });

  it("格位层级显示子盒并可选中；当前位置在子盒时只标记子盒", async () => {
    const { move, onClose } = renderSheet({
      itemOverrides: { cellKey: "cell-1", containerId: "box-child" },
    });
    await screen.findByTestId("inbox-move-sheet");
    fireEvent.click(screen.getByTestId("inbox-move-room-room-1"));
    fireEvent.click(await screen.findByTestId("inbox-move-cabinet-cab-1"));
    fireEvent.click(await screen.findByTestId("inbox-move-cell-cell-1"));

    expect(screen.getByTestId("inbox-move-children-box-1").textContent).toContain("内格");
    const child = screen.getByTestId("inbox-move-container-box-child");
    expect(child.textContent).toContain("当前");
    expect(screen.getByTestId("inbox-move-container-box-1").textContent).not.toContain("当前");

    fireEvent.click(child);
    expect(
      (screen.getByTestId("inbox-move-confirm") as HTMLButtonElement).textContent,
    ).toContain("确认归位到「内格」");
    expect(screen.getByTestId("inbox-move-notice").textContent).toContain(
      "书房 / 抽屉柜 / 第 1 层 / 证件盒 / 内格",
    );
    fireEvent.click(screen.getByTestId("inbox-move-confirm"));
    await waitFor(() =>
      expect(move).toHaveBeenCalledWith(
        "item-1",
        { to: { containerId: "box-child" } },
        { ifMatch: 3 },
      ),
    );
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(readRecentPlacementKeys()).toEqual(["container:box-child"]);
  });

  it("搜索子盒命中完整父子路径并提交子盒 id", async () => {
    const { move } = renderSheet();
    await screen.findByTestId("inbox-move-sheet");

    fireEvent.change(screen.getByRole("textbox"), { target: { value: "内格" } });
    const result = await screen.findByTestId("inbox-move-result-container-box-child");
    expect(result.getAttribute("data-path")).toBe("书房 / 抽屉柜 / 第 1 层 / 证件盒 / 内格");
    fireEvent.click(result);
    fireEvent.click(screen.getByTestId("inbox-move-confirm"));
    await waitFor(() =>
      expect(move).toHaveBeenCalledWith(
        "item-1",
        { to: { containerId: "box-child" } },
        { ifMatch: 3 },
      ),
    );
  });

  it("待归位是显式选择，确认后提交 inbox", async () => {
    const { move } = renderSheet();
    await screen.findByTestId("inbox-move-sheet");
    fireEvent.click(screen.getByTestId("inbox-move-inbox"));
    expect((screen.getByTestId("inbox-move-confirm") as HTMLButtonElement).textContent).toContain(
      "确认移到待归位",
    );
    fireEvent.click(screen.getByTestId("inbox-move-confirm"));
    await waitFor(() =>
      expect(move).toHaveBeenCalledWith("item-1", { to: { inbox: true } }, { ifMatch: 3 }),
    );
  });

  it("离线/只读时确认按钮禁用并解释", async () => {
    renderSheet({ online: false });
    await screen.findByTestId("inbox-move-sheet");
    expect((screen.getByTestId("inbox-move-confirm") as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByTestId("inbox-move-notice").textContent).toContain("离线");
    cleanup();

    document.body.innerHTML = '<div class="app"></div>';
    renderSheet({ canWrite: false });
    await screen.findByTestId("inbox-move-sheet");
    expect(screen.getByTestId("inbox-move-notice").textContent).toContain("只读");
  });

  it("最近位置从本地记忆恢复，且只展示当前树里仍存在的目标", async () => {
    window.localStorage.setItem(
      RECENT_PLACEMENT_STORAGE_KEY,
      JSON.stringify(["cell:cell-2", "container:box-child", "cell:gone"]),
    );
    renderSheet();
    await screen.findByTestId("inbox-move-sheet");
    expect(screen.getByTestId("inbox-move-recent")).toBeTruthy();
    expect(screen.getByTestId("inbox-move-recent-cell:cell-2").textContent).toContain("第 2 层");
    const childRecent = screen.getByTestId("inbox-move-recent-container:box-child");
    expect(childRecent.getAttribute("data-path")).toBe(
      "书房 / 抽屉柜 / 第 1 层 / 证件盒 / 内格",
    );
    expect(screen.queryByTestId("inbox-move-recent-cell:gone")).toBeNull();
  });

  it("空位置树保留待归位并引导建柜", async () => {
    const onCreateCabinet = vi.fn();
    renderSheet({ tree: EMPTY_TREE, onCreateCabinet });
    await screen.findByTestId("inbox-move-sheet");
    expect(screen.getByTestId("inbox-move-empty").textContent).toContain(
      "还没有可用的格位。先新建柜子，或把物品放进收纳盒。",
    );
    fireEvent.click(screen.getByTestId("inbox-move-empty-create-cabinet"));
    expect(onCreateCabinet).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("inbox-move-inbox")).toBeTruthy();
  });

  it("409 显示可读原因并保留选择供重试", async () => {
    const { move } = renderSheet({
      moveReject: new AppError({ code: "CONFLICT", status: 409, title: "版本冲突" }),
    });
    await screen.findByTestId("inbox-move-sheet");
    fireEvent.click(screen.getByTestId("inbox-move-inbox"));
    fireEvent.click(screen.getByTestId("inbox-move-confirm"));
    await screen.findByTestId("inbox-move-error");
    expect(screen.getByTestId("inbox-move-error").textContent).toContain("家人刚修改");
    expect((screen.getByTestId("inbox-move-confirm") as HTMLButtonElement).disabled).toBe(false);
    expect(move).toHaveBeenCalledTimes(1);
  });
});
