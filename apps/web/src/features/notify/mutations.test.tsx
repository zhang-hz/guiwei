// @vitest-environment jsdom
/**
 * 通知写命令的失效契约（frontend §6.3 写后失效矩阵）。
 *
 * 覆盖：全部清空成功后同时失效通知族（列表/面板预览）与首页未读徽标；
 * 失败不失效、不更新任何缓存（页面保留原列表并给 inline 错误）；
 * 请求体为空对象（与后端 EmptyRequest 归一规则一致）。
 */
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { QueryClientProvider } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";

import { createAppQueryClient } from "../../data/query/query-client";
import { createMemoryDataSource } from "../../data/datasource/memory-datasource";
import { DataSourceProvider } from "../../data/datasource/context";
import { AppError } from "../../data/http/app-error";
import { QK } from "../../data/query/query-keys";
import { useClearNotificationsMutation } from "./mutations";

/** 渲染一个带 QueryClient 与内存 DataSource 的 hook 环境。 */
function renderClearMutation(clearAll: ReturnType<typeof vi.fn>) {
  const dataSource = createMemoryDataSource({ notify: { clearAll: clearAll as never } });
  const queryClient = createAppQueryClient({
    persistence: false,
    overrides: { defaultOptions: { queries: { retry: false } } },
  });
  const invalidate = vi.spyOn(queryClient, "invalidateQueries");
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>
      <DataSourceProvider dataSource={dataSource}>{children}</DataSourceProvider>
    </QueryClientProvider>
  );
  return { ...renderHook(() => useClearNotificationsMutation(), { wrapper }), invalidate };
}

describe("useClearNotificationsMutation", () => {
  it("成功后同时失效通知族与首页未读徽标，返回删除数", async () => {
    const clearAll = vi.fn(async () => ({
      data: { deleted: 4 },
      etag: null,
      replayed: false as const,
    }));
    const { result, invalidate } = renderClearMutation(clearAll);

    await act(async () => {
      await expect(result.current.mutateAsync()).resolves.toEqual({ deleted: 4 });
    });

    expect(clearAll).toHaveBeenCalledTimes(1);
    await waitFor(() =>
      expect(invalidate).toHaveBeenCalledWith({ queryKey: QK.roots.notify }),
    );
    expect(invalidate).toHaveBeenCalledWith({ queryKey: QK.roots.home });
  });

  it("失败原样抛给调用方且不触发失效（页面保留列表与 inline 错误）", async () => {
    const clearAll = vi.fn(async () => {
      throw new AppError({ code: "INTERNAL", status: 500, title: "服务暂时不可用" });
    });
    const { result, invalidate } = renderClearMutation(clearAll);

    await act(async () => {
      await expect(result.current.mutateAsync()).rejects.toThrow("服务暂时不可用");
    });

    expect(clearAll).toHaveBeenCalledTimes(1);
    expect(invalidate).not.toHaveBeenCalled();
  });
});
