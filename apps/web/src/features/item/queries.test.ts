// @vitest-environment jsdom
/**
 * 可绑定模型目录查询：关键词参数、查询键分片与默认调用行为。
 *
 * 输入数据源为内存实现，不触网；用记录到的 listCatalog 参数和查询缓存验证
 * 关键词经服务端过滤，同时无关键词调用保持首屏查询契约。
 */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement, type ReactNode } from "react";
import type { ModelCatalogQuery } from "@guiwei/shared";

import { DataSourceProvider } from "../../data/datasource/context";
import { createMemoryDataSource } from "../../data/datasource/memory-datasource";
import { QK } from "../../data/query/query-keys";
import { useBindableModelsQuery } from "./queries";

afterEach(cleanup);

/** 目录查询数据源：记录每次目录请求参数并返回空目录。 */
function createCatalogDataSource() {
  const calls: Array<ModelCatalogQuery | undefined> = [];
  const dataSource = createMemoryDataSource({
    modelLibrary: {
      listCatalog: async (query) => {
        calls.push(query);
        return {
          data: { items: [], nextCursor: null, hasMore: false },
          etag: null,
          notModified: false,
        };
      },
    },
  });
  return { dataSource, calls };
}

function renderBindableQuery(dataSource: ReturnType<typeof createCatalogDataSource>["dataSource"]) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: 0 } },
  });
  const wrapper = ({ children }: { children: ReactNode }) =>
    createElement(QueryClientProvider, {
      client: queryClient,
      children: createElement(DataSourceProvider, { dataSource, children }),
    });
  const rendered = renderHook(
    ({ keyword }: { keyword: string }) => useBindableModelsQuery(true, keyword),
    { initialProps: { keyword: "" }, wrapper },
  );
  return { ...rendered, queryClient };
}

describe("可绑定模型目录查询", () => {
  it("无关键词保持首屏请求；关键词 trim 后进入请求参数与独立查询键", async () => {
    const { dataSource, calls } = createCatalogDataSource();
    const { result, rerender, queryClient } = renderBindableQuery(dataSource);

    await waitFor(() => expect(result.current.data).toBeTruthy());
    expect(calls).toEqual([{ limit: 100 }]);
    expect(
      queryClient.getQueryData(QK.models.list({ purpose: "item-binding" })),
    ).toBeDefined();

    rerender({ keyword: "  木盒  " });
    await waitFor(() => expect(calls).toHaveLength(2));
    expect(calls[1]).toEqual({ limit: 100, q: "木盒" });
    expect(
      queryClient.getQueryData(QK.models.list({ purpose: "item-binding", q: "木盒" })),
    ).toBeDefined();
    expect(
      queryClient.getQueryData(QK.models.list({ purpose: "item-binding" })),
    ).toBeDefined();
  });
});
