// @vitest-environment jsdom
/**
 * 找物结果行交互：整行点击进入物品详情；行内唯一动作「带我去」；
 * 生成模型入口收进物品详情（结果行不再堆叠第三个动作），只读成员看到权限说明。
 */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { SearchResponse } from "@guiwei/shared";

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
import { FindScreen } from "./Find";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
});

const RESPONSE = SearchResponse.parse({
  items: [
    {
      itemId: "item-1",
      name: "护照",
      category: "证件",
      thumbUrl: null,
      status: "stored",
      location: {
        roomId: "room-1",
        roomName: "书房",
        cabinetId: "cab-1",
        cabinetName: "抽屉柜",
        cellKey: "cell-1",
        containerId: null,
        pathText: "书房 · 抽屉柜 · 第 2 层",
      },
      deepLink: "/cabinets/cab-1?focus=item-1&cell=cell-1",
      score: 0.94,
      matchReason: "name",
      matchedTerms: ["护照"],
    },
  ],
  nextCursor: null,
  hasMore: false,
  mode: "keyword",
  usedAI: false,
  suggestions: [],
});

function LocationProbe() {
  const location = useLocation();
  return <span data-testid="location">{location.pathname + location.search}</span>;
}

function renderFind(role: FixtureRole) {
  const queryClient = createAppQueryClient({ persistence: false });
  queryClient.setQueryData([...QK.search.text("护照"), "infinite"], {
    pages: [RESPONSE],
    pageParams: [null],
  });
  render(
    <MemoryRouter initialEntries={["/find?q=护照"]}>
      <QueryClientProvider client={queryClient}>
        <DataSourceProvider dataSource={createMemoryDataSource()}>
          <PlatformProvider kind="iphone">
            <SessionProvider source={{ load: async () => createSessionFixture(role) }}>
              <Routes>
                <Route path="/find" element={<FindScreen />} />
                <Route path="*" element={<LocationProbe />} />
              </Routes>
            </SessionProvider>
          </PlatformProvider>
        </DataSourceProvider>
      </QueryClientProvider>
    </MemoryRouter>,
  );
}

describe("找物结果行交互", () => {
  it("editor 点击命中行进入物品详情", async () => {
    renderFind("editor");
    const row = await screen.findByTestId("find-result-item-1");
    // 行内唯一动作是「带我去」；查看/生成模型不再是行内按钮。
    expect(screen.queryByTestId("find-result-model-item-1")).toBeNull();
    expect(screen.queryByTestId("find-result-open-item-1")).toBeNull();
    expect(screen.getByTestId("find-result-deeplink-item-1")).toBeTruthy();

    fireEvent.click(row);
    await waitFor(() => {
      const location = screen.getByTestId("location").textContent ?? "";
      expect(location).toBe("/items/item-1");
    });
  });

  it("viewer 也可点行进详情，并展示只读权限说明", async () => {
    renderFind("viewer");
    const row = await screen.findByTestId("find-result-item-1");
    expect(screen.getByTestId("find-model-permission").textContent).toContain("只读成员");
    fireEvent.click(row);
    await waitFor(() => {
      expect(screen.getByTestId("location").textContent ?? "").toBe("/items/item-1");
    });
  });
});
