// @vitest-environment jsdom
/**
 * 扫码结果 → 商品目录 / 模型入口的交互测试。
 *
 * 覆盖：命中系统条目加入家庭目录、命中家庭条目编辑（If-Match）、未收录加入、
 * 创建失败内联原因、viewer 只读禁用与说明、确认创建物品流程不回归。
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import {
  CatalogProduct,
  CatalogProductResponse,
  ResolveResponse,
  type FamilyProductRequest,
} from "@guiwei/shared";

import { createAppQueryClient } from "../data/query/query-client";
import {
  createMemoryDataSource,
  createSessionFixture,
  type FixtureRole,
} from "../data/datasource/memory-datasource";
import { DataSourceProvider } from "../data/datasource/context";
import { PlatformProvider } from "../platform/PlatformContext";
import { SessionProvider } from "../app/providers/SessionProvider";
import { AppError } from "../data/http/app-error";
import { ScanScreen } from "./Scan";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
});

const BARCODE = "6901028089296";

/** 系统目录条目（扫码命中后「加入我的商品目录」）。 */
function systemProduct(): CatalogProduct {
  return CatalogProduct.parse({
    id: "product-system-lamp",
    scope: "system",
    name: "山力士露营头灯",
    brand: "山力士",
    category: "户外 / 照明",
    specs: [{ label: "亮度", value: "400lm" }],
    packaging: null,
    color: "#C9805C",
    sizeCm: [6, 5, 3],
    suggestedStock: 2,
    suggestedPlace: "次卧衣柜 · 第 1 层",
    tags: ["户外", "露营"],
    barcodes: [BARCODE],
    status: "active",
    mergedIntoId: null,
    version: 1,
  });
}

/** 家庭目录条目（扫码命中后「编辑商品」）。 */
function familyProduct(): CatalogProduct {
  return CatalogProduct.parse({
    ...systemProduct(),
    id: "product-family-lamp",
    scope: "family",
    name: "我家的露营头灯",
    version: 2,
  });
}

/** 命中/未收录的解析响应。 */
function resolveResponse(product: CatalogProduct | null): ResolveResponse {
  return ResolveResponse.parse({
    barcode: BARCODE,
    format: "ean13",
    status: product ? "hit" : "miss",
    product,
    fallback: product ? null : "manual",
    message: product ? null : "商品库暂未收录该条码",
  });
}

/** 用输入构造服务端返回的家庭商品。 */
function createdFrom(input: FamilyProductRequest): CatalogProduct {
  return CatalogProduct.parse({
    ...systemProduct(),
    id: "product-family-new",
    scope: "family",
    name: input.name,
    brand: input.brand ?? null,
    category: input.category ?? null,
    specs: input.specs,
    packaging: input.packaging ?? null,
    suggestedStock: input.suggestedStock ?? null,
    suggestedPlace: input.suggestedPlace ?? null,
    barcodes: input.barcode ? [input.barcode] : [],
    tags: input.tags,
    version: 1,
  });
}

function LocationProbe() {
  const location = useLocation();
  return <span data-testid="location">{location.pathname + location.search}</span>;
}

interface RenderOptions {
  role?: FixtureRole;
  resolve?: () => ResolveResponse;
  create?: (input: FamilyProductRequest) => Promise<CatalogProduct>;
}

/**
 * 渲染扫码页并注入内存 DataSource、会话和稳定的 `.app` 容器。
 *
 * 解析响应由可变状态驱动：写入成功后模拟服务端下一次解析命中家庭商品，
 * 验证「失效重取」与「就地回填」都不会把新商品冲掉。
 */
function renderScan(options: RenderOptions = {}) {
  let current = options.resolve ? options.resolve() : resolveResponse(systemProduct());
  const resolveMock = vi.fn(async () => ({
    data: current,
    etag: null,
    notModified: false as const,
  }));
  const createMock = vi.fn(async (input: FamilyProductRequest) => {
    const product = options.create
      ? await options.create(input)
      : createdFrom(input);
    current = resolveResponse(product);
    return { data: CatalogProductResponse.parse({ product }), etag: null, replayed: false };
  });
  const patchMock = vi.fn(
    async (productId: string, input: Record<string, unknown>, _options?: { ifMatch?: number }) => {
      const base = current.product ?? familyProduct();
      const product = CatalogProduct.parse({
        ...base,
        ...input,
        id: productId,
        version: base.version + 1,
      });
      current = resolveResponse(product);
      return { data: CatalogProductResponse.parse({ product }), etag: null, replayed: false };
    },
  );

  const dataSource = createMemoryDataSource({
    catalog: {
      resolve: resolveMock as never,
      createFamilyProduct: createMock as never,
      patchFamilyProduct: patchMock as never,
    },
  });
  const queryClient = createAppQueryClient({
    persistence: false,
    overrides: { defaultOptions: { queries: { retry: false } } },
  });
  const app = document.createElement("div");
  app.className = "app";
  document.body.appendChild(app);

  function Providers({ children }: { children: ReactNode }) {
    return (
      <MemoryRouter initialEntries={[`/scan?barcode=${BARCODE}`]}>
        <QueryClientProvider client={queryClient}>
          <DataSourceProvider dataSource={dataSource}>
            <PlatformProvider kind="iphone">
              <SessionProvider
                source={{ load: async () => createSessionFixture(options.role ?? "editor") }}
              >
                {children}
              </SessionProvider>
            </PlatformProvider>
          </DataSourceProvider>
        </QueryClientProvider>
      </MemoryRouter>
    );
  }

  render(
    <Providers>
      <ScanScreen />
      <LocationProbe />
    </Providers>,
  );
  return { createMock, patchMock, resolveMock };
}

describe("扫码结果 → 家庭商品目录", () => {
  it("命中系统目录时提供「加入我的商品目录」，保存后回填结果卡", async () => {
    const { createMock } = renderScan();
    await screen.findByTestId("scan-result");
    expect(screen.getByTestId("scan-result-catalog-add")).toBeTruthy();
    const modelHref = screen.getByTestId("scan-result-model").getAttribute("data-href") ?? "";
    const modelParams = new URLSearchParams(modelHref.split("?")[1] ?? "");
    expect(modelParams.get("name")).toBe("山力士露营头灯");
    expect(modelParams.get("barcode")).toBe(BARCODE);

    fireEvent.click(screen.getByTestId("scan-result-catalog-add"));
    const sheet = await screen.findByTestId("family-catalog-sheet");
    expect(sheet.getAttribute("data-mode")).toBe("add");
    expect((screen.getByTestId("family-catalog-name") as HTMLInputElement).value).toBe(
      "山力士露营头灯",
    );
    expect((screen.getByTestId("family-catalog-barcode") as HTMLInputElement).value).toBe(BARCODE);

    fireEvent.change(screen.getByTestId("family-catalog-name"), {
      target: { value: "山力士头灯（家庭）" },
    });
    fireEvent.click(screen.getByTestId("family-catalog-submit"));

    await waitFor(() => expect(createMock).toHaveBeenCalledTimes(1));
    expect(createMock.mock.calls[0]![0]).toMatchObject({
      name: "山力士头灯（家庭）",
      barcode: BARCODE,
      brand: "山力士",
      color: "#C9805C",
      tags: ["户外", "露营"],
    });
    const feedback = await screen.findByTestId("scan-catalog-feedback");
    expect(feedback.textContent).toContain("已加入我的商品目录");
    // 未收录态已切回命中态，结果卡使用服务端返回的新商品。
    expect(screen.getByTestId("scan-result-name").textContent).toContain("山力士头灯（家庭）");
    expect(screen.getByTestId("scan-result-catalog-edit")).toBeTruthy();
  });

  it("命中家庭目录时提供「编辑商品」，PATCH 携带 If-Match 版本且不回写条码", async () => {
    const { patchMock } = renderScan({ resolve: () => resolveResponse(familyProduct()) });
    await screen.findByTestId("scan-result");
    fireEvent.click(screen.getByTestId("scan-result-catalog-edit"));
    await screen.findByTestId("family-catalog-sheet");
    expect((screen.getByTestId("family-catalog-name") as HTMLInputElement).value).toBe(
      "我家的露营头灯",
    );

    fireEvent.change(screen.getByTestId("family-catalog-name"), {
      target: { value: "露营头灯（改名）" },
    });
    fireEvent.click(screen.getByTestId("family-catalog-submit"));

    await waitFor(() => expect(patchMock).toHaveBeenCalledTimes(1));
    expect(patchMock.mock.calls[0]![0]).toBe("product-family-lamp");
    expect(patchMock.mock.calls[0]![1]).toMatchObject({ name: "露营头灯（改名）" });
    expect(patchMock.mock.calls[0]![2]).toMatchObject({ ifMatch: 2 });
    const patchBody = patchMock.mock.calls[0]![1];
    expect(patchBody).not.toHaveProperty("barcode");
    const feedback = await screen.findByTestId("scan-catalog-feedback");
    expect(feedback.textContent).toContain("已保存商品");
    expect(screen.getByTestId("scan-result-name").textContent).toContain("露营头灯（改名）");
  });

  it("未收录条码提供「加入家庭商品目录」，保存后从 miss 切到命中", async () => {
    const { createMock } = renderScan({ resolve: () => resolveResponse(null) });
    await screen.findByTestId("scan-miss");
    expect(screen.getByTestId("scan-miss-catalog-add")).toBeTruthy();

    fireEvent.click(screen.getByTestId("scan-miss-catalog-add"));
    await screen.findByTestId("family-catalog-sheet");
    expect((screen.getByTestId("family-catalog-name") as HTMLInputElement).value).toBe("");
    expect((screen.getByTestId("family-catalog-barcode") as HTMLInputElement).value).toBe(BARCODE);

    fireEvent.change(screen.getByTestId("family-catalog-name"), {
      target: { value: "新收录的露营头灯" },
    });
    fireEvent.click(screen.getByTestId("family-catalog-submit"));

    await waitFor(() => expect(createMock).toHaveBeenCalledTimes(1));
    const feedback = await screen.findByTestId("scan-catalog-feedback");
    expect(feedback.textContent).toContain("已加入我的商品目录");
    expect(screen.getByTestId("scan-screen").getAttribute("data-stage")).toBe("result");
    expect(screen.getByTestId("scan-result-name").textContent).toContain("新收录的露营头灯");
  });

  it("保存失败时在表单内展示可读原因，不关闭表单", async () => {
    const { createMock } = renderScan({
      create: async () => {
        throw new AppError({
          code: "CONFLICT",
          status: 409,
          title: "条码 6901028089296 已被本家庭其他商品占用",
        });
      },
    });
    await screen.findByTestId("scan-result");
    fireEvent.click(screen.getByTestId("scan-result-catalog-add"));
    await screen.findByTestId("family-catalog-sheet");
    fireEvent.click(screen.getByTestId("family-catalog-submit"));

    const error = await screen.findByTestId("family-catalog-error");
    expect(error.textContent).toContain("已被本家庭其他商品占用");
    expect(screen.getByTestId("family-catalog-sheet")).toBeTruthy();
    expect(createMock).toHaveBeenCalledTimes(1);
  });

  it("viewer 只读：目录与模型入口禁用并说明原因", async () => {
    renderScan({ role: "viewer" });
    await screen.findByTestId("scan-result");
    const add = screen.getByTestId("scan-result-catalog-add");
    await waitFor(() => expect(add.hasAttribute("disabled")).toBe(true));
    expect(screen.getByTestId("scan-result-model").hasAttribute("disabled")).toBe(true);
    const reason = await screen.findByTestId("scan-write-reason");
    expect(reason.textContent).toContain("只读成员");
  });
});

describe("扫码 → 创建物品流程不回归", () => {
  it("「确认并填写」仍携带条码跳转 /add", async () => {
    renderScan();
    await screen.findByTestId("scan-result");
    fireEvent.click(screen.getByTestId("scan-result-confirm"));
    await waitFor(() =>
      expect(screen.getByTestId("location").textContent).toBe(`/add?barcode=${BARCODE}`),
    );
  });

  it("命中系统目录时仍保留重新扫描与换条码出口", async () => {
    renderScan();
    await screen.findByTestId("scan-result");
    expect(screen.getByTestId("scan-result-rescan")).toBeTruthy();
    expect(screen.getByTestId("scan-result-manual")).toBeTruthy();
  });
});
