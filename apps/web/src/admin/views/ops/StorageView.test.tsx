// @vitest-environment jsdom
/**
 * 运维「存储」视图测试：直接渲染存储用量面板，不再有备份页签。
 *
 * 备份/发布/证书/系统状态已迁移到独立「运维中心」视图；本测试固定视图根锚点
 * 与「不重复渲染备份面板」的边界，防止旧页签回归。
 */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { StorageStatsResponse } from "@guiwei/shared";

import { DataSourceProvider } from "../../../data/datasource/context";
import { createMemoryDataSource } from "../../../data/datasource/memory-datasource";
import type { AdminApi } from "../../../data/datasource/types";
import { createAppQueryClient } from "../../../data/query/query-client";
import StorageView from "./StorageView";

afterEach(cleanup);

/** 存储统计夹具。 */
const STORAGE = StorageStatsResponse.parse({
  mediaBytes: 1_048_576,
  fileCount: 4,
  exportBytes: 262_144,
  diskUsedRatio: 0.12,
  mediaQuotaBytes: 10_737_418_240,
});

/** 渲染存储视图。 */
function renderView(initialEntry: string) {
  const dataSource = createMemoryDataSource({
    admin: {
      storage: async () => ({ data: STORAGE, etag: null, notModified: false }),
    } as unknown as Partial<AdminApi>,
  });
  const queryClient = createAppQueryClient({ persistence: false });
  render(
    <QueryClientProvider client={queryClient}>
      <DataSourceProvider dataSource={dataSource}>
        <MemoryRouter initialEntries={[initialEntry]}>
          <StorageView />
        </MemoryRouter>
      </DataSourceProvider>
    </QueryClientProvider>,
  );
}

describe("存储视图", () => {
  it("渲染视图根锚点与存储用量面板", async () => {
    renderView("/admin/ops/storage");

    expect(await screen.findByTestId("admin-storage-panel")).toBeTruthy();
    expect(screen.getByTestId("admin-view-storage").getAttribute("data-admin-view")).toBe(
      "storage",
    );
    // 指标卡与磁盘进度条都以 admin-storage-* 为前缀，这里只确认磁盘条目存在。
    expect(screen.getAllByTestId("admin-storage-disk").length).toBeGreaterThan(0);
    expect(screen.getAllByText("磁盘水位").length).toBeGreaterThan(0);
  });

  it("不再渲染旧「备份与维护」页签与面板", async () => {
    renderView("/admin/ops/storage?tab=backup");

    await screen.findByTestId("admin-storage-panel");
    expect(screen.queryByTestId("admin-ops-tabs")).toBeNull();
    expect(screen.queryByTestId("admin-backup")).toBeNull();
    expect(screen.queryByTestId("admin-ops-tab-backup")).toBeNull();
  });
});
