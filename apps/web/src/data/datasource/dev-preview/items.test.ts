import { describe, expect, it } from "vitest";
import { ItemResponse, type CreateItemRequest } from "@guiwei/shared";

import { createPreviewItemStore } from "./items";

/** 创建预览物品仓库：位置解析只服务物品夹具，不影响批次回显。 */
function createStore() {
  return createPreviewItemStore({
    campingCellKey: "cell-1",
    campingBoxId: null,
    bedroomRoomId: "room-bedroom",
    hallRoomId: "room-hall",
    photoUrl: "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg'/%3E",
    resolvePlacement: {
      cell: () => ({ cabinetId: "cab-1", roomId: "room-bedroom" }),
      container: () => null,
    },
    conflict: () => false,
    taxonomy: {
      categoryPath: () => null,
      tags: () => [],
    },
  });
}

/** 带初始库存与批次的创建请求（与 /add 表单映射一致）。 */
function createRequest(): CreateItemRequest {
  return {
    name: "咖啡豆",
    description: null,
    categoryId: null,
    tagIds: [],
    quantity: 3,
    unit: "件",
    brand: null,
    barcode: null,
    color: "#C9805C",
    material: null,
    dimensionsCm: null,
    attributes: { materialLabel: "PP" },
    packaging: null,
    specs: [],
    purchaseDate: null,
    purchasePriceCents: null,
    currency: null,
    warrantyUntil: null,
    expiresAt: null,
    model: null,
    placement: { inbox: true },
    photoFileIds: [],
    inventory: { total: 3, unit: "件" },
    lots: [
      { batchNo: "2026-11-A", expiresAt: "2026-12-01", quantity: 2, note: "山姆" },
      { batchNo: null, expiresAt: null, quantity: 1, note: null },
    ],
    splitFromItemId: null,
  };
}

describe("dev-preview 物品写端口的库存与批次回显", () => {
  it("创建时写入初始库存与批次，详情立即读得到", () => {
    const store = createStore();
    const created = ItemResponse.parse(store.create(createRequest())).item;

    expect(created.inventory?.total).toBe(3);
    expect(created.inventory?.remaining).toBe(3);
    expect(created.lots).toHaveLength(2);
    expect(created.lots[0]?.batchNo).toBe("2026-11-A");
    expect(created.lots[0]?.expiresAt).toBe("2026-12-01");
    expect(created.lots[1]?.batchNo).toBeNull();
    expect(created.lots[1]?.quantity).toBe(1);

    const detail = store.get(created.id);
    expect(detail.inventory?.remaining).toBe(3);
    expect(detail.lots.map((lot) => lot.quantity)).toEqual([2, 1]);
  });

  it("编辑名称不覆盖已有批次（批次走独立端点）", () => {
    const store = createStore();
    const created = ItemResponse.parse(store.create(createRequest())).item;

    const patched = ItemResponse.parse(
      store.patch(created.id, { name: "咖啡豆（新）" }),
    ).item;

    expect(patched.name).toBe("咖啡豆（新）");
    expect(patched.lots).toEqual(created.lots);
    expect(patched.inventory?.remaining).toBe(3);
  });
});
