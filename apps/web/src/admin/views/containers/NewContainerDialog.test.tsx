// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import type { CabinetDTO, ContainerDTO, CreateContainerResponse } from "@guiwei/shared";

import { createAppQueryClient } from "../../../data/query/query-client";
import { createMemoryDataSource } from "../../../data/datasource/memory-datasource";
import { DataSourceProvider } from "../../../data/datasource/context";
import type { CabinetsApi, CellsApi } from "../../../data/datasource/types";
import { NewContainerDialog } from "./NewContainerDialog";

beforeEach(() => {
  document.body.innerHTML = '<div data-admin-console></div>';
});

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
});

const CABINET = {
  id: "cab-1",
  roomId: "room-bed",
  name: "次卧衣柜",
  template: "wardrobe",
  structure: {
    schema: "guiwei.cabinet/2",
    generatorVersion: 1,
    template: "wardrobe",
    dimsCm: { w: 180, h: 220, d: 60 },
    sections: [{ id: "s1", widthRatio: 1, rows: [{ id: "r1", heightRatio: 1, kind: "shelf", slots: 1 }] }],
    doors: { type: "none", count: 1, handle: "edge" },
    material: { carcass: "cream", front: "cream", handle: "metal" },
    options: { showBackPanel: true, skirtingCm: 0 },
  },
  structureRevision: 1,
  generatorVersion: 1,
  version: 1,
  coverFileId: null,
  sortOrder: 0,
  note: null,
  deletedAt: null,
  createdAt: "2026-01-01T00:00:00Z",
  updatedAt: "2026-01-01T00:00:00Z",
} as CabinetDTO;

const SUMMARY = {
  cabinet: {
    id: "cab-1",
    name: "次卧衣柜",
    template: "wardrobe",
    structureRevision: 1,
    version: 1,
    room: { id: "room-bed", name: "次卧" },
  },
  cells: [
    {
      key: "cab-1-s0:r0:c0",
      kind: "shelf",
      capacity: { usedPoints: 0, capacityPoints: 4, over: 0, displayOnly: true },
      itemCount: 0,
      containerCount: 0,
    },
  ],
  counts: { items: 0, containers: 0, cells: 1, inboxItems: 0, inboxContainers: 0 },
  generatedAt: "2026-01-01T00:00:00Z",
};

const CREATE_RESPONSE = {
  container: {
    id: "con-new",
    cabinetId: "cab-1",
    cabinetName: "次卧衣柜",
    cellKey: "cab-1-s0:r0:c0",
    cellLabel: "第 1 层",
    parentContainerId: null,
    kind: "box",
    name: "证件盒",
    color: "#C9B6A0",
    capacity: null,
    compartments: {},
    placement: { layer: 0, column: 0, units: 1 },
    depth: 0,
    version: 1,
    itemCount: 0,
    childCount: 0,
    deletedAt: null,
  },
  cell: {
    key: "cab-1-s0:r0:c0",
    kind: "shelf",
    capacity: { usedPoints: 0, capacityPoints: 4, over: 0, displayOnly: true },
    itemCount: 0,
    containerCount: 1,
  },
};

type CreateContainerMock = Mock<
  (cellKey: string, input: Record<string, unknown>) => Promise<{ data: unknown; etag: null }>
>;

function renderDialog({
  cabinets = [CABINET],
  online = true,
  createContainer = vi.fn(async () => ({
    data: CREATE_RESPONSE,
    etag: null,
  })) as unknown as CreateContainerMock,
  onCreated = vi.fn() as unknown as Mock<
    (response: CreateContainerResponse, container: ContainerDTO) => void
  >,
  getScene = vi.fn(async () => ({ data: SUMMARY, etag: null })),
}: {
  cabinets?: CabinetDTO[];
  online?: boolean;
  createContainer?: CreateContainerMock;
  onCreated?: Mock<(response: CreateContainerResponse, container: ContainerDTO) => void>;
  getScene?: ReturnType<typeof vi.fn>;
} = {}) {
  const dataSource = createMemoryDataSource({
    cabinets: { getScene } as unknown as Partial<CabinetsApi>,
    cells: { createContainer } as unknown as Partial<CellsApi>,
  });
  render(
    <QueryClientProvider client={createAppQueryClient({ persistence: false })}>
      <DataSourceProvider dataSource={dataSource}>
        <NewContainerDialog
          open
          cabinets={cabinets}
          online={online}
          onClose={vi.fn()}
          onCreated={onCreated}
          onGoCabinets={vi.fn()}
        />
      </DataSourceProvider>
    </QueryClientProvider>,
  );
  return { createContainer, onCreated, getScene };
}

describe("管理台新建收纳盒对话框", () => {
  it("选择柜子与格位后显示共享表单，提交携带格位与请求", async () => {
    const { createContainer, onCreated } = renderDialog();

    fireEvent.change(screen.getByTestId("admin-new-container-cabinet"), {
      target: { value: "cab-1" },
    });
    await waitFor(() =>
      expect(
        screen.getByTestId("admin-new-container-cell").querySelectorAll("option").length,
      ).toBe(2),
    );
    fireEvent.change(screen.getByTestId("admin-new-container-cell"), {
      target: { value: "cab-1-s0:r0:c0" },
    });
    expect(screen.getByTestId("admin-new-container-name")).toBeTruthy();
    expect(screen.getByTestId("admin-new-container-color-current").textContent).toContain("浅咖");
    expect(screen.getByTestId("admin-new-container-color-more").getAttribute("aria-expanded")).toBe(
      "false",
    );
    const capacityInput = screen.getByTestId(
      "admin-new-container-capacity",
    ) as HTMLInputElement;
    const shell = capacityInput.closest(".field-affix");
    expect(shell).not.toBeNull();
    expect(shell?.querySelector(".field-affix__suffix")?.textContent).toBe("件位");
    // 管理台共用同一框内外壳，容量输入不叠加 adm-input，避免第二层边框/高度。
    expect(capacityInput.className).toBe("field-affix__input");
    expect(screen.getByText("容量（可选）")).toBeTruthy();
    expect(screen.queryByText("容量（件位，可选）")).toBeNull();
    fireEvent.change(screen.getByTestId("admin-new-container-name"), {
      target: { value: "证件盒" },
    });
    fireEvent.click(screen.getByTestId("admin-dialog-submit"));

    await waitFor(() => expect(createContainer).toHaveBeenCalledTimes(1));
    const [cellKey, input] = createContainer.mock.calls[0] as [string, Record<string, unknown>];
    expect(cellKey).toBe("cab-1-s0:r0:c0");
    expect(input).toMatchObject({
      kind: "box",
      name: "证件盒",
      placement: { layer: 0, column: 0, units: 1 },
    });
    await waitFor(() => expect(onCreated).toHaveBeenCalledTimes(1));
  });

  it("没有柜子时提示先建柜子并给出出口", () => {
    renderDialog({ cabinets: [] });
    expect(screen.getByTestId("admin-new-container-form").textContent).toContain("请先新建柜子");
    expect(screen.getByTestId("admin-new-container-go-cabinets")).toBeTruthy();
  });

  it("离线时禁用提交并说明原因", async () => {
    renderDialog({ online: false });
    fireEvent.change(screen.getByTestId("admin-new-container-cabinet"), {
      target: { value: "cab-1" },
    });
    await waitFor(() =>
      expect(
        screen.getByTestId("admin-new-container-cell").querySelectorAll("option").length,
      ).toBe(2),
    );
    fireEvent.change(screen.getByTestId("admin-new-container-cell"), {
      target: { value: "cab-1-s0:r0:c0" },
    });
    expect((screen.getByTestId("admin-dialog-submit") as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByTestId("admin-new-container-offline").textContent).toContain("离线");
  });
});
