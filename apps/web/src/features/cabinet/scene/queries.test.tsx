// @vitest-environment jsdom
/**
 * 柜体场景条件读回归测试：写后失效必须拿到 200 新场景，不得用旧 ETag 换 304 旧数据。
 *
 * 复现：首次 200 记录 ETag + 数据 → 写操作失效场景查询 → refetch 若仍携带旧 ETag，
 * 服务端返回 304，客户端会复用旧场景（「保存成功但 3D 没变」）。
 * 修复后：被失效过的查询不再携带旧 ETag，强制 200 拿到新内容；未被失效的 refetch
 * 仍可带 ETag 走 304 复用（省流量、防闪白）。
 */
import { afterEach, describe, expect, it } from "vitest";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import type { SceneResponse } from "@guiwei/shared";

import { DataSourceProvider } from "../../../data/datasource/context";
import { createMemoryDataSource } from "../../../data/datasource/memory-datasource";
import { QK } from "../../../data/query/query-keys";
import { clearSceneConditionalCache } from "../../../data/query/conditional-scene-cache";
import { useCabinetSceneQuery } from "./queries";

afterEach(() => {
  cleanup();
  clearSceneConditionalCache();
});

const CABINET_ID = "cab-1";

/** 场景夹具：`version` 用于断言拿到的是新内容。 */
function scene(version: number): SceneResponse {
  return {
    cabinet: { id: CABINET_ID, name: `柜体-${version}`, version },
    cells: [],
    containers: [],
    items: [],
    counts: { items: 0, containers: 0, cells: 0, inboxItems: 0, inboxContainers: 0 },
    generatedAt: "2026-01-01T00:00:00.000Z",
  } as unknown as SceneResponse;
}

/** 记录每次调用的 etag，并按「带旧 ETag → 304」的契约模拟服务端。 */
function createSceneDataSource() {
  const calls: Array<string | null> = [];
  const getScene = async (
    _id: string,
    _query: { detail: "full" | "summary" },
    options?: { etag?: string | null },
  ) => {
    const etag = options?.etag ?? null;
    calls.push(etag);
    if (etag === 'W/"v1"') {
      return { data: null, etag, notModified: true as const };
    }
    return { data: scene(1), etag: 'W/"v1"', notModified: false as const };
  };
  return { dataSource: createMemoryDataSource({ cabinets: { getScene } as never }), calls };
}

/** 变化版数据源：旧 ETag 返回 304（旧场景）；无 ETag 返回 v2 新场景。 */
function createChangingDataSource() {
  const calls: Array<string | null> = [];
  const getScene = async (
    _id: string,
    _query: { detail: "full" | "summary" },
    options?: { etag?: string | null },
  ) => {
    const etag = options?.etag ?? null;
    calls.push(etag);
    if (etag === 'W/"v1"') {
      return { data: null, etag, notModified: true as const };
    }
    const version = calls.length === 1 ? 1 : 2;
    return { data: scene(version), etag: `W/"v${version}"`, notModified: false as const };
  };
  return { dataSource: createMemoryDataSource({ cabinets: { getScene } as never }), calls };
}

function renderScene(dataSource: ReturnType<typeof createSceneDataSource>["dataSource"]) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: 0 } },
  });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>
      <DataSourceProvider dataSource={dataSource}>{children}</DataSourceProvider>
    </QueryClientProvider>
  );
  const rendered = renderHook(() => useCabinetSceneQuery(CABINET_ID, "full"), { wrapper });
  return { ...rendered, queryClient };
}

describe("柜体场景条件读", () => {
  it("未被失效的 refetch 携带 ETag，304 时复用已有数据（不闪白）", async () => {
    const { dataSource, calls } = createSceneDataSource();
    const { result } = renderScene(dataSource);
    await waitFor(() => expect(result.current.data?.cabinet.version).toBe(1));
    expect(calls[0]).toBeNull();

    await act(async () => {
      await result.current.refetch();
    });
    expect(calls[1]).toBe('W/"v1"');
    expect(result.current.data?.cabinet.version).toBe(1);
  });

  it("写后失效的 refetch 不携带旧 ETag，强制 200 拿到新场景（根因回归锁）", async () => {
    const { dataSource, calls } = createChangingDataSource();
    const { result, queryClient } = renderScene(dataSource);
    await waitFor(() => expect(result.current.data?.cabinet.version).toBe(1));
    expect(calls).toEqual([null]);

    await act(async () => {
      await queryClient.invalidateQueries({
        queryKey: QK.cabinets.scene(CABINET_ID, "full"),
      });
    });
    await waitFor(() => expect(result.current.data?.cabinet.version).toBe(2));
    expect(calls[1]).toBeNull();
  });
});
