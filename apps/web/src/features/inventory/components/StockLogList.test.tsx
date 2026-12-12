import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClientProvider } from "@tanstack/react-query";
import { InventoryLogsResponse } from "@guiwei/shared";

import { createAppQueryClient } from "../../../data/query/query-client";
import { QK } from "../../../data/query/query-keys";
import { createMemoryDataSource } from "../../../data/datasource/memory-datasource";
import { DataSourceProvider } from "../../../data/datasource/context";
import { StockLogList } from "./StockLogList";

function log(overrides: Partial<InventoryLogsResponse["items"][number]> = {}) {
  return {
    id: "log-1",
    action: "out" as const,
    amount: -2,
    note: "露营取用",
    requestId: "req-1",
    byMember: { id: "member-1", displayName: "林先生" },
    at: "2026-01-02T03:04:00Z",
    ...overrides,
  };
}

function renderList(response: InventoryLogsResponse) {
  const itemId = "item-1";
  const queryClient = createAppQueryClient({ persistence: false });
  queryClient.setQueryData([...QK.items.inventoryLogs(itemId, { limit: 20 }), "infinite"], {
    pages: [response],
    pageParams: [null],
  });
  const dataSource = createMemoryDataSource({});
  return renderToStaticMarkup(
    <QueryClientProvider client={queryClient}>
      <DataSourceProvider dataSource={dataSource}>
        <StockLogList itemId={itemId} unit="件" />
      </DataSourceProvider>
    </QueryClientProvider>,
  );
}

describe("库存流水", () => {
  it("展示动作、带符号数量、成员、备注与时间", () => {
    const html = renderList(
      InventoryLogsResponse.parse({
        items: [
          log(),
          log({ id: "log-2", action: "in", amount: 5, note: null, byMember: null }),
          log({ id: "log-3", action: "adjust", amount: -1, note: "盘点差异" }),
        ],
        nextCursor: null,
        hasMore: false,
      }),
    );

    expect(html).toContain('data-testid="inventory-history"');
    expect(html).toContain('data-testid="inventory-log-log-1"');
    expect(html).toContain('data-action="out"');
    expect(html).toContain("取用出库");
    expect(html).toContain("-2 件");
    expect(html).toContain("林先生");
    expect(html).toContain("露营取用");
    expect(html).toContain("补货入库");
    expect(html).toContain("+5 件");
    expect(html).toContain("盘点调整");
    expect(html).toContain("最近 3 条");
  });

  it("空流水给出只追加说明", () => {
    const html = renderList(InventoryLogsResponse.parse({ items: [], nextCursor: null, hasMore: false }));
    expect(html).toContain('data-testid="inventory-history-empty"');
    expect(html).toContain("还没有库存流水");
  });

  it("有下一页时提供加载更早流水", () => {
    const html = renderList(
      InventoryLogsResponse.parse({ items: [log()], nextCursor: "cursor-2", hasMore: true }),
    );
    expect(html).toContain('data-testid="inventory-history-more"');
    expect(html).toContain("加载更早流水");
  });
});
