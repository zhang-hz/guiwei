// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { QueryClientProvider } from "@tanstack/react-query";
import {
  ItemListResponse,
  LocationTreeResponse,
  type ItemMoveResponse,
  type ItemSummaryDTO,
  type MoveItemRequest,
} from "@guiwei/shared";

import { createAppQueryClient } from "../data/query/query-client";
import { createMemoryDataSource, createSessionFixture } from "../data/datasource/memory-datasource";
import { DataSourceProvider } from "../data/datasource/context";
import { PlatformProvider } from "../platform/PlatformContext";
import { SessionProvider, type SessionSource } from "../app/providers/SessionProvider";
import { AppError } from "../data/http/app-error";
import { InboxScreen } from "./Inbox";

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
});

/** 物品摘要夹具。 */
function inboxItem(id: string, name: string, version = 1): ItemSummaryDTO {
  return {
    id,
    name,
    categoryPath: "收纳 / 待整理",
    quantity: 1,
    unit: "件",
    status: "stored",
    cellKey: null,
    containerId: null,
    photos: [],
    model: null,
    isFavorite: false,
    inventory: null,
    deletedAt: null,
    purgeAt: null,
    deletedBy: null,
    version,
    updatedAt: "2026-01-01T00:00:00Z",
  };
}

/** 有可移动目标的位置树。 */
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
              itemCount: 0,
              containerCount: 0,
              structureRevision: 1,
              label: "第 1 层",
              containers: [
                {
                  id: "box-1",
                  name: "证件盒",
                  depth: 0,
                  itemCount: 0,
                  children: [{ id: "box-child", name: "内格", depth: 1, itemCount: 0 }],
                },
              ],
            },
          ],
        },
      ],
    },
  ],
  inbox: { itemCount: 3, containerCount: 0 },
});

/** 空位置树：已有房间但无柜子/格位。 */
const EMPTY_TREE = LocationTreeResponse.parse({
  rooms: [{ id: "room-1", name: "书房", sortOrder: 0, cabinets: [] }],
  inbox: { itemCount: 3, containerCount: 0 },
});

/** 当前位置探针：让 MemoryRouter 的导航结果可断言。 */
function LocationProbe() {
  const location = useLocation();
  return <span data-testid="location-probe">{location.pathname}</span>;
}

/** 渲染页面：注入内存 DataSource 与会话。 */
function renderInbox({
  tree = TREE,
  items = [inboxItem("item-a", "护照"), inboxItem("item-b", "充电器"), inboxItem("item-c", "保温杯")],
  listCalls,
  move,
  role = "owner",
}: {
  tree?: LocationTreeResponse;
  items?: ItemSummaryDTO[];
  listCalls?: ReturnType<typeof vi.fn>;
  move?: ReturnType<typeof vi.fn>;
  role?: "owner" | "viewer";
}) {
  const list = listCalls ?? vi.fn(async () => ({
    data: ItemListResponse.parse({ items, nextCursor: null, hasMore: false, total: items.length }),
    etag: null,
    notModified: false as const,
  }));
  const moveMock =
    move ??
    vi.fn(async () => ({
      data: {} as ItemMoveResponse,
      etag: null,
      replayed: false,
    }));
  const dataSource = createMemoryDataSource({
    items: {
      list: list as never,
      move: moveMock as never,
    },
    cabinets: {
      getLocationTree: async () => ({ data: tree, etag: null, notModified: false as const }),
    },
  });
  const queryClient = createAppQueryClient({ persistence: false });
  const app = document.createElement("div");
  app.className = "app";
  document.body.appendChild(app);
  const source: SessionSource = { load: async () => createSessionFixture(role) };
  render(
    <MemoryRouter initialEntries={["/inbox"]}>
      <QueryClientProvider client={queryClient}>
        <DataSourceProvider dataSource={dataSource}>
          <PlatformProvider kind="iphone">
            <SessionProvider source={source}>
              <InboxScreen />
              <LocationProbe />
            </SessionProvider>
          </PlatformProvider>
        </DataSourceProvider>
      </QueryClientProvider>
    </MemoryRouter>,
    { container: app },
  );
  return { list, move: moveMock };
}

describe("待归位多选与批量归位", () => {
  it("勾选、Shift 范围与 ⌘ 追加生成底部「已选 N 件」", async () => {
    renderInbox({});
    await screen.findByTestId("inbox-row-item-a");

    fireEvent.click(screen.getByTestId("inbox-select-item-a"));
    expect(screen.getByTestId("inbox-selection-count").textContent).toBe("1");
    expect(screen.getByTestId("inbox-batch-primary").textContent).toBe("归位到…");

    fireEvent.click(screen.getByTestId("inbox-select-item-c"), { shiftKey: true });
    expect(screen.getByTestId("inbox-selection-count").textContent).toBe("3");

    fireEvent.click(screen.getByTestId("inbox-select-item-b"), { metaKey: true });
    expect(screen.getByTestId("inbox-selection-count").textContent).toBe("2");
    expect(screen.getByTestId("inbox-select-item-b").getAttribute("aria-checked")).toBe("false");
  });

  it("长按进入多选并选中按下的行", async () => {
    renderInbox({});
    const row = await screen.findByTestId("inbox-row-item-a");
    fireEvent.pointerDown(row, { pointerType: "touch", clientX: 10, clientY: 10 });
    await waitFor(() => expect(screen.getByTestId("inbox-selection-count").textContent).toBe("1"));
    expect(screen.getByTestId("inbox-select-item-a").getAttribute("aria-checked")).toBe("true");
  });

  it("批量失败项保留原因并可重试，重试成功后计数归零", async () => {
    let failOnce = true;
    const move = vi.fn(async (itemId: string) => {
      if (itemId === "item-b" && failOnce) {
        failOnce = false;
        throw new AppError({ code: "CONFLICT", status: 409, title: "版本冲突" });
      }
      return { data: {} as ItemMoveResponse, etag: null, replayed: false };
    });
    renderInbox({ move });
    await screen.findByTestId("inbox-row-item-a");

    fireEvent.click(screen.getByTestId("inbox-select-item-a"));
    fireEvent.click(screen.getByTestId("inbox-select-item-b"));
    fireEvent.click(screen.getByTestId("inbox-batch-primary"));

    const cell = await screen.findByTestId("inbox-batch-cell-s0:r0:c0");
    fireEvent.click(cell);

    await screen.findByTestId("inbox-batch-result");
    expect(screen.getByTestId("inbox-batch-result-success").textContent).toContain("1");
    expect(screen.getByTestId("inbox-batch-result-failed").textContent).toContain("1");
    expect(screen.getByTestId("inbox-batch-result-row-item-b").textContent).toContain("其他成员修改");
    expect(screen.getByTestId("inbox-batch-result-retry")).toBeTruthy();

    fireEvent.click(screen.getByTestId("inbox-batch-result-retry"));
    await waitFor(() =>
      expect(screen.getByTestId("inbox-batch-result-failed").textContent).toContain("0"),
    );
    expect(screen.getByTestId("inbox-batch-result-success").textContent).toContain("2");
    expect(screen.queryByTestId("inbox-batch-result-retry")).toBeNull();
  });

  it("批量归位可选子盒，逐项提交子盒 containerId", async () => {
    const move = vi.fn(async (_itemId: string, _input: MoveItemRequest) => ({
      data: {} as ItemMoveResponse,
      etag: null,
      replayed: false,
    }));
    renderInbox({ move });
    await screen.findByTestId("inbox-row-item-a");

    fireEvent.click(screen.getByTestId("inbox-select-item-a"));
    fireEvent.click(screen.getByTestId("inbox-select-item-b"));
    fireEvent.click(screen.getByTestId("inbox-batch-primary"));
    const child = await screen.findByTestId("inbox-batch-container-box-child");
    expect(child.textContent).toContain("父盒 证件盒");
    fireEvent.click(child);

    await waitFor(() => expect(move).toHaveBeenCalledTimes(2));
    for (const call of move.mock.calls) {
      expect(call[1]).toEqual({ to: { containerId: "box-child" } });
    }
  });

  it("空位置树的批量选择器展示空态与「去新建柜子」行动", async () => {
    renderInbox({ tree: EMPTY_TREE });
    await screen.findByTestId("inbox-row-item-a");
    fireEvent.click(screen.getByTestId("inbox-select-item-a"));
    fireEvent.click(screen.getByTestId("inbox-batch-primary"));

    const empty = await screen.findByTestId("inbox-batch-empty");
    expect(empty.textContent).toContain("还没有可用的格位。先新建柜子，或把物品放进收纳盒。");
    fireEvent.click(screen.getByTestId("inbox-batch-empty-create-cabinet"));
    await waitFor(() =>
      expect(screen.getByTestId("location-probe").textContent).toBe("/new-cabinet"),
    );
  });

  it("单件移动 Sheet 在空位置树时同样给出空态与「去新建柜子」", async () => {
    renderInbox({ tree: EMPTY_TREE });
    await screen.findByTestId("inbox-row-item-a");
    fireEvent.click(screen.getByTestId("inbox-move-item-a"));

    const sheet = await screen.findByTestId("inbox-move-sheet");
    expect(sheet.textContent).toContain("还没有可用的格位。先新建柜子，或把物品放进收纳盒。");
    expect(screen.getByTestId("inbox-move-inbox")).toBeTruthy();
    fireEvent.click(screen.getByTestId("inbox-move-empty-create-cabinet"));
    await waitFor(() =>
      expect(screen.getByTestId("location-probe").textContent).toBe("/new-cabinet"),
    );
  });

  it("viewer 只读：选择入口禁用并展示原因", async () => {
    renderInbox({ role: "viewer" });
    await screen.findByTestId("inbox-permission-notice");
    expect((screen.getByTestId("inbox-select-mode") as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByTestId("inbox-select-item-a") as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByTestId("inbox-move-item-a").getAttribute("title")).toContain("只读");
  });
});
