// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { QueryClientProvider } from "@tanstack/react-query";
import {
  CabinetDTO,
  CabinetListResponse,
  RoomListResponse,
  RoomResponse,
  type Room,
} from "@guiwei/shared";

import { createAppQueryClient } from "../data/query/query-client";
import { createMemoryDataSource, createSessionFixture } from "../data/datasource/memory-datasource";
import { DataSourceProvider } from "../data/datasource/context";
import { PlatformProvider } from "../platform/PlatformContext";
import { SessionProvider, type SessionSource } from "../app/providers/SessionProvider";
import { AppError } from "../data/http/app-error";
import { RoomsScreen } from "./Rooms";

beforeEach(() => {
  document.body.innerHTML = '<div class="app"></div>';
});

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
});

const ROOMS = RoomListResponse.parse({
  items: [
    {
      id: "room-1",
      name: "玄关",
      icon: "living",
      color: "#c9805c",
      note: "出门常带",
      sortOrder: 1,
      coverFileId: null,
      version: 2,
      createdAt: "2026-01-01T00:00:00Z",
      updatedAt: "2026-01-01T00:00:00Z",
    },
    {
      id: "room-2",
      name: "书房",
      icon: "study",
      color: "#7d8f72",
      note: null,
      sortOrder: 2,
      coverFileId: null,
      version: 1,
      createdAt: "2026-01-01T00:00:00Z",
      updatedAt: "2026-01-01T00:00:00Z",
    },
  ],
});

const CABINET = CabinetDTO.parse({
  id: "cab-1",
  roomId: "room-1",
  name: "玄关柜",
  template: "wardrobe",
  structure: {
    schema: "guiwei.cabinet/2",
    generatorVersion: 1,
    template: "wardrobe",
    dimsCm: { w: 120, h: 200, d: 40 },
    sections: [
      {
        id: "s0",
        widthRatio: 1,
        rows: [{ id: "r0", heightRatio: 1, kind: "shelf", slots: 1 }],
      },
    ],
    doors: { type: "none", count: 1, handle: "edge" },
    material: { carcass: "cream", front: "cream", handle: "metal" },
    options: { showBackPanel: true, skirtingCm: 0 },
  },
  structureRevision: 1,
  generatorVersion: 1,
  version: 1,
  coverFileId: null,
  sortOrder: 1,
  note: null,
  deletedAt: null,
  createdAt: "2026-01-01T00:00:00Z",
  updatedAt: "2026-01-01T00:00:00Z",
});

function LocationProbe() {
  const location = useLocation();
  return <span data-testid="location-probe">{location.pathname}</span>;
}

function renderRooms({
  role = "owner",
  rooms = ROOMS.items,
  cabinets = [CABINET],
  reorder,
  patch,
  create,
}: {
  role?: "owner" | "viewer";
  rooms?: Room[];
  cabinets?: CabinetDTO[];
  reorder?: ReturnType<typeof vi.fn>;
  patch?: ReturnType<typeof vi.fn>;
  create?: ReturnType<typeof vi.fn>;
} = {}) {
  const reorderMock =
    reorder ??
    vi.fn(async (input: { ids: string[] }) => ({
      data: RoomListResponse.parse({
        items: input.ids.map((id) => rooms.find((room) => room.id === id)).filter(Boolean),
      }),
      etag: null,
      replayed: false,
    }));
  const patchMock =
    patch ??
    vi.fn(async (roomId: string, body: Partial<Room>) => {
      const room = rooms.find((entry) => entry.id === roomId)!;
      return {
        data: RoomResponse.parse({ room: { ...room, ...body, version: room.version + 1 } }),
        etag: null,
        replayed: false,
      };
    });
  const createMock =
    create ??
    vi.fn(async (input: Partial<Room>) => ({
      data: RoomResponse.parse({
        room: {
          id: "room-new",
          name: input.name ?? "新房间",
          icon: input.icon ?? null,
          color: input.color ?? null,
          note: input.note ?? null,
          sortOrder: input.sortOrder ?? 3,
          coverFileId: null,
          version: 1,
          createdAt: "2026-01-01T00:00:00Z",
          updatedAt: "2026-01-01T00:00:00Z",
        },
      }),
      etag: null,
      replayed: false,
    }));
  const dataSource = createMemoryDataSource({
    rooms: {
      list: async () => ({ data: RoomListResponse.parse({ items: rooms }), etag: null, notModified: false }),
      reorder: reorderMock as never,
      patch: patchMock as never,
      create: createMock as never,
      remove: vi.fn(async () => ({ data: undefined, etag: null, replayed: false })) as never,
    },
    cabinets: {
      list: async () => ({
        data: CabinetListResponse.parse({ items: cabinets }),
        etag: null,
        notModified: false,
      }),
    },
  });
  const queryClient = createAppQueryClient({ persistence: false });
  const source: SessionSource = { load: async () => createSessionFixture(role) };
  const app = document.createElement("div");
  app.className = "app";
  document.body.appendChild(app);
  render(
    <MemoryRouter initialEntries={["/spaces", "/rooms"]}>
      <QueryClientProvider client={queryClient}>
        <DataSourceProvider dataSource={dataSource}>
          <PlatformProvider kind="iphone">
            <SessionProvider source={source}>
              <RoomsScreen />
              <LocationProbe />
            </SessionProvider>
          </PlatformProvider>
        </DataSourceProvider>
      </QueryClientProvider>
    </MemoryRouter>,
    { container: app },
  );
  return { reorder: reorderMock, patch: patchMock, create: createMock };
}

describe("房间管理页", () => {
  it("列出房间图标、柜子数与备注，并说明排序方式", async () => {
    renderRooms();
    const row = await screen.findByTestId("room-row-room-1");
    expect(within(row).getByText("玄关")).toBeTruthy();
    expect(row.textContent).toContain("1 个柜子");
    expect(row.textContent).toContain("出门常带");
    expect(screen.getByText(/拖动或上下移动/)).toBeTruthy();
    expect(screen.getByTestId("room-row-room-2")).toBeTruthy();
  });

  it("空房间列表展示 PageState 空态与新建入口", async () => {
    renderRooms({ rooms: [], cabinets: [] });
    expect(await screen.findByText("还没有房间")).toBeTruthy();
    expect(screen.getByText("新建房间")).toBeTruthy();
    expect(screen.queryByTestId("room-row-room-1")).toBeNull();
  });

  it("返回空间页（NavBar 返回）", async () => {
    renderRooms();
    await screen.findByTestId("room-row-room-1");
    fireEvent.click(screen.getByLabelText("返回"));
    await waitFor(() => expect(screen.getByTestId("location-probe").textContent).toBe("/spaces"));
  });

  it("上移/下移提交覆盖全集的排序；触摸端不启用 HTML5 拖动", async () => {
    const { reorder } = renderRooms();
    const row = await screen.findByTestId("room-row-room-1");
    // 手机壳层用上移/下移按钮排序：HTML5 DnD 在触摸端不可用，不应伪装可拖。
    expect(row.getAttribute("draggable")).not.toBe("true");
    fireEvent.click(screen.getByTestId("room-down-room-1"));
    await waitFor(() => expect(reorder).toHaveBeenCalledWith({ ids: ["room-2", "room-1"] }));
  });

  it("编辑房间：图标/名称/说明可保存，PATCH 携带 If-Match 版本和变化字段", async () => {
    const { patch } = renderRooms();
    await screen.findByTestId("room-row-room-1");
    fireEvent.click(screen.getByTestId("room-edit-room-1"));
    const name = await screen.findByTestId("room-editor-name");
    expect((name as HTMLInputElement).value).toBe("玄关");
    fireEvent.change(name, { target: { value: "门厅" } });
    fireEvent.click(screen.getByTestId("room-editor-icon-kitchen"));
    fireEvent.change(screen.getByTestId("room-editor-note"), {
      target: { value: "雨伞与钥匙" },
    });
    fireEvent.click(screen.getByTestId("room-editor-save"));
    await waitFor(() =>
      expect(patch).toHaveBeenCalledWith(
        "room-1",
        expect.objectContaining({ name: "门厅", icon: "kitchen", note: "雨伞与钥匙" }),
        expect.objectContaining({ ifMatch: 2 }),
      ),
    );
    expect(await screen.findByTestId("rooms-feedback")).toBeTruthy();
  });

  it("重名只提示不阻止创建：一次保存即提交", async () => {
    const { create } = renderRooms();
    await screen.findByTestId("room-row-room-1");
    fireEvent.click(screen.getByLabelText("新建房间"));
    fireEvent.change(await screen.findByTestId("room-editor-name"), {
      target: { value: "玄关" },
    });
    expect(screen.getByTestId("room-editor-duplicate")).toBeTruthy();
    fireEvent.click(screen.getByTestId("room-editor-save"));
    await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
  });

  it("删除房间走共享确认层；含柜子的房间被阻止并说明原因", async () => {
    renderRooms({ rooms: [ROOMS.items[0]!], cabinets: [] });
    await screen.findByTestId("room-row-room-1");
    fireEvent.click(screen.getByTestId("room-edit-room-1"));
    fireEvent.click(await screen.findByTestId("room-editor-delete"));
    expect(screen.getByTestId("room-delete-confirm-description").textContent).toContain("不可恢复");
    cleanup();
    renderRooms({ rooms: [ROOMS.items[0]!], cabinets: [CABINET] });
    await screen.findByTestId("room-row-room-1");
    fireEvent.click(screen.getByTestId("room-edit-room-1"));
    expect(await screen.findByTestId("room-editor-delete-blocked")).toBeTruthy();
    expect((screen.getByTestId("room-editor-delete") as HTMLButtonElement).disabled).toBe(true);
  });

  it("viewer 只读：新建入口给出原因，不渲染排序按钮与可写表单", async () => {
    renderRooms({ role: "viewer" });
    await screen.findByTestId("room-row-room-1");
    fireEvent.click(screen.getByLabelText("你是只读成员，不能新建房间"));
    expect(screen.getByTestId("rooms-feedback").textContent).toContain("只读成员");
    expect(screen.queryByTestId("room-up-room-1")).toBeNull();
    fireEvent.click(screen.getByTestId("room-edit-room-1"));
    expect(screen.getByTestId("rooms-feedback").textContent).toContain("只读成员");
  });

  it("排序 409 提示家人修改并重取列表", async () => {
    const reorder = vi.fn(async () => {
      throw new AppError({ code: "CONFLICT", status: 409, title: "冲突" });
    });
    renderRooms({ reorder });
    await screen.findByTestId("room-row-room-1");
    fireEvent.click(screen.getByTestId("room-down-room-1"));
    await waitFor(() => expect(screen.getByTestId("rooms-feedback").textContent).toContain("家人刚修改过"));
  });
});

