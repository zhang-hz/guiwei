// @vitest-environment jsdom
/**
 * 柜体页收纳盒写操作编排：PATCH 字段映射、If-Match 版本与错误反馈。
 */
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook } from "@testing-library/react";
import { QueryClientProvider, type UseQueryResult } from "@tanstack/react-query";
import type { SceneResponse } from "@guiwei/shared";

import { createAppQueryClient } from "../../data/query/query-client";
import { createMemoryDataSource } from "../../data/datasource/memory-datasource";
import { DataSourceProvider } from "../../data/datasource/context";
import { AppError } from "../../data/http/app-error";
import type { ContainersApi } from "../../data/datasource/types";
import type { CabinetSceneModel } from "./scene/adapter";
import { useCabinetActions } from "./use-cabinet-actions";

afterEach(cleanup);

/** 渲染 `useCabinetActions` 并注入可观察的容器写请求与场景刷新。 */
function renderActions({
  patch,
  version = 7,
}: {
  patch: ReturnType<typeof vi.fn>;
  version?: number;
}) {
  const dataSource = createMemoryDataSource({
    containers: { patch } as unknown as Partial<ContainersApi>,
  });
  const sceneQuery = {
    refetch: vi.fn(async () => undefined),
  } as unknown as UseQueryResult<SceneResponse>;
  const model = {
    containers: [{ id: "box-1", version }],
  } as unknown as CabinetSceneModel;
  const queryClient = createAppQueryClient({ persistence: false });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>
      <DataSourceProvider dataSource={dataSource}>{children}</DataSourceProvider>
    </QueryClientProvider>
  );
  const hook = renderHook(
    () =>
      useCabinetActions({
        cabinetId: "cab-1",
        model,
        sceneQuery,
        canWrite: true,
        collectionItemId: null,
        collectionItemQuantity: 1,
        collectionItemVersion: null,
        onToast: vi.fn(),
      }),
    { wrapper },
  );
  return { hook, sceneQuery, patch };
}

const PATCH_RESULT = {
  data: {
    container: {
      id: "box-1",
      cabinetId: "cab-1",
      cellKey: "cab-1-s0:r0:c0",
      parentContainerId: null,
      kind: "basket",
      name: "新证件盒",
      color: "#C08479",
      capacity: null,
      compartments: {},
      placement: { layer: 0, column: 0, units: 1 },
      depth: 0,
      version: 8,
      itemCount: 0,
      childCount: 0,
      deletedAt: null,
    },
  },
  etag: null,
};

describe("收纳盒更新动作", () => {
  it("五种字段映射为 PATCH，使用当前版本 If-Match 并刷新场景", async () => {
    const patch = vi.fn(async () => PATCH_RESULT);
    const { hook, sceneQuery } = renderActions({ patch });

    let result: { ok: boolean; error: string | null } | undefined;
    await act(async () => {
      result = await hook.result.current.updateContainer("box-1", {
        kind: "basket",
        name: "新证件盒",
        color: "#C08479",
        capacityPoints: null,
        compartments: { columns: [] },
      });
    });

    expect(result).toEqual({ ok: true, error: null });
    expect(patch).toHaveBeenCalledWith(
      "box-1",
      {
        kind: "basket",
        name: "新证件盒",
        color: "#C08479",
        capacityPoints: null,
        compartments: { columns: [] },
      },
      { ifMatch: 7 },
    );
    expect(sceneQuery.refetch).toHaveBeenCalledTimes(1);
  });

  it("版本冲突返回可读错误并触发场景刷新", async () => {
    const patch = vi.fn(async () => {
      throw new AppError({ code: "CONFLICT", status: 409, title: "冲突" });
    });
    const { hook, sceneQuery } = renderActions({ patch });

    let result: { ok: boolean; error: string | null } | undefined;
    await act(async () => {
      result = await hook.result.current.updateContainer("box-1", { name: "新名字" });
    });

    expect(result?.ok).toBe(false);
    expect(result?.error).toContain("已重新加载最新内容");
    expect(sceneQuery.refetch).toHaveBeenCalledTimes(1);
  });
});
