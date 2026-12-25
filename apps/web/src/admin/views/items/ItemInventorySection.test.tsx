// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";

import { createMemoryDataSource } from "../../../data/datasource/memory-datasource";
import { DataSourceProvider } from "../../../data/datasource/context";
import { createAppQueryClient } from "../../../data/query/query-client";
import { QK } from "../../../data/query/query-keys";
import { makeItemDTO } from "../../../features/item/test-fixtures";
import { ItemInventorySection } from "./ItemInventorySection";

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
});

/** 库存型物品夹具：无批次，允许在管理台直接盘点。 */
function stockItem() {
  return makeItemDTO({
    inventory: {
      itemId: "item-1",
      total: 6,
      remaining: 3,
      unit: "袋",
      lowThreshold: null,
      effectiveThreshold: 2,
      low: false,
      version: 1,
      updatedAt: "2026-01-01T00:00:00Z",
    },
    lots: [],
  });
}

function renderSection() {
  const item = stockItem();
  const client = createAppQueryClient({ persistence: false });
  client.setQueryData(QK.items.inventory(item.id), { inventory: item.inventory });
  client.setQueryData(QK.items.lots(item.id), { lots: item.lots });
  const dataSource = createMemoryDataSource({
    inventory: {
      get: async () => ({ data: { inventory: item.inventory! }, etag: null, notModified: false }),
    },
    lots: {
      list: async () => ({ data: { lots: item.lots }, etag: null, notModified: false }),
    },
  });
  render(
    <QueryClientProvider client={client}>
      <DataSourceProvider dataSource={dataSource}>
        <ItemInventorySection item={item} canWrite online />
      </DataSourceProvider>
    </QueryClientProvider>,
  );
}

describe("管理台库存盘点单位", () => {
  it("盘点后剩余输入框内显示库存单位且保留原 testid", () => {
    renderSection();
    fireEvent.click(screen.getByTestId("admin-inspector-action-adjust"));

    const input = screen.getByTestId("admin-inspector-adjust-value");
    const shell = input.closest(".field-affix");

    expect(shell).not.toBeNull();
    expect(input.getAttribute("class")).toBe("field-affix__input");
    expect(shell?.querySelectorAll("input")).toHaveLength(1);
    expect(shell?.querySelector(".field-affix__suffix")?.textContent).toBe("袋");
    expect(input.getAttribute("aria-describedby")).toBe("admin-inspector-adjust-value-unit");
    expect(document.getElementById("admin-inspector-adjust-value-unit")?.textContent).toBe("袋");
    expect(screen.getByText("盘点后剩余").textContent).toBe("盘点后剩余");
  });
});
