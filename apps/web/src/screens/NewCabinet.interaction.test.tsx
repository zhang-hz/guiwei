// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { QueryClientProvider } from "@tanstack/react-query";
import {
  CabinetResponse,
  RoomListResponse,
  type CabinetDTO,
} from "@guiwei/shared";

import { createAppQueryClient } from "../data/query/query-client";
import { createMemoryDataSource, createSessionFixture } from "../data/datasource/memory-datasource";
import { DataSourceProvider } from "../data/datasource/context";
import { PlatformProvider } from "../platform/PlatformContext";
import { SessionProvider, type SessionSource } from "../app/providers/SessionProvider";
import { AppError } from "../data/http/app-error";
import { NewCabinetScreen } from "./NewCabinet";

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
      note: null,
      sortOrder: 1,
      coverFileId: null,
      version: 1,
      createdAt: "2026-01-01T00:00:00Z",
      updatedAt: "2026-01-01T00:00:00Z",
    },
  ],
});

function cabinet(): CabinetDTO {
  return {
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
    structureRevision: 2,
    generatorVersion: 1,
    version: 3,
    coverFileId: null,
    sortOrder: 1,
    note: null,
    deletedAt: null,
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
  };
}

function LocationProbe() {
  const location = useLocation();
  return <span data-testid="location-probe">{location.pathname + location.search}</span>;
}

function renderScreen(path: string, overrides: Record<string, unknown> = {}) {
  const get = vi.fn(async () => ({
    data: CabinetResponse.parse({ cabinet: cabinet() }),
    etag: null,
    notModified: false as const,
  }));
  const dataSource = createMemoryDataSource({
    rooms: {
      list: async () => ({ data: ROOMS, etag: null, notModified: false }),
    },
    cabinets: {
      get: get as never,
      patch: vi.fn(async () => {
        throw new AppError({ code: "CONFLICT", status: 409, title: "冲突" });
      }) as never,
      ...overrides,
    },
  });
  const queryClient = createAppQueryClient({ persistence: false });
  const source: SessionSource = { load: async () => createSessionFixture("owner") };
  const app = document.createElement("div");
  app.className = "app";
  document.body.appendChild(app);
  render(
    <MemoryRouter initialEntries={["/spaces", path]}>
      <QueryClientProvider client={queryClient}>
        <DataSourceProvider dataSource={dataSource}>
          <PlatformProvider kind="iphone">
            <SessionProvider source={source}>
              <NewCabinetScreen />
              <LocationProbe />
            </SessionProvider>
          </PlatformProvider>
        </DataSourceProvider>
      </QueryClientProvider>
    </MemoryRouter>,
    { container: app },
  );
  return { get };
}

describe("新建/编辑柜子的未保存确认与冲突恢复", () => {
  it("有未保存修改时返回先二次确认；继续编辑不离开，放弃才返回", async () => {
    renderScreen("/new-cabinet");
    const name = (await screen.findByTestId("new-cabinet-name")) as HTMLInputElement;
    fireEvent.change(name, { target: { value: "玄关新柜" } });
    fireEvent.click(screen.getByLabelText("返回"));
    expect(screen.getByTestId("new-cabinet-leave-confirm")).toBeTruthy();
    fireEvent.click(screen.getByTestId("new-cabinet-keep-editing"));
    await waitFor(() => expect(screen.queryByTestId("new-cabinet-leave-confirm")).toBeNull());
    expect(screen.getByTestId("location-probe").textContent).toBe("/new-cabinet");

    fireEvent.click(screen.getByLabelText("返回"));
    fireEvent.click(screen.getByTestId("new-cabinet-discard"));
    await waitFor(() => expect(screen.getByTestId("location-probe").textContent).toBe("/spaces"));
  });

  it("门型与材质 chips 可切换并反映在表单状态", async () => {
    renderScreen("/new-cabinet");
    await screen.findByTestId("new-cabinet-name");
    const sliding = screen.getByText("移门").closest("button") as HTMLButtonElement;
    fireEvent.click(sliding);
    expect(sliding.getAttribute("aria-pressed")).toBe("true");
    const walnut = screen.getByText("胡桃").closest("button") as HTMLButtonElement;
    fireEvent.click(walnut);
    expect(walnut.getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByTestId("new-cabinet-preview").textContent).toContain("胡桃");
  });

  it("编辑态回填柜体数据；409 提供重新加载入口并回填最新数据", async () => {
    const { get } = renderScreen("/new-cabinet?edit=cab-1");
    await waitFor(() =>
      expect((screen.getByTestId("new-cabinet-name") as HTMLInputElement).value).toBe("玄关柜"),
    );

    fireEvent.change(screen.getByTestId("new-cabinet-name"), {
      target: { value: "玄关柜（改）" },
    });
    fireEvent.click(screen.getByTestId("new-cabinet-save"));
    expect(await screen.findByTestId("new-cabinet-conflict")).toBeTruthy();
    expect(screen.getByTestId("new-cabinet-conflict").textContent).toContain("没有保存");

    const callsBefore = get.mock.calls.length;
    fireEvent.click(screen.getByTestId("new-cabinet-conflict-reload"));
    await waitFor(() => expect(get.mock.calls.length).toBeGreaterThan(callsBefore));
    await waitFor(() =>
      expect(screen.getByTestId("new-cabinet-feedback").textContent).toContain("重新加载"),
    );
    expect(screen.queryByTestId("new-cabinet-conflict")).toBeNull();
  });
});
