// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import {
  CabinetDTO,
  Room as RoomSchema,
  type CabinetDTO as Cabinet,
  type Room,
} from "@guiwei/shared";

import { DataSourceProvider } from "../../../data/datasource/context";
import { createMemoryDataSource } from "../../../data/datasource/memory-datasource";
import type { CabinetsApi, RoomsApi } from "../../../data/datasource/types";
import { createAppQueryClient } from "../../../data/query/query-client";
import CabinetsView from "./CabinetsView";

afterEach(cleanup);

/** 柜体夹具（两分区三层）。 */
function cabinet(overrides: Record<string, unknown> = {}): Cabinet {
  return CabinetDTO.parse({
    id: "cab-1",
    roomId: "room-bed",
    name: "次卧衣柜",
    template: "wardrobe",
    structure: {
      schema: "guiwei.cabinet/2",
      generatorVersion: 1,
      template: "wardrobe",
      dimsCm: { w: 180, h: 220, d: 60 },
      sections: [
        {
          id: "s1",
          widthRatio: 0.5,
          rows: [
            { id: "r1", heightRatio: 0.5, kind: "shelf", slots: 2 },
            { id: "r2", heightRatio: 0.5, kind: "hanging", slots: 1 },
          ],
        },
        {
          id: "s2",
          widthRatio: 0.5,
          rows: [{ id: "r3", heightRatio: 1, kind: "drawer", slots: 1 }],
        },
      ],
      doors: { type: "hinged", count: 2, handle: "edge" },
      material: { carcass: "cream", front: "cream", handle: "metal" },
      options: { showBackPanel: true, skirtingCm: 0 },
    },
    structureRevision: 1,
    generatorVersion: 1,
    version: 2,
    coverFileId: null,
    sortOrder: 0,
    note: null,
    deletedAt: null,
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-02T00:00:00Z",
    ...overrides,
  });
}

function room(id: string, name: string): Room {
  return RoomSchema.parse({
    id,
    name,
    sortOrder: 0,
    version: 1,
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
  });
}

/** 渲染柜子视图（注入内存查询）。 */
function renderView(cabinets: Cabinet[], rooms: Room[]) {
  const dataSource = createMemoryDataSource({
    rooms: {
      list: async () => ({ data: { items: rooms }, etag: null }),
    } as unknown as Partial<RoomsApi>,
    cabinets: {
      list: async () => ({ data: { items: cabinets }, etag: null }),
      getLocationTree: async () => ({
        data: {
          rooms: rooms.map((entry) => ({
            ...entry,
            cabinets: [],
          })),
          inbox: { itemCount: 0, containerCount: 0 },
        },
        etag: null,
      }),
    } as unknown as Partial<CabinetsApi>,
  });
  const queryClient = createAppQueryClient();
  render(
    <QueryClientProvider client={queryClient}>
      <DataSourceProvider dataSource={dataSource}>
        <MemoryRouter initialEntries={["/admin/cabinets"]}>
          <CabinetsView />
        </MemoryRouter>
      </DataSourceProvider>
    </QueryClientProvider>,
  );
}

describe("柜子视图", () => {
  it("渲染根锚点与列表行，点行打开 Inspector", async () => {
    renderView([cabinet()], [room("room-bed", "次卧")]);

    expect(screen.getByTestId("admin-view-cabinets")).toBeTruthy();
    const row = await screen.findByTestId("admin-row-cab-1");
    expect(row.dataset.rowId).toBe("cab-1");
    expect(screen.getByText("次卧衣柜")).toBeTruthy();

    fireEvent.click(row);
    const inspector = await screen.findByTestId("admin-inspector");
    expect(inspector.textContent).toContain("次卧衣柜");
    expect(screen.getByTestId("admin-inspector-summary").textContent).toContain("次卧");
  });

  it("搜索提交后只剩匹配行，清空可还原", async () => {
    renderView([cabinet(), cabinet({ id: "cab-2", name: "厨房吊柜" })], [
      room("room-bed", "次卧"),
      room("room-kitchen", "厨房"),
    ]);

    const search = await screen.findByTestId("admin-filter-search");
    fireEvent.change(search, { target: { value: "厨房" } });
    fireEvent.click(screen.getByTestId("admin-filter-submit"));

    await waitFor(() => expect(screen.queryByTestId("admin-row-cab-1")).toBeNull());
    expect(screen.getByTestId("admin-row-cab-2")).toBeTruthy();

    fireEvent.click(screen.getByTestId("admin-filter-clear"));
    await waitFor(() => expect(screen.getByTestId("admin-row-cab-1")).toBeTruthy());
  });

  it("新建按钮打开柜子对话框", async () => {
    renderView([cabinet()], [room("room-bed", "次卧")]);

    fireEvent.click(await screen.findByTestId("admin-cabinet-create"));
    expect(await screen.findByTestId("admin-cabinet-dialog")).toBeTruthy();
    expect(screen.getByTestId("admin-cabinet-name")).toBeTruthy();
  });

  it("柜子尺寸的 cm 位于步进器框内，标签不带单位", async () => {
    renderView([cabinet()], [room("room-bed", "次卧")]);
    fireEvent.click(await screen.findByTestId("admin-cabinet-create"));
    await screen.findByTestId("admin-cabinet-dialog");

    const labels = { width: "宽", height: "高", depth: "深" } as const;
    for (const key of ["width", "height", "depth"] as const) {
      const root = screen.getByTestId(`admin-cabinet-${key}`);
      const suffix = root.querySelector(".field-affix__suffix");
      expect(suffix?.textContent).toBe("cm");
      expect(suffix?.getAttribute("aria-hidden")).toBe("true");
      expect(root.querySelectorAll(".field-affix__suffix")).toHaveLength(1);
      // 单位只在控件框内：控件容器除 NumberStepper 根节点外没有外置节点。
      expect(root.parentElement?.children).toHaveLength(1);
      expect(root.parentElement?.firstElementChild).toBe(root);
      const field = root.closest(".form-field");
      const label = field?.querySelector(".form-field__label");
      expect(label?.textContent).toBe(labels[key]);
      expect(label?.textContent).not.toContain("cm");
      expect(field?.querySelector(".form-field__hint")?.textContent).toContain("范围");
    }
  });
});
