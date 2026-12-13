import { describe, expect, it, vi } from "vitest";
import { QueryClient } from "@tanstack/react-query";
import {
  ItemDTO,
  StockMutationResponse,
} from "@guiwei/shared";
import type { ItemDTO as ItemDTOType } from "@guiwei/shared";

import { createMemoryDataSource } from "../../data/datasource/memory-datasource";
import type { WriteOptions } from "../../data/http/types";
import { AppError } from "../../data/http/app-error";
import { invalidateInventoryWrite } from "../../data/query/invalidation";
import { QK } from "../../data/query/query-keys";
import {
  applyStockResponse,
  executeStockAction,
  executeThresholdPatch,
  shouldReuseStockIdempotencyKey,
} from "./mutations";

/** 物品夹具：带库存与批次快照。 */
function makeItem(overrides: Partial<ItemDTOType> = {}): ItemDTOType {
  return ItemDTO.parse({
    id: "item-1",
    cabinetId: null,
    roomId: null,
    cellKey: null,
    containerId: null,
    name: "咖啡豆",
    description: null,
    categoryId: null,
    categoryPath: null,
    tags: [],
    quantity: 5,
    unit: "袋",
    status: "stored",
    brand: null,
    barcode: null,
    color: null,
    material: null,
    dimensionsCm: null,
    attributes: {},
    packaging: null,
    specs: [],
    purchaseDate: null,
    purchasePriceCents: null,
    currency: null,
    warrantyUntil: null,
    expiresAt: null,
    model: null,
    photos: [],
    isFavorite: false,
    inventory: {
      itemId: "item-1",
      total: 10,
      remaining: 5,
      unit: "袋",
      lowThreshold: null,
      effectiveThreshold: 2,
      low: false,
      version: 7,
      updatedAt: "2026-01-01T00:00:00Z",
    },
    lots: [],
    lastUsedAt: null,
    lastMovedAt: null,
    splitFromItemId: null,
    deletedAt: null,
    purgeAt: null,
    deletedBy: null,
    version: 4,
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
    ...overrides,
  });
}

function makeResponse(item = makeItem()): StockMutationResponse {
  const inventory = item.inventory!;
  return StockMutationResponse.parse({
    item,
    inventory,
    log: {
      id: "log-1",
      action: "out",
      amount: -2,
      note: null,
      requestId: "req-1",
      byMember: null,
      at: "2026-01-01T00:00:00Z",
    },
    lowStock: false,
    version: inventory.version,
  });
}

describe("库存写执行器", () => {
  it("take 带 If-Match 库存版本与幂等键，返回服务端响应", async () => {
    const response = makeResponse();
    let captured:
      | { itemId: string; input: unknown; options: WriteOptions | undefined }
      | undefined;
    const dataSource = createMemoryDataSource({
      inventory: {
        take: vi.fn(async (itemId, input, options) => {
          captured = { itemId, input, options };
          return { data: response, etag: null, replayed: false };
        }),
      },
    });

    const result = await executeStockAction(
      dataSource,
      "item-1",
      { kind: "take", input: { amount: 2, note: null } },
      7,
      "idem-1",
    );

    expect(result.inventory.remaining).toBe(5);
    expect(captured?.itemId).toBe("item-1");
    expect(captured?.input).toEqual({ amount: 2, note: null });
    expect(captured?.options).toEqual({ ifMatch: 7, idempotencyKey: "idem-1" });
  });

  it("restock 与 adjust 分派到对应端点并透传请求体", async () => {
    const response = makeResponse();
    const restock = vi.fn(async () => ({ data: response, etag: null, replayed: false }));
    const adjust = vi.fn(async () => ({ data: response, etag: null, replayed: false }));
    const dataSource = createMemoryDataSource({ inventory: { restock, adjust } });

    await executeStockAction(
      dataSource,
      "item-1",
      { kind: "restock", input: { amount: 3, batchNo: "A-1" } },
      7,
      "idem-r",
    );
    await executeStockAction(
      dataSource,
      "item-1",
      { kind: "adjust", input: { remaining: 4, note: "月末盘点" } },
      7,
      "idem-a",
    );

    expect(restock).toHaveBeenCalledWith(
      "item-1",
      { amount: 3, batchNo: "A-1" },
      { ifMatch: 7, idempotencyKey: "idem-r" },
    );
    expect(adjust).toHaveBeenCalledWith(
      "item-1",
      { remaining: 4, note: "月末盘点" },
      { ifMatch: 7, idempotencyKey: "idem-a" },
    );
  });

  it("409 错误原样抛出，由页面映射为可读文案", async () => {
    const error = new AppError({
      code: "STOCK_INSUFFICIENT",
      status: 409,
      title: "库存不足",
      remaining: 1,
      requested: 3,
    });
    const dataSource = createMemoryDataSource({
      inventory: {
        take: vi.fn(async () => {
          throw error;
        }),
      },
    });

    await expect(
      executeStockAction(dataSource, "item-1", { kind: "take", input: { amount: 3 } }, 7, "idem-x"),
    ).rejects.toBe(error);
  });

  it("网络/5xx 重试复用幂等键，4xx 换新键", () => {
    expect(shouldReuseStockIdempotencyKey(new AppError({ code: "INTERNAL", status: 0, title: "断网" }))).toBe(true);
    expect(shouldReuseStockIdempotencyKey(new AppError({ code: "INTERNAL", status: 503, title: "不可用" }))).toBe(true);
    expect(shouldReuseStockIdempotencyKey(new AppError({ code: "CONFLICT", status: 409, title: "冲突" }))).toBe(false);
  });

  it("阈值 PATCH 只带 If-Match，不使用写幂等键", async () => {
    const response = {
      inventory: { ...makeItem().inventory!, lowThreshold: 3, effectiveThreshold: 3, version: 8 },
    };
    let captured: WriteOptions | undefined;
    const dataSource = createMemoryDataSource({
      inventory: {
        patch: vi.fn(async (_itemId, _input, options) => {
          captured = options;
          return { data: response, etag: null, replayed: false };
        }),
      },
    });

    const result = await executeThresholdPatch(dataSource, "item-1", { lowThreshold: 3 }, 7);
    expect(result.inventory.lowThreshold).toBe(3);
    expect(captured).toEqual({ ifMatch: 7 });
  });
});

describe("库存写后的缓存与失效", () => {
  it("响应写入详情/库存缓存", () => {
    const client = new QueryClient();
    const before = makeItem();
    const after = makeItem({
      version: 5,
      inventory: { ...before.inventory!, remaining: 3, version: 8, low: false },
    });
    client.setQueryData(QK.items.detail("item-1"), { item: before });
    client.setQueryData(QK.items.inventory("item-1"), { inventory: before.inventory });

    applyStockResponse(client, "item-1", makeResponse(after));

    expect(
      (client.getQueryData(QK.items.detail("item-1")) as { item: ItemDTOType }).item.inventory
        ?.remaining,
    ).toBe(3);
    expect(
      (client.getQueryData(QK.items.inventory("item-1")) as { inventory: ItemDTOType["inventory"] })
        .inventory?.version,
    ).toBe(8);
  });

  it("失效详情、库存、批次、FEFO、首页与管理统计", async () => {
    const client = new QueryClient();
    const keys = [
      QK.items.detail("item-1"),
      QK.items.inventory("item-1"),
      QK.items.lots("item-1"),
      QK.items.fefo("item-1", 2),
      QK.home.summary,
      QK.admin.stats,
    ];
    for (const key of keys) client.setQueryData(key, { placeholder: true });

    await invalidateInventoryWrite(client, "item-1");

    for (const key of keys) {
      expect(client.getQueryState(key)?.isInvalidated, JSON.stringify(key)).toBe(true);
    }
  });
});
