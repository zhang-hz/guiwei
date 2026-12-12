// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { CatalogProduct, type CatalogProduct as Product } from "@guiwei/shared";

import { DataSourceProvider } from "../../../data/datasource/context";
import { createMemoryDataSource } from "../../../data/datasource/memory-datasource";
import type { CatalogApi } from "../../../data/datasource/types";
import { createAppQueryClient } from "../../../data/query/query-client";
import CatalogView from "./CatalogView";

afterEach(cleanup);

/** 商品夹具。 */
function product(overrides: Record<string, unknown> = {}): Product {
  return CatalogProduct.parse({
    id: "prod-1",
    scope: "family",
    name: "抽纸",
    brand: "清风",
    category: "纸品",
    specs: [{ label: "层数", value: "3 层" }],
    packaging: null,
    color: null,
    sizeCm: null,
    suggestedStock: 12,
    suggestedPlace: "次卧衣柜",
    tags: [],
    barcodes: ["6901234567890"],
    status: "active",
    mergedIntoId: null,
    version: 2,
    ...overrides,
  });
}

/** 渲染商品目录视图。 */
function renderView(products: Product[]) {
  const dataSource = createMemoryDataSource({
    catalog: {
      listProducts: async () => ({
        data: { items: products, nextCursor: null, hasMore: false, total: products.length },
        etag: null,
      }),
    } as unknown as Partial<CatalogApi>,
  });
  const queryClient = createAppQueryClient();
  render(
    <QueryClientProvider client={queryClient}>
      <DataSourceProvider dataSource={dataSource}>
        <MemoryRouter initialEntries={["/admin/catalog"]}>
          <CatalogView />
        </MemoryRouter>
      </DataSourceProvider>
    </QueryClientProvider>,
  );
}

describe("商品目录视图", () => {
  it("默认家庭目录页签，渲染行与作用域只读标记", async () => {
    renderView([product()]);

    expect(screen.getByTestId("admin-view-catalog")).toBeTruthy();
    expect(screen.getByTestId("admin-catalog-tab-family").getAttribute("aria-selected")).toBe(
      "true",
    );
    expect(screen.getByTestId("admin-catalog-tab-system").textContent).toContain("只读");
    const row = await screen.findByTestId("admin-row-prod-1");
    expect(row.textContent).toContain("抽纸");
    expect(row.textContent).toContain("可用");
  });

  it("打开详情 Inspector，家庭商品显示编辑入口", async () => {
    renderView([product()]);

    fireEvent.click(await screen.findByTestId("admin-product-detail-prod-1"));
    expect(await screen.findByTestId("admin-inspector")).toBeTruthy();
    expect(screen.getByTestId("admin-inspector-summary").textContent).toContain("纸品");
    expect(screen.getByTestId("admin-inspector-action-edit")).toBeTruthy();
  });

  it("新建家庭商品打开对话框（条码可编辑）", async () => {
    renderView([product()]);

    fireEvent.click(await screen.findByTestId("admin-product-create"));
    expect(await screen.findByTestId("admin-product-dialog")).toBeTruthy();
    const barcode = screen.getByTestId("admin-product-barcode") as HTMLInputElement;
    expect(barcode.readOnly).toBe(false);
  });
});
