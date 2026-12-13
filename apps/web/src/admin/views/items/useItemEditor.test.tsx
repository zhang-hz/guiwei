// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import type { ItemResponse } from "@guiwei/shared";

import { DataSourceProvider } from "../../../data/datasource/context";
import { createMemoryDataSource } from "../../../data/datasource/memory-datasource";
import { createAppQueryClient } from "../../../data/query/query-client";
import { makeItemDTO } from "../../../features/item/test-fixtures";
import { useItemEditor } from "./useItemEditor";

afterEach(cleanup);

function read(item: ReturnType<typeof makeItemDTO>) {
  return { data: { item } as ItemResponse, etag: null, notModified: false as const };
}

function renderEditor(options: { online: boolean; canWrite: boolean; patch?: ReturnType<typeof vi.fn> }) {
  const item = makeItemDTO();
  const patch = options.patch ?? vi.fn().mockResolvedValue({ data: { item }, etag: null, notModified: false });
  const get = vi.fn().mockResolvedValue(read(item));
  const queryClient = createAppQueryClient({ persistence: false });
  const dataSource = createMemoryDataSource({ items: { get, patch } as never });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>
      <DataSourceProvider dataSource={dataSource}>{children}</DataSourceProvider>
    </QueryClientProvider>
  );
  const rendered = renderHook(
    () => useItemEditor({ itemId: "item-1", online: options.online, canWrite: options.canWrite }),
    { wrapper },
  );
  return { ...rendered, item, patch };
}

describe("管理台物品编辑器权限与 If-Match", () => {
  it("离线时提交被拦截并说明原因，不发 PATCH", async () => {
    const { result, patch } = renderEditor({ online: false, canWrite: true });
    await waitFor(() => expect(result.current.item).not.toBeNull());
    act(() => result.current.updateDraft({ name: "新名字" }));
    act(() => result.current.submit());
    expect(patch).not.toHaveBeenCalled();
    expect(result.current.error).toContain("离线");
  });

  it("viewer 只读时提交被拦截，不发 PATCH", async () => {
    const { result, patch } = renderEditor({ online: true, canWrite: false });
    await waitFor(() => expect(result.current.item).not.toBeNull());
    act(() => result.current.updateDraft({ name: "新名字" }));
    act(() => result.current.submit());
    expect(patch).not.toHaveBeenCalled();
    expect(result.current.error).toContain("只读");
  });

  it("在线可写时使用详情版本作为 If-Match，成功后给出反馈", async () => {
    const updated = makeItemDTO({ version: 4, name: "新名字" });
    const patch = vi.fn().mockResolvedValue({ data: { item: updated }, etag: null, notModified: false });
    const { result } = renderEditor({ online: true, canWrite: true, patch });
    await waitFor(() => expect(result.current.item).not.toBeNull());
    act(() => result.current.updateDraft({ name: "新名字" }));
    act(() => result.current.submit());
    await waitFor(() => expect(result.current.notice).toContain("已保存"));
    expect(patch).toHaveBeenCalledWith(
      "item-1",
      expect.objectContaining({ name: "新名字" }),
      { ifMatch: 3 },
    );
  });

  it("危险状态迁移先要求确认，确认后才提交", async () => {
    const { result, patch } = renderEditor({ online: true, canWrite: true });
    await waitFor(() => expect(result.current.item).not.toBeNull());
    act(() => result.current.updateDraft({ status: "lost" }));
    act(() => result.current.submit());
    expect(result.current.pendingStatus).toBe("lost");
    expect(patch).not.toHaveBeenCalled();
    act(() => result.current.confirmStatusChange());
    await waitFor(() => expect(patch).toHaveBeenCalled());
    expect(patch.mock.calls[0]?.[1]).toEqual(expect.objectContaining({ status: "lost" }));
  });
});
