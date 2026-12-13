/** @vitest-environment jsdom */
/**
 * 添加页条码交接的交互断言：不重复 resolve、prepare 商品图、有图才做视觉 AI、
 * 目录/AI 合并、模型建议预选、手动新建不请求。
 *
 * 测试通过内存 DataSource 注入各端口；不启动后端、不调用真实 AI。
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import {
  BarcodePrepareResponse,
  ItemListResponse,
  LocationTreeResponse,
  ModelSuggestionResponse,
  RecognizeResponse,
  ResolveResponse,
  type CatalogProduct,
  type ModelSuggestionRequest,
  type RecognizeRequest,
} from "@guiwei/shared";

import { createAppQueryClient } from "../data/query/query-client";
import { QK } from "../data/query/query-keys";
import { createMemoryDataSource } from "../data/datasource/memory-datasource";
import { DataSourceProvider } from "../data/datasource/context";
import { SessionProvider } from "../app/providers/SessionProvider";
import { PlatformProvider } from "../platform/PlatformContext";
import { AddItemScreen } from "./AddItem";

vi.mock("../components/ItemPreview", () => ({
  ItemPreview: () => <span data-testid="item-preview">3D 预览</span>,
}));

const tree = LocationTreeResponse.parse({
  rooms: [
    {
      id: "room-1",
      name: "书房",
      sortOrder: 0,
      cabinets: [
        {
          id: "cab-1",
          name: "抽屉柜",
          template: "drawer_unit",
          structureRevision: 1,
          cells: [
            {
              key: "s0:r0:c0",
              kind: "drawer",
              x: 0,
              y: 0,
              w: 1,
              h: 1,
              capacity: { usedPoints: 1, capacityPoints: 4, over: 0, displayOnly: true },
              itemCount: 0,
              containerCount: 0,
              structureRevision: 1,
              label: "第 1 层",
              containers: [],
            },
          ],
        },
      ],
    },
  ],
  inbox: { itemCount: 0, containerCount: 0 },
});

const recent = ItemListResponse.parse({ items: [], nextCursor: null, hasMore: false });

/** 扫码命中的商品夹具：名称/品牌/厂家用于视觉提示与目录预填。 */
function catalogProduct(overrides: Partial<CatalogProduct> = {}): CatalogProduct {
  return {
    id: "product-1",
    scope: "system",
    name: "目录头灯",
    brand: "目录品牌",
    manufacturer: "目录厂家",
    description: "目录描述",
    category: "户外 / 照明",
    specs: [{ label: "亮度", value: "300lm" }],
    packaging: null,
    color: "#111111",
    sizeCm: [10, 20, 30],
    suggestedStock: null,
    suggestedPlace: null,
    tags: ["目录标签"],
    barcodes: ["6901028089296"],
    status: "active",
    mergedIntoId: null,
    version: 1,
    ...overrides,
  };
}

/** 视觉草稿：名称/分类置信达标，规格与标签用于并集断言。 */
function recognizeDraft(name = "AI 头灯") {
  return {
    name,
    category: "AI 分类",
    color: "#222222",
    sizeCm: [4, 5, 6] as [number, number, number],
    specs: [{ label: "续航", value: "8h" }],
    packaging: null,
    tags: ["AI 标签"],
    confidence: 0.9,
    locationSuggestion: null,
    warnings: [],
  };
}

const READ_OK = <T,>(data: T) => ({ data, etag: null, notModified: false as const });
const WRITE_OK = <T,>(data: T) => ({ data, etag: null, replayed: false });

/** 渲染添加页并注入扫码/商品图/AI/建议端口。 */
function renderAdd(options: {
  entry: string | { pathname: string; search?: string; state?: unknown };
  resolve?: (barcode: string) => ResolveResponse;
  prepare?: (barcode: string) => BarcodePrepareResponse;
  recognize?: (input: RecognizeRequest) => RecognizeResponse;
  suggest?: (input: ModelSuggestionRequest) => ModelSuggestionResponse;
}) {
  const resolveSpy = vi.fn(async (barcode: string) =>
    READ_OK(options.resolve ? options.resolve(barcode) : ResolveResponse.parse({
      barcode,
      format: "ean13",
      status: "hit",
      product: catalogProduct(),
      fallback: null,
      message: null,
    })),
  );
  const prepareSpy = vi.fn(async (input: { barcode: string }) =>
    WRITE_OK(
      options.prepare
        ? options.prepare(input.barcode)
        : BarcodePrepareResponse.parse({
            barcode: input.barcode,
            imageFileId: "file-product-1",
            width: 800,
            height: 800,
            warning: null,
          }),
    ),
  );
  const recognizeSpy = vi.fn(async (input: RecognizeRequest) =>
    WRITE_OK(
      options.recognize
        ? options.recognize(input)
        : RecognizeResponse.parse({
            mode: "draft",
            fallback: null,
            usedAI: true,
            draft: recognizeDraft(),
          }),
    ),
  );
  const suggestSpy = vi.fn(async (_input: ModelSuggestionRequest) =>
    WRITE_OK(
      options.suggest
        ? options.suggest(_input)
        : ModelSuggestionResponse.parse({
            suggestion: {
              modelId: "model-1",
              modelName: "预览木盒",
              scope: "system",
              revisionDigest: `sha256:${"2".repeat(64)}`,
              confidence: 0.88,
              reason: "名称相近",
            },
            reason: null,
          }),
    ),
  );
  const queryClient = createAppQueryClient({ persistence: false });
  queryClient.setQueryData(QK.locations.tree({ withContainers: true }), tree);
  const dataSource = createMemoryDataSource({
    cabinets: {
      getLocationTree: async () => READ_OK(tree),
    },
    items: {
      list: async () => READ_OK(recent),
    },
    catalog: {
      resolve: resolveSpy as never,
      prepare: prepareSpy as never,
    },
    ai: {
      recognize: recognizeSpy as never,
      suggestModel: suggestSpy as never,
    },
  });
  const rendered = render(
    <div className="app">
      <MemoryRouter initialEntries={[options.entry as never]}>
        <QueryClientProvider client={queryClient}>
          <DataSourceProvider dataSource={dataSource}>
            <SessionProvider>
              <PlatformProvider kind="iphone">
                <AddItemScreen />
              </PlatformProvider>
            </SessionProvider>
          </DataSourceProvider>
        </QueryClientProvider>
      </MemoryRouter>
    </div>,
  );
  return { ...rendered, resolveSpy, prepareSpy, recognizeSpy, suggestSpy, queryClient };
}

afterEach(() => {
  cleanup();
});

describe("扫码交接", () => {
  it("路由携带命中商品时不重复 resolve，prepare 后以商品图做视觉 AI 并预选模型", async () => {
    const { resolveSpy, prepareSpy, recognizeSpy, suggestSpy, container } = renderAdd({
      entry: {
        pathname: "/add",
        search: "?barcode=6901028089296",
        state: { barcode: "6901028089296", product: catalogProduct(), lookup: "hit" },
      },
    });

    await waitFor(() => expect(prepareSpy).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(recognizeSpy).toHaveBeenCalledTimes(1));

    // 条码交接不再调用目录解析。
    expect(resolveSpy).not.toHaveBeenCalled();
    expect(prepareSpy.mock.calls[0]?.[0]).toEqual({ barcode: "6901028089296" });
    const recognizeInput = recognizeSpy.mock.calls[0]?.[0];
    expect(recognizeInput?.fileId).toBe("file-product-1");
    expect(recognizeInput?.hint).toContain("目录头灯");
    expect(recognizeInput?.hint).toContain("目录品牌");
    expect(recognizeInput?.hint).toContain("目录厂家");
    expect((recognizeInput?.hint ?? "").length).toBeLessThanOrEqual(200);

    // 合并后的值与模型建议入参：AI 名称/分类 + 目录品牌/厂家 + 标签并集。
    await waitFor(() => expect(suggestSpy).toHaveBeenCalledTimes(1));
    expect(suggestSpy.mock.calls[0]?.[0]).toMatchObject({
      name: "AI 头灯",
      category: "AI 分类",
      tags: ["目录标签", "AI 标签"],
    });

    await waitFor(() =>
      expect(screen.getByTestId("add-model-preselected").textContent).toContain("预览木盒"),
    );
    expect((screen.getByTestId("add-name") as HTMLInputElement).value).toBe("AI 头灯");

    // 商品图作为唯一/最后一张照片进入草稿。
    const tiles = container.querySelectorAll('[data-testid^="add-photo-tile-"]');
    expect(tiles).toHaveLength(1);
    expect(tiles[0]?.getAttribute("data-testid")).toBe("add-photo-tile-file-product-1");
    expect(tiles[0]?.textContent).toContain("商品图");
  });

  it("用户在商品图之前已有照片时，商品图固定最后且新照片不会越过它", async () => {
    const { container } = renderAdd({
      entry: {
        pathname: "/add",
        search: "?barcode=6901028089296&photo=file-user-1",
        state: { barcode: "6901028089296", product: catalogProduct(), lookup: "hit" },
      },
    });

    await waitFor(() =>
      expect(container.querySelectorAll('[data-testid^="add-photo-tile-"]')).toHaveLength(2),
    );
    const tiles = [...container.querySelectorAll('[data-testid^="add-photo-tile-"]')];
    expect(tiles[0]?.getAttribute("data-testid")).toBe("add-photo-tile-file-user-1");
    expect(tiles[1]?.getAttribute("data-testid")).toBe("add-photo-tile-file-product-1");

    // 商品图的排序与设主图按钮锁定，但删除可用。
    expect(
      (screen.getByTestId("add-photo-down-file-user-1") as HTMLButtonElement).disabled,
    ).toBe(true);
    expect(
      (screen.getByTestId("add-photo-primary-file-product-1") as HTMLButtonElement).disabled,
    ).toBe(true);
    expect(
      (screen.getByTestId("add-photo-remove-file-product-1") as HTMLButtonElement).disabled,
    ).toBe(false);
  });

  it("无商品图时只做目录预填，不调用视觉 AI、不预选模型", async () => {
    const { resolveSpy, prepareSpy, recognizeSpy, suggestSpy } = renderAdd({
      entry: {
        pathname: "/add",
        search: "?barcode=6901028089296",
        state: { barcode: "6901028089296", product: catalogProduct(), lookup: "hit" },
      },
      prepare: (barcode) =>
        BarcodePrepareResponse.parse({
          barcode,
          imageFileId: null,
          width: null,
          height: null,
          warning: "商品图没能下载，仍可保存",
        }),
    });

    await waitFor(() => expect(prepareSpy).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getByTestId("add-ai-notice").textContent).toContain("商品图"));
    expect(resolveSpy).not.toHaveBeenCalled();
    expect(recognizeSpy).not.toHaveBeenCalled();
    expect(suggestSpy).not.toHaveBeenCalled();
    expect(screen.getByTestId("add-model-empty")).toBeTruthy();
    expect((screen.getByTestId("add-name") as HTMLInputElement).value).toBe("目录头灯");
    expect(containerPhotoCount()).toBe(0);
  });
});

describe("条码深链", () => {
  it("无路由 state 时用同一「条码商品」对话框查询一次，确认后交接且不再查询", async () => {
    const { resolveSpy, prepareSpy, recognizeSpy, suggestSpy } = renderAdd({
      entry: "/add?barcode=6901028089296",
    });

    await waitFor(() => expect(resolveSpy).toHaveBeenCalledTimes(1));
    const primary = await screen.findByTestId("barcode-product-primary");
    await waitFor(() => expect(primary.textContent).toContain("确认生成物品"));
    fireEvent.click(primary);

    await waitFor(() => expect(prepareSpy).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(recognizeSpy).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(suggestSpy).toHaveBeenCalledTimes(1));
    expect(resolveSpy).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId("barcode-product-sheet")).toBeNull();
  });

  it("深链未命中时关闭对话框并保留条码，不再查询、不下载商品图", async () => {
    const { resolveSpy, prepareSpy, recognizeSpy } = renderAdd({
      entry: "/add?barcode=6900000000007",
      resolve: (barcode) =>
        ResolveResponse.parse({
          barcode,
          format: "ean13",
          status: "miss",
          product: null,
          fallback: "manual",
          message: "商品库暂未收录该条码",
        }),
    });

    await waitFor(() => expect(resolveSpy).toHaveBeenCalledTimes(1));
    const primary = await screen.findByTestId("barcode-product-primary");
    await waitFor(() => expect(primary.textContent).toContain("手动生成物品"));
    fireEvent.click(primary);

    await waitFor(() =>
      expect(screen.getByTestId("add-ai-notice").textContent).toContain("还没有收录"),
    );
    expect(screen.queryByTestId("barcode-product-sheet")).toBeNull();
    expect((screen.getByTestId("add-barcode") as HTMLInputElement).value).toBe("6900000000007");
    expect(resolveSpy).toHaveBeenCalledTimes(1);
    expect(prepareSpy).not.toHaveBeenCalled();
    expect(recognizeSpy).not.toHaveBeenCalled();
  });
});

describe("模型建议的触发边界", () => {
  it("手动新建不查询目录、不下载商品图、不调用识别与模型建议", async () => {
    const { resolveSpy, prepareSpy, recognizeSpy, suggestSpy } = renderAdd({
      entry: "/add?stage=form",
    });

    expect((screen.getByTestId("add-name") as HTMLInputElement).value).toBe("");
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(resolveSpy).not.toHaveBeenCalled();
    expect(prepareSpy).not.toHaveBeenCalled();
    expect(recognizeSpy).not.toHaveBeenCalled();
    expect(suggestSpy).not.toHaveBeenCalled();
    expect(screen.getByTestId("add-model-empty")).toBeTruthy();
  });

  it("拍照 AI 草稿合并后同样请求模型建议并预选", async () => {
    const { suggestSpy } = renderAdd({
      entry: "/add?stage=form&photo=file-user-1",
      recognize: () =>
        RecognizeResponse.parse({
          mode: "draft",
          fallback: null,
          usedAI: true,
          draft: recognizeDraft("拍照头灯"),
        }),
    });

    await waitFor(() => expect(suggestSpy).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(screen.getByTestId("add-model-preselected").textContent).toContain("预览木盒"),
    );
    expect(suggestSpy.mock.calls[0]?.[0]).toMatchObject({ name: "拍照头灯" });
  });
});

/** 当前可见的草稿照片数量（商品图也计入）。 */
function containerPhotoCount(): number {
  const count = screen.getByTestId("add-photo-count").textContent ?? "";
  return Number.parseInt(count, 10);
}
