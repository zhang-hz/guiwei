// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClientProvider } from "@tanstack/react-query";
import {
  CabinetDTO,
  CabinetListResponse,
  ContainerDTO,
  ContainerListResponse,
  ItemListResponse,
  LocationTreeResponse,
  RoomListResponse,
  type ItemSummaryDTO,
} from "@guiwei/shared";

import { createAppQueryClient } from "../data/query/query-client";
import { createMemoryDataSource, createSessionFixture } from "../data/datasource/memory-datasource";
import { DataSourceProvider } from "../data/datasource/context";
import { PlatformProvider } from "../platform/PlatformContext";
import { SessionProvider } from "../app/providers/SessionProvider";
import { TrashScreen } from "./Trash";

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
});

const DAY = 24 * 60 * 60 * 1000;
const nowIso = () => new Date().toISOString();
const offset = (days: number) => new Date(Date.now() + days * DAY).toISOString();

/** 物品摘要夹具：回收站字段由参数控制。 */
function trashItem(
  id: string,
  name: string,
  purgeOffsetDays: number,
  cellKey: string | null = null,
): ItemSummaryDTO {
  return {
    id,
    name,
    categoryPath: "收纳 / 待整理",
    quantity: 1,
    unit: "件",
    status: "stored",
    cellKey,
    containerId: null,
    photos: [],
    model: null,
    isFavorite: false,
    inventory: null,
    deletedAt: new Date(Date.now() - 2 * DAY).toISOString(),
    purgeAt: offset(purgeOffsetDays),
    deletedBy: { id: "member-1", displayName: "林太" },
    version: 2,
    updatedAt: nowIso(),
  };
}

const NEAR = trashItem("item-near", "临期物品", 5);
const NORMAL = trashItem("item-normal", "普通物品", 20, "s0:r0:c0");
const EXPIRED = trashItem("item-expired", "已到期物品", -1);

const CABINET: CabinetDTO = CabinetDTO.parse({
  id: "cab-trash",
  roomId: "room-1",
  name: "旧书柜",
  template: "bookshelf",
  structure: {
    schema: "guiwei.cabinet/2",
    generatorVersion: 1,
    template: "bookshelf",
    dimsCm: { w: 80, h: 180, d: 45 },
    sections: [
      {
        id: "s0",
        widthRatio: 1,
        rows: [{ id: "r0", heightRatio: 1, kind: "shelf", slots: 2 }],
      },
    ],
    doors: { type: "none", count: 1 },
    material: { carcass: "cream", front: "cream", handle: "none" },
  },
  structureRevision: 1,
  generatorVersion: 1,
  version: 2,
  coverFileId: null,
  sortOrder: 0,
  note: null,
  deletedAt: new Date(Date.now() - 4 * DAY).toISOString(),
  createdAt: nowIso(),
  updatedAt: nowIso(),
});

const CONTAINER: ContainerDTO = ContainerDTO.parse({
  id: "cont-trash",
  cabinetId: "cab-trash",
  cabinetName: "旧书柜",
  cellKey: "s0:r0:c0",
  cellLabel: "第 1 层",
  parentContainerId: null,
  kind: "box",
  name: "旧零件盒",
  color: null,
  capacity: null,
  compartments: {},
  placement: { layer: 0, column: 0, units: 1 },
  depth: 0,
  version: 3,
  itemCount: 0,
  childCount: 0,
  deletedAt: new Date(Date.now() - 6 * DAY).toISOString(),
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
              containers: [],
            },
          ],
        },
      ],
    },
  ],
  inbox: { itemCount: 0, containerCount: 0 },
});

const ROOMS = RoomListResponse.parse({
  items: [
    {
      id: "room-1",
      name: "书房",
      icon: null,
      color: null,
      coverFileId: null,
      note: null,
      sortOrder: 0,
      version: 1,
      createdAt: nowIso(),
      updatedAt: nowIso(),
    },
  ],
});

/** 渲染回收站并注入内存数据源。 */
function renderTrash({
  entry = "/trash",
  items = [NEAR, NORMAL, EXPIRED],
  cabinets = [CABINET],
  containers = [CONTAINER],
  role = "owner",
  restoreItem,
  purgeItem,
  restoreAsset,
  purgeContainer,
}: {
  entry?: string;
  items?: ItemSummaryDTO[];
  cabinets?: CabinetDTO[];
  containers?: ContainerDTO[];
  role?: "owner" | "editor";
  restoreItem?: ReturnType<typeof vi.fn>;
  purgeItem?: ReturnType<typeof vi.fn>;
  restoreAsset?: ReturnType<typeof vi.fn>;
  purgeContainer?: ReturnType<typeof vi.fn>;
} = {}) {
  const restore =
    restoreItem ??
    vi.fn(async (itemId: string) => ({
      data: { item: { ...(items.find((item) => item.id === itemId) ?? NEAR), cellKey: "s0:r0:c0", containerId: null } },
      etag: null,
      replayed: false,
    }));
  const purge =
    purgeItem ?? vi.fn(async () => ({ data: undefined, etag: null, replayed: false }));
  const restoreTrashAsset =
    restoreAsset ?? vi.fn(async (id: string) => ({ data: { cabinet: { ...CABINET, id, deletedAt: null } }, etag: null, replayed: false }));
  const purgeTrashContainer =
    purgeContainer ?? vi.fn(async () => ({ data: undefined, etag: null, replayed: false }));
  const dataSource = createMemoryDataSource({
    items: {
      list: (async () => ({
        data: ItemListResponse.parse({ items, nextCursor: null, hasMore: false, total: items.length }),
        etag: null,
        notModified: false as const,
      })) as never,
      restore: restore as never,
      purge: purge as never,
    },
    cabinets: {
      list: async () => ({
        data: CabinetListResponse.parse({ items: cabinets }),
        etag: null,
        notModified: false as const,
      }),
      restore: restoreTrashAsset as never,
      getLocationTree: async () => ({ data: TREE, etag: null, notModified: false as const }),
    },
    containers: {
      list: async () => ({
        data: ContainerListResponse.parse({ items: containers }),
        etag: null,
        notModified: false as const,
      }),
      restore: restoreTrashAsset as never,
      purge: purgeTrashContainer as never,
    },
    rooms: {
      list: async () => ({ data: ROOMS, etag: null, notModified: false as const }),
    },
  });
  const queryClient = createAppQueryClient({ persistence: false });
  const app = document.createElement("div");
  app.className = "app";
  document.body.appendChild(app);
  render(
    <MemoryRouter initialEntries={[entry]}>
      <QueryClientProvider client={queryClient}>
        <DataSourceProvider dataSource={dataSource}>
          <PlatformProvider kind="iphone">
            <SessionProvider source={{ load: async () => createSessionFixture(role) }}>
              <TrashScreen />
            </SessionProvider>
          </PlatformProvider>
        </DataSourceProvider>
      </QueryClientProvider>
    </MemoryRouter>,
    { container: app },
  );
  return { restore, purge, restoreAsset: restoreTrashAsset, purgeContainer: purgeTrashContainer };
}

describe("回收站列表与保留期", () => {
  it("三个 tab 存在；剩余 ≤7 天转警示色，已到期项隐藏并提示自动清理", async () => {
    renderTrash();
    await screen.findByTestId("trash-row-item-near");

    expect(screen.getByTestId("trash-tab-items")).toBeTruthy();
    expect(screen.getByTestId("trash-tab-cabinets")).toBeTruthy();
    expect(screen.getByTestId("trash-tab-containers")).toBeTruthy();
    expect(screen.getByTestId("trash-retention-note").textContent).toContain("回收站保留 30 天");

    expect(screen.getByTestId("trash-days-item-near").textContent).toBe("剩余 5 天");
    expect(screen.getByTestId("trash-days-item-near").getAttribute("data-warning")).toBe("true");
    expect(screen.getByTestId("trash-days-item-normal").getAttribute("data-warning")).toBeNull();
    expect(screen.queryByTestId("trash-row-item-expired")).toBeNull();
    expect(screen.getByTestId("trash-expired-note").textContent).toContain("1 项已到期");
  });

  it("柜子/收纳盒 tab 展示原位置；柜子只恢复不提供彻底删除", async () => {
    renderTrash();
    await screen.findByTestId("trash-row-item-near");

    fireEvent.click(screen.getByTestId("trash-tab-cabinets"));
    const cabinetRow = await screen.findByTestId("trash-cabinet-row-cab-trash");
    expect(cabinetRow.textContent).toContain("书房 / 柜子");
    expect(screen.queryByTestId("trash-cabinet-purge-cab-trash")).toBeNull();

    fireEvent.click(screen.getByTestId("trash-tab-containers"));
    const containerRow = await screen.findByTestId("trash-container-row-cont-trash");
    expect(containerRow.textContent).toContain("旧书柜 / 第 1 层");
    expect(screen.getByTestId("trash-container-purge-cont-trash")).toBeTruthy();
  });

  it("各 tab 独立空态", async () => {
    const first = renderTrash({ items: [], cabinets: [], containers: [] });
    await screen.findByText("回收站是空的");
    first.restore.mockClear();

    cleanup();
    document.body.innerHTML = "";
    renderTrash({ entry: "/trash?tab=cabinets", items: [], cabinets: [], containers: [] });
    await screen.findByText("回收站里没有柜子");

    cleanup();
    document.body.innerHTML = "";
    renderTrash({ entry: "/trash?tab=containers", items: [], cabinets: [], containers: [] });
    await screen.findByText("回收站里没有收纳盒");
  });

  it("非管理员进入显示权限不足", async () => {
    renderTrash({ role: "editor" });
    await screen.findByText("只有家庭管理员可以查看回收站");
  });
});

describe("回收站批量操作", () => {
  it("批量恢复逐项展示成功与改为待归位", async () => {
    const restoreItem = vi.fn(async (itemId: string) => ({
      data: {
        item:
          itemId === "item-near"
            ? { ...NEAR, cellKey: null, containerId: null }
            : { ...NORMAL, cellKey: "s0:r0:c0", containerId: null },
      },
      etag: null,
      replayed: false,
    }));
    const { restore } = renderTrash({ restoreItem });
    await screen.findByTestId("trash-row-item-near");

    fireEvent.click(screen.getByTestId("trash-select-item-near"));
    fireEvent.click(screen.getByTestId("trash-select-item-normal"));
    expect(screen.getByTestId("trash-selection-count").textContent).toBe("2");
    fireEvent.click(screen.getByTestId("trash-batch-primary"));

    await screen.findByTestId("trash-batch-result");
    expect(screen.getByTestId("trash-batch-result-success").textContent).toContain("1");
    expect(screen.getByTestId("trash-batch-result-inbox").textContent).toContain("1");
    expect(screen.getByTestId("trash-batch-result-row-item-near").textContent).toContain(
      "原位置已不存在，已放入待归位",
    );
    expect(restore).toHaveBeenCalledTimes(2);
  });

  it("批量恢复失败项保留原因并可重试", async () => {
    let failOnce = true;
    const restoreItem = vi.fn(async (itemId: string) => {
      if (itemId === "item-normal" && failOnce) {
        failOnce = false;
        throw new Error("恢复失败：网络中断");
      }
      return {
        data: { item: { ...(itemId === "item-normal" ? NORMAL : NEAR), cellKey: "s0:r0:c0" } },
        etag: null,
        replayed: false,
      };
    });
    renderTrash({ restoreItem });
    await screen.findByTestId("trash-row-item-near");

    fireEvent.click(screen.getByTestId("trash-select-item-near"));
    fireEvent.click(screen.getByTestId("trash-select-item-normal"));
    fireEvent.click(screen.getByTestId("trash-batch-primary"));

    await screen.findByTestId("trash-batch-result");
    expect(screen.getByTestId("trash-batch-result-failed").textContent).toContain("1");
    expect(screen.getByTestId("trash-batch-result-row-item-normal").textContent).toContain("网络中断");

    fireEvent.click(screen.getByTestId("trash-batch-result-retry"));
    await waitFor(() =>
      expect(screen.getByTestId("trash-batch-result-failed").textContent).toContain("0"),
    );
    expect(screen.getByTestId("trash-batch-result-success").textContent).toContain("2");
  });

  it("批量彻底删除要求输入确认词「删除」后才提交", async () => {
    const { purge } = renderTrash();
    await screen.findByTestId("trash-row-item-near");

    fireEvent.click(screen.getByTestId("trash-select-item-near"));
    fireEvent.click(screen.getByTestId("trash-batch-secondary"));
    const confirm = await screen.findByTestId("trash-batch-purge-confirm-button");
    expect((confirm as HTMLButtonElement).disabled).toBe(true);

    fireEvent.change(screen.getByTestId("trash-batch-purge-input"), { target: { value: "删除" } });
    expect((screen.getByTestId("trash-batch-purge-confirm-button") as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(screen.getByTestId("trash-batch-purge-confirm-button"));

    await screen.findByTestId("trash-batch-result");
    expect(screen.getByTestId("trash-batch-result-success").textContent).toContain("1");
    expect(purge).toHaveBeenCalledTimes(1);
  });

  it("单件彻底删除同样需要输入记录名称", async () => {
    const { purge } = renderTrash();
    await screen.findByTestId("trash-row-item-near");

    fireEvent.click(screen.getByTestId("trash-purge-item-near"));
    await screen.findByTestId("trash-purge-confirm-item-near");
    expect((screen.getByTestId("trash-purge-confirm-button-item-near") as HTMLButtonElement).disabled).toBe(
      true,
    );
    fireEvent.change(screen.getByTestId("trash-purge-input-item-near"), {
      target: { value: "临期物品" },
    });
    expect((screen.getByTestId("trash-purge-confirm-button-item-near") as HTMLButtonElement).disabled).toBe(
      false,
    );
    fireEvent.click(screen.getByTestId("trash-purge-confirm-button-item-near"));
    await waitFor(() => expect(purge).toHaveBeenCalledWith("item-near"));
  });

  it("收纳盒单件彻底删除需要输入收纳盒名称", async () => {
    const { purgeContainer } = renderTrash({ entry: "/trash?tab=containers" });
    await screen.findByTestId("trash-container-row-cont-trash");

    fireEvent.click(screen.getByTestId("trash-container-purge-cont-trash"));
    await screen.findByTestId("trash-container-purge-confirm-cont-trash");
    fireEvent.change(screen.getByTestId("trash-container-purge-input-cont-trash"), {
      target: { value: "旧零件盒" },
    });
    fireEvent.click(screen.getByTestId("trash-container-purge-confirm-button-cont-trash"));
    await waitFor(() => expect(purgeContainer).toHaveBeenCalledWith("cont-trash"));
  });
});
