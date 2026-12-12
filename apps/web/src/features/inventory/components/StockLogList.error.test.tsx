// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";

import { createAppQueryClient } from "../../../data/query/query-client";
import { createMemoryDataSource } from "../../../data/datasource/memory-datasource";
import { DataSourceProvider } from "../../../data/datasource/context";
import { AppError } from "../../../data/http/app-error";
import { StockLogList } from "./StockLogList";

afterEach(() => {
  cleanup();
});

describe("库存流水失败边界", () => {
  it("流水读失败只显示局部错误与重试，不抛出到页面", async () => {
    const dataSource = createMemoryDataSource({
      inventory: {
        listLogs: async () => {
          throw new AppError({ code: "FORBIDDEN", status: 403, title: "没有读取库存流水的权限" });
        },
      },
    });
    const queryClient = createAppQueryClient({ persistence: false });

    render(
      <QueryClientProvider client={queryClient}>
        <DataSourceProvider dataSource={dataSource}>
          <StockLogList itemId="item-1" unit="件" />
        </DataSourceProvider>
      </QueryClientProvider>,
    );

    await waitFor(() => expect(screen.getByTestId("inventory-history-error")).toBeTruthy());
    expect(screen.getByTestId("inventory-history-retry").textContent).toContain("重试");
  });
});
