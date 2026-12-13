// @vitest-environment jsdom
/**
 * 空间页模型入口交互：能力缺口提示、3D/生成出口、viewer 只读说明。
 *
 * 用预置查询缓存渲染真实页面，注入内存 DataSource 与会话；不触网。
 */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import {
  CabinetListResponse,
  HomeSummaryResponse,
  RoomListResponse,
  type CabinetDTO,
} from "@guiwei/shared";

import { createAppQueryClient } from "../data/query/query-client";
import { QK } from "../data/query/query-keys";
import {
  createMemoryDataSource,
  createSessionFixture,
  type FixtureRole,
} from "../data/datasource/memory-datasource";
import { DataSourceProvider } from "../data/datasource/context";
import { PlatformProvider } from "../platform/PlatformContext";
import { SessionProvider } from "../app/providers/SessionProvider";
import { SpacesScreen } from "./Spaces";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
});

const ROOMS = RoomListResponse.parse({
  items: [
    {
      id: "room-1",
      name: "书房",
      color: "#7d8f72",
      note: null,
      sortOrder: 1,
      version: 1,
      createdAt: "2026-01-01T00:00:00Z",
      updatedAt: "2026-01-01T00:00:00Z",
    },
  ],
});

const CABINETS = CabinetListResponse.parse({
  items: [
    {
      id: "cab-1",
      roomId: "room-1",
      name: "文件柜",
      template: "wardrobe",
      structure: {
        schema: "guiwei.cabinet/2",
        generatorVersion: 1,
        template: "wardrobe",
        dimsCm: { w: 120, h: 200, d: 50 },
        sections: [
          {
            id: "s1",
            widthRatio: 1,
            rows: [{ id: "r1", heightRatio: 1, kind: "shelf", slots: 2 }],
          },
        ],
        doors: { type: "hinged", count: 2, handle: "edge" },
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
    },
  ],
});

const SUMMARY = HomeSummaryResponse.parse({
  recentItems: [],
  counts: { rooms: 1, cabinets: 1, items: 2, inboxItems: 0, inboxContainers: 0, lowStock: 0, expiring: 0 },
  reminders: [],
  notifications: { unreadCount: 0 },
  ai: { enabled: true, memberAvailable: true, usedThisMonth: 0, quota: 0 },
});

function LocationProbe() {
  const location = useLocation();
  return <span data-testid="location">{location.pathname + location.search}</span>;
}

/** 渲染空间页；`cabinets` 可覆盖为带扩展字段的原始对象（验证能力检测）。 */
function renderSpaces(role: FixtureRole = "editor", cabinets: unknown = CABINETS) {
  const queryClient = createAppQueryClient({ persistence: false });
  queryClient.setQueryData(QK.rooms, ROOMS);
  queryClient.setQueryData(QK.cabinets.list, cabinets);
  queryClient.setQueryData(QK.home.summary, SUMMARY);
  const app = document.createElement("div");
  app.className = "app";
  document.body.appendChild(app);
  render(
    <MemoryRouter initialEntries={["/spaces"]}>
      <QueryClientProvider client={queryClient}>
        <DataSourceProvider dataSource={createMemoryDataSource()}>
          <PlatformProvider kind="iphone">
            <SessionProvider source={{ load: async () => createSessionFixture(role) }}>
              <Routes>
                <Route path="/spaces" element={<SpacesScreen />} />
                <Route path="*" element={<LocationProbe />} />
              </Routes>
            </SessionProvider>
          </PlatformProvider>
        </DataSourceProvider>
      </QueryClientProvider>
    </MemoryRouter>,
  );
}

describe("空间页模型入口", () => {
  it("柜体卡打开能力缺口面板，并提供柜体 3D 与生成模型两条真实出口", async () => {
    renderSpaces();
    await screen.findByTestId("spaces-cabinet-model-cab-1");
    fireEvent.click(screen.getByTestId("spaces-cabinet-model-cab-1"));

    const sheet = await screen.findByTestId("spaces-model-sheet");
    expect(sheet.getAttribute("data-state")).toBe("missing");
    expect(screen.getByTestId("spaces-model-gap").textContent).toContain("柜子不用单独建模");
    expect(screen.getByTestId("spaces-model-gap-reason").textContent).toContain("3D 场景");
    expect(screen.getByTestId("spaces-model-open-3d")).toBeTruthy();

    fireEvent.click(screen.getByTestId("spaces-model-generate"));
    await waitFor(() =>
      expect(screen.getByTestId("location").textContent).toBe("/import?source=spaces&cabinet=cab-1"),
    );
  });

  it("房间标题行打开房间模型面板：没有 3D 出口，生成链接带 room", async () => {
    renderSpaces();
    await screen.findByTestId("spaces-room-model-room-1");
    fireEvent.click(screen.getByTestId("spaces-room-model-room-1"));
    await screen.findByTestId("spaces-model-sheet");
    expect(screen.getByTestId("spaces-model-gap-reason").textContent).toContain("房间的样子");
    expect(screen.queryByTestId("spaces-model-open-3d")).toBeNull();

    fireEvent.click(screen.getByTestId("spaces-model-generate"));
    await waitFor(() =>
      expect(screen.getByTestId("location").textContent).toBe("/import?source=spaces&room=room-1"),
    );
  });

  it("viewer 只读：工具入口禁用、生成按钮禁用并说明原因", async () => {
    renderSpaces("viewer");
    const tool = await screen.findByTestId("spaces-model-tool");
    await waitFor(() => expect(tool.hasAttribute("disabled")).toBe(true));
    expect(tool.textContent).toContain("只读成员");

    fireEvent.click(screen.getByTestId("spaces-cabinet-model-cab-1"));
    await screen.findByTestId("spaces-model-sheet");
    await waitFor(() =>
      expect(screen.getByTestId("spaces-model-generate").hasAttribute("disabled")).toBe(true),
    );
    expect(screen.getByTestId("spaces-model-permission").textContent).toContain("只读成员");
  });

  it("服务端下发柜体 model 扩展字段时自动显示可用状态", async () => {
    const withModel = {
      items: [
        {
          ...(CABINETS.items[0] as CabinetDTO),
          model: { modelId: "model-cab-1", revision: 3 },
        },
      ],
    };
    renderSpaces("editor", withModel);
    await screen.findByTestId("spaces-cabinet-model-cab-1");
    fireEvent.click(screen.getByTestId("spaces-cabinet-model-cab-1"));
    const sheet = await screen.findByTestId("spaces-model-sheet");
    expect(sheet.getAttribute("data-state")).toBe("available");
    expect(screen.getByTestId("spaces-model-available").textContent).toContain("已绑定模型");
    expect(screen.queryByTestId("spaces-model-gap")).toBeNull();
  });
});
