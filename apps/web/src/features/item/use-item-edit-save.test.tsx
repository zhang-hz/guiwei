// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import type { ItemDTO, ItemResponse, PatchItemRequest } from "@guiwei/shared";

import { createAppQueryClient } from "../../data/query/query-client";
import { QK } from "../../data/query/query-keys";
import { createMemoryDataSource } from "../../data/datasource/memory-datasource";
import { DataSourceProvider } from "../../data/datasource/context";
import { AppError } from "../../data/http/app-error";
import { makeItemDTO as makeItem } from "./test-fixtures";
import { useItemEditSave } from "./use-item-edit-save";

afterEach(() => {
  cleanup();
});

function conflict(status = 409): AppError {
  return new AppError({ code: "CONFLICT", status, title: "版本冲突" });
}

function read(item: ItemDTO) {
  return { data: { item } as ItemResponse, etag: null, notModified: false as const };
}

function build(): PatchItemRequest {
  return { name: "我的名字" };
}

function renderSave(patch: ReturnType<typeof vi.fn>, get: ReturnType<typeof vi.fn>) {
  const queryClient = createAppQueryClient({ persistence: false });
  const dataSource = createMemoryDataSource({
    items: { patch, get } as never,
  });
  const onSaved = vi.fn();
  const onConflict = vi.fn();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>
      <DataSourceProvider dataSource={dataSource}>{children}</DataSourceProvider>
    </QueryClientProvider>
  );
  const rendered = renderHook(() => useItemEditSave("item-1", { onSaved, onConflict }), { wrapper });
  return { ...rendered, onSaved, onConflict, queryClient };
}

describe("409 冲突重放只执行一次", () => {
  it("首次冲突允许重放；重放再次冲突后只允许重新加载，且不能再次调用重放", async () => {
    const server9 = makeItem({ version: 9 });
    const server10 = makeItem({ version: 10 });
    const patch = vi.fn().mockRejectedValueOnce(conflict()).mockRejectedValueOnce(conflict());
    const get = vi
      .fn()
      .mockResolvedValueOnce(read(server9))
      .mockResolvedValueOnce(read(server10));
    const { result, onConflict } = renderSave(patch, get);

    let outcome: string | undefined;
    await act(async () => {
      outcome = await result.current.submit(build, makeItem({ version: 3 }), 3);
    });
    expect(outcome).toBe("conflict");
    expect(result.current.conflict?.server.version).toBe(9);
    expect(result.current.conflict?.view.replayAllowed).toBe(true);
    expect(result.current.conflict?.view.detail).toContain("重放一次");

    await act(async () => {
      outcome = await result.current.replay(build);
    });
    expect(outcome).toBe("conflict");
    expect(result.current.conflict?.server.version).toBe(10);
    expect(result.current.conflict?.view.replayAllowed).toBe(false);
    expect(result.current.conflict?.view.detail).toContain("重新加载");
    expect(onConflict).toHaveBeenCalledTimes(2);
    expect((onConflict.mock.calls[1]?.[1] as { replayAllowed: boolean }).replayAllowed).toBe(false);

    const callsBefore = patch.mock.calls.length;
    let third: string | undefined;
    await act(async () => {
      third = await result.current.replay(build);
    });
    expect(third).toBe("error");
    expect(patch).toHaveBeenCalledTimes(callsBefore);
    expect(patch).toHaveBeenCalledTimes(2);
  });

  it("重放成功时只发送一次重放，并以服务端最新版本作为 If-Match", async () => {
    const server9 = makeItem({ version: 9 });
    const updated = makeItem({ version: 10, name: "我的名字" });
    const patch = vi.fn().mockRejectedValueOnce(conflict()).mockResolvedValueOnce({
      data: { item: updated },
      etag: null,
      notModified: false,
    });
    const get = vi.fn().mockResolvedValueOnce(read(server9));
    const { result, onSaved } = renderSave(patch, get);

    await act(async () => {
      await result.current.submit(build, makeItem({ version: 3 }), 3);
    });
    expect(result.current.conflict?.view.replayAllowed).toBe(true);

    let outcome: string | undefined;
    await act(async () => {
      outcome = await result.current.replay(build);
    });

    expect(outcome).toBe("saved");
    expect(patch).toHaveBeenCalledTimes(2);
    expect(patch).toHaveBeenLastCalledWith("item-1", { name: "我的名字" }, { ifMatch: 9 });
    expect(onSaved).toHaveBeenCalledWith(updated);
    expect(result.current.conflict).toBeNull();
  });
});

describe("编辑保存统一失效", () => {
  it("保存成功后按矩阵失效物品列表/位置树/柜体场景，而不只是物品详情", async () => {
    const updated = makeItem({ version: 4, name: "改后的名字" });
    const patch = vi.fn().mockResolvedValue({ data: { item: updated }, etag: null, notModified: false });
    const get = vi.fn();
    const { result, queryClient } = renderSave(patch, get);

    const inboxKey = [
      ...QK.items.list({ key: "inbox", inbox: true, limit: 20, sort: "updatedAt" }),
      "infinite",
    ];
    const sceneKey = QK.cabinets.scene("cab-1", "full");
    const locationTreeKey = QK.locations.tree({ withContainers: true });
    for (const key of [inboxKey, sceneKey, locationTreeKey]) {
      queryClient.setQueryData(key, { seed: true });
    }

    let outcome: string | undefined;
    await act(async () => {
      outcome = await result.current.submit(build, makeItem({ version: 3 }), 3);
    });

    expect(outcome).toBe("saved");
    for (const key of [inboxKey, sceneKey, locationTreeKey]) {
      expect(queryClient.getQueryState(key)?.isInvalidated, JSON.stringify(key)).toBe(true);
    }
  });
});
