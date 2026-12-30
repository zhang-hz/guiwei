// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import {
  CatalogProduct,
  type CatalogProduct as Product,
  type CatalogProductsQuery,
} from "@guiwei/shared";

import { DataSourceProvider } from "../../../data/datasource/context";
import { createMemoryDataSource } from "../../../data/datasource/memory-datasource";
import type { CatalogApi } from "../../../data/datasource/types";
import { AppError } from "../../../data/http/app-error";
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

/** 第三方缓存条目夹具。 */
function thirdPartyProduct(overrides: Record<string, unknown> = {}): Product {
  return product({
    id: "third-party-1",
    scope: "third_party_cache",
    name: "冷萃咖啡液",
    brand: "永璞",
    manufacturer: "上海永璞文化创意有限公司",
    category: "食品 / 饮品",
    barcodes: ["6900000000017"],
    version: 3,
    ...overrides,
  });
}

/** 列表响应（按作用域过滤，模拟服务端页签语义）。 */
function listResponse(products: Product[], query?: CatalogProductsQuery) {
  const scoped = query?.scope
    ? products.filter((entry) => entry.scope === query.scope)
    : products;
  return {
    data: { items: scoped, nextCursor: null, hasMore: false, total: scoped.length },
    etag: null,
    notModified: false as const,
  };
}

/** 渲染商品目录视图；`catalogOverrides` 覆盖列表/写端口。 */
function renderView(products: Product[], catalogOverrides: Partial<CatalogApi> = {}) {
  const dataSource = createMemoryDataSource({
    catalog: {
      listProducts: async (query?: CatalogProductsQuery) => listResponse(products, query),
      ...catalogOverrides,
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
    const suggestedStock = screen.getByTestId("admin-product-suggested-stock") as HTMLInputElement;
    expect(suggestedStock.className).toBe("field-affix__input");
    expect(suggestedStock.getAttribute("aria-describedby")).toBe("cat-suggested-stock-unit");
    const stockShell = suggestedStock.closest(".field-affix");
    expect(stockShell?.querySelector(".field-affix__suffix")?.textContent).toBe("件");
    expect(stockShell?.querySelector(".field-affix__suffix")?.id).toBe(
      "cat-suggested-stock-unit",
    );
    const stockField = suggestedStock.closest(".form-field");
    expect(stockField?.querySelectorAll(".field-affix__suffix")).toHaveLength(1);
    expect(screen.getByText("建议库存（仅提示）")).toBeTruthy();
    expect(screen.queryByText("建议库存（仅提示）（件）")).toBeNull();

    fireEvent.click(screen.getByTestId("admin-product-packaging-enabled"));
    const packagingPerOuter = screen.getByTestId("admin-product-packaging-per-outer");
    expect(packagingPerOuter.closest(".field-affix")).toBeNull();
    expect(screen.getByText("每外包装含内包装")).toBeTruthy();
  });

  it("系统目录只读，Inspector 不出现编辑或删除缓存", async () => {
    renderView([product({ id: "system-1", scope: "system", name: "系统商品" })]);

    fireEvent.click(screen.getByTestId("admin-catalog-tab-system"));
    await screen.findByTestId("admin-row-system-1");
    fireEvent.click(screen.getByTestId("admin-product-detail-system-1"));

    expect(await screen.findByTestId("admin-inspector")).toBeTruthy();
    expect(screen.getByTestId("admin-inspector").textContent).toContain("只读");
    expect(screen.queryByTestId("admin-inspector-action-edit")).toBeNull();
    expect(screen.queryByTestId("admin-catalog-third-party-delete")).toBeNull();
  });

  it("第三方目录只提供删除缓存，不出现编辑/停用", async () => {
    renderView([thirdPartyProduct()]);

    const tab = screen.getByTestId("admin-catalog-tab-third-party");
    expect(tab.textContent).toContain("只读");
    fireEvent.click(tab);
    await screen.findByTestId("admin-catalog-third-party-row-third-party-1");
    fireEvent.click(screen.getByTestId("admin-product-detail-third-party-1"));

    expect(await screen.findByTestId("admin-inspector")).toBeTruthy();
    expect(screen.getByTestId("admin-catalog-third-party-delete")).toBeTruthy();
    expect(screen.queryByTestId("admin-inspector-action-edit")).toBeNull();
    expect(screen.queryByTestId("admin-inspector-action-deprecate")).toBeNull();
  });

  it("确认删除缓存后携带 If-Match、关闭详情并移除列表行", async () => {
    let current = [
      thirdPartyProduct(),
      thirdPartyProduct({ id: "third-party-2", name: "原生木浆抽纸", version: 2 }),
    ];
    const calls: { productId: string; ifMatch: unknown }[] = [];
    const overrides: Partial<CatalogApi> = {
      listProducts: async (query?: CatalogProductsQuery) => listResponse(current, query),
      deleteThirdPartyProduct: async (productId, options) => {
        calls.push({ productId, ifMatch: options.ifMatch });
        current = current.filter((entry) => entry.id !== productId);
        return { data: undefined, etag: null, replayed: false };
      },
    };
    renderView([], overrides);

    fireEvent.click(screen.getByTestId("admin-catalog-tab-third-party"));
    await screen.findByTestId("admin-catalog-third-party-row-third-party-1");
    fireEvent.click(screen.getByTestId("admin-product-detail-third-party-1"));
    fireEvent.click(await screen.findByTestId("admin-catalog-third-party-delete"));

    const dialog = await screen.findByTestId("admin-catalog-third-party-dialog");
    expect(dialog.textContent).toContain("ShowAPI");
    expect(dialog.textContent).toContain("已创建物品");
    expect(dialog.textContent).toContain("家庭商品");

    fireEvent.click(screen.getByTestId("admin-catalog-third-party-confirm"));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]).toEqual({ productId: "third-party-1", ifMatch: 3 });

    await waitFor(() =>
      expect(screen.queryByTestId("admin-catalog-third-party-row-third-party-1")).toBeNull(),
    );
    expect(screen.queryByTestId("admin-inspector")).toBeNull();
    const feedback = screen.getByTestId("admin-feedback");
    expect(feedback.textContent).toContain("已删除缓存");
    expect(feedback.getAttribute("role")).toBe("status");
    fireEvent.click(screen.getByRole("button", { name: "收起" }));
    expect(screen.queryByTestId("admin-feedback")).toBeNull();
    expect(screen.getByTestId("admin-catalog-third-party-row-third-party-2")).toBeTruthy();
  });

  it("删除冲突显示可读错误并重新加载当前页", async () => {
    let listCalls = 0;
    const overrides: Partial<CatalogApi> = {
      listProducts: async (query?: CatalogProductsQuery) => {
        listCalls += 1;
        return listResponse([thirdPartyProduct()], query);
      },
      deleteThirdPartyProduct: async () => {
        throw new AppError({ code: "CONFLICT", status: 409, title: "商品已被其他成员修改" });
      },
    };
    renderView([], overrides);

    fireEvent.click(screen.getByTestId("admin-catalog-tab-third-party"));
    await screen.findByTestId("admin-catalog-third-party-row-third-party-1");
    const baseline = listCalls;
    fireEvent.click(screen.getByTestId("admin-product-detail-third-party-1"));
    fireEvent.click(await screen.findByTestId("admin-catalog-third-party-delete"));
    fireEvent.click(screen.getByTestId("admin-catalog-third-party-confirm"));

    await waitFor(() =>
      expect(screen.getByTestId("admin-feedback").textContent).toContain("已被其他成员修改"),
    );
    expect(screen.getByTestId("admin-feedback").textContent).toContain("已重新加载");
    expect(screen.getByTestId("admin-feedback").getAttribute("role")).toBe("alert");
    await waitFor(() => expect(listCalls).toBeGreaterThan(baseline));
    expect(screen.getByTestId("admin-inspector")).toBeTruthy();
  });

  it("条目已不存在时提示并关闭详情", async () => {
    let current = [thirdPartyProduct()];
    const overrides: Partial<CatalogApi> = {
      listProducts: async (query?: CatalogProductsQuery) => listResponse(current, query),
      deleteThirdPartyProduct: async () => {
        current = [];
        throw new AppError({ code: "NOT_FOUND", status: 404, title: "缓存条目不存在" });
      },
    };
    renderView([], overrides);

    fireEvent.click(screen.getByTestId("admin-catalog-tab-third-party"));
    await screen.findByTestId("admin-catalog-third-party-row-third-party-1");
    fireEvent.click(screen.getByTestId("admin-product-detail-third-party-1"));
    fireEvent.click(await screen.findByTestId("admin-catalog-third-party-delete"));
    fireEvent.click(screen.getByTestId("admin-catalog-third-party-confirm"));

    await waitFor(() =>
      expect(screen.getByTestId("admin-feedback").textContent).toContain("已经不存在"),
    );
    expect(screen.queryByTestId("admin-inspector")).toBeNull();
    await waitFor(() =>
      expect(screen.queryByTestId("admin-catalog-third-party-row-third-party-1")).toBeNull(),
    );
  });
});
