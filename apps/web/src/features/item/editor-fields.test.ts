import { describe, expect, it } from "vitest";
import type { ItemDTO } from "@guiwei/shared";

import {
  ITEM_EDITOR_FIELD_LABELS,
  ITEM_EDITOR_FIELD_ORDER,
  buildItemPatchFromValues,
  itemEditorDraftFromItem,
  itemEditorHasChanges,
  itemEditorPatchFromDraft,
  itemEditorStatusOptions,
  validateItemEditorDraft,
} from "./editor-fields";

/** 完整物品夹具：覆盖分类/标签/价格/尺寸/规格等编辑字段。 */
function item(overrides: Partial<ItemDTO> = {}): ItemDTO {
  return {
    id: "item-1",
    cabinetId: "cab-1",
    roomId: "room-1",
    cellKey: "cab-1-s0:r0:c0",
    containerId: null,
    name: "保温杯",
    description: "放在上层",
    categoryId: "cat-kitchen",
    categoryPath: "厨房 / 饮用",
    tags: [{ id: "tag-1", name: "常备", color: null }],
    quantity: 2,
    unit: "件",
    status: "stored",
    brand: "膳魔师",
    barcode: "6901234567890",
    manufacturer: "膳魔师（中国）",
    modelName: "JNL-500",
    color: "#C9805C",
    material: null,
    dimensionsCm: { w: 7, h: 22, d: 7 },
    attributes: { materialLabel: "316 不锈钢", customFlag: true },
    packaging: null,
    specs: [{ label: "容量", value: "500ml" }],
    purchaseDate: null,
    purchasePriceCents: 2990,
    currency: "CNY",
    warrantyUntil: null,
    expiresAt: null,
    model: null,
    photos: [],
    isFavorite: false,
    inventory: null,
    lots: [],
    lastUsedAt: null,
    lastMovedAt: null,
    splitFromItemId: null,
    deletedAt: null,
    purgeAt: null,
    deletedBy: null,
    version: 4,
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-02T00:00:00Z",
    ...overrides,
  } as ItemDTO;
}

describe("物品编辑字段清单", () => {
  it("覆盖客户端与契约要求的所有可写字段", () => {
    const expected = [
      "名称",
      "分类",
      "标签",
      "品牌",
      "厂家",
      "型号",
      "价格",
      "条码",
      "颜色",
      "尺寸",
      "规格",
      "状态",
      "单位",
      "购买日期",
      "保修至",
      "有效期至",
      "数量",
      "材质",
      "包装",
      "备注",
    ];
    expect(ITEM_EDITOR_FIELD_ORDER.map((key) => ITEM_EDITOR_FIELD_LABELS[key])).toEqual(expected);
    expect(ITEM_EDITOR_FIELD_ORDER).toHaveLength(20);
  });

  it("DTO → 草稿：分类/标签取实体关联，规格不再含分类/标签行", () => {
    const draft = itemEditorDraftFromItem(item());
    expect(draft.name).toBe("保温杯");
    expect(draft.categoryId).toBe("cat-kitchen");
    expect(draft.tagIds).toEqual(["tag-1"]);
    expect(draft.category).toBe("厨房 / 饮用");
    expect(draft.specs).toEqual([{ label: "容量", value: "500ml" }]);
    expect(draft.priceYuan).toBe("29.90");
    expect(draft.sizeText).toEqual(["7", "22", "7"]);
    expect(draft.status).toBe("stored");
  });

  it("未修改的往返草稿没有可提交差异", () => {
    const base = item();
    const draft = itemEditorDraftFromItem(base);
    expect(itemEditorHasChanges(draft, base)).toBe(false);
  });
});

describe("物品编辑 PATCH 映射", () => {
  it("名称/分类/标签/单位/日期/品牌/价格/尺寸/规格/数量/状态均映射到契约字段", () => {
    const base = item({ attributes: { materialLabel: "316 不锈钢", customFlag: true } });
    const draft = {
      ...itemEditorDraftFromItem(base),
      name: "新保温杯",
      categoryId: "cat-outdoor",
      tagIds: ["tag-1", "tag-2"],
      unit: "个",
      purchaseDate: "2026-02-01",
      warrantyUntil: "2027-02-01",
      expiresAt: "2027-06-30",
      brand: "象印",
      manufacturer: "象印中国",
      modelName: "SM-SA48",
      priceYuan: "399.00",
      barcode: "6901234567891",
      color: "#111111",
      sizeText: ["8", "23", "8"] as [string, string, string],
      specs: [{ label: "容量", value: "480ml" }],
      status: "lost" as const,
      quantity: "3",
      description: "新的备注",
    };

    const result = itemEditorPatchFromDraft(draft, base);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const patch = result.patch;
    expect(patch.name).toBe("新保温杯");
    expect(patch.categoryId).toBe("cat-outdoor");
    expect(patch.tagIds).toEqual(["tag-1", "tag-2"]);
    expect(patch.unit).toBe("个");
    expect(patch.purchaseDate).toBe("2026-02-01");
    expect(patch.warrantyUntil).toBe("2027-02-01");
    expect(patch.expiresAt).toBe("2027-06-30");
    expect(patch.brand).toBe("象印");
    expect(patch.manufacturer).toBe("象印中国");
    expect(patch.modelName).toBe("SM-SA48");
    expect(patch.purchasePriceCents).toBe(39900);
    expect(patch.currency).toBe("CNY");
    expect(patch.barcode).toBe("6901234567891");
    expect(patch.color).toBe("#111111");
    expect(patch.dimensionsCm).toEqual({ w: 8, h: 23, d: 8 });
    expect(patch.quantity).toBe(3);
    expect(patch.status).toBe("lost");
    // 规格发生变化（500ml→480ml）要提交；扩展属性未变化则不提交。
    expect(patch.specs).toEqual([{ label: "容量", value: "480ml" }]);
    expect(patch.attributes).toBeUndefined();
  });

  it("库存型物品不提交数量；借出中不伪造状态", () => {
    const inventoryItem = item({
      inventory: {
        itemId: "item-1",
        total: 3,
        remaining: 2,
        unit: "件",
        lowThreshold: null,
        effectiveThreshold: 1,
        low: false,
        version: 2,
        updatedAt: "2026-01-01T00:00:00Z",
      },
      status: "lent",
    });
    const draft = { ...itemEditorDraftFromItem(inventoryItem), quantity: "99", status: "stored" as const };
    const result = itemEditorPatchFromDraft(draft, inventoryItem);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.patch.quantity).toBeUndefined();
    expect(result.patch.status).toBeUndefined();
    expect(itemEditorStatusOptions(inventoryItem)).toEqual([]);
  });

  it("清空分类/标签时提交 null / 空数组，并清理旧文字属性", () => {
    const base = item({
      attributes: { categoryLabel: "厨房", tagLabels: ["常备"], materialLabel: "316 不锈钢", customFlag: true },
    });
    const draft = { ...itemEditorDraftFromItem(base), categoryId: null, tagIds: [] };
    const result = itemEditorPatchFromDraft(draft, base);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.patch.categoryId).toBeNull();
    expect(result.patch.tagIds).toEqual([]);
    // 旧文字属性被清理，其他扩展属性保留；规格未变化 → 不提交。
    expect(result.patch.attributes).toEqual({ materialLabel: "316 不锈钢", customFlag: true });
    expect(result.patch.specs).toBeUndefined();
  });

  it("底层完整载荷保留其他客户端写入的扩展属性", () => {
    const patch = buildItemPatchFromValues({
      name: "抽纸",
      description: "",
      category: "",
      tags: [],
      specs: [],
      brand: "",
      manufacturer: "",
      modelName: "",
      priceYuan: "",
      barcode: "",
      color: "",
      dimensions: null,
      attributes: { materialLabel: "纸", other: "keep" },
    });
    // 扩展属性原样保留。
    expect(patch.attributes).toEqual({ materialLabel: "纸", other: "keep" });
  });
});

describe("物品编辑校验", () => {
  it("必填/条码/价格/尺寸/规格错误可读且按字段返回", () => {
    const base = item();
    const draft = {
      ...itemEditorDraftFromItem(base),
      name: "",
      barcode: "abc",
      priceYuan: "12.345",
      sizeText: ["7", "", "7"] as [string, string, string],
      specs: [{ label: "容量", value: "" }],
    };
    const errors = validateItemEditorDraft(draft, base);
    expect(errors.name).toContain("请填写物品名称");
    expect(errors.barcode).toContain("条码");
    expect(errors.priceYuan).toContain("价格");
    expect(errors.sizeText).toContain("尺寸");
    expect(errors.specs).toContain("规格值");
  });

  it("标签数量与单标签长度受限", () => {
    const base = item();
    const draft = {
      ...itemEditorDraftFromItem(base),
      tags: Array.from({ length: 21 }, (_, index) => `标签${index}`),
    };
    expect(validateItemEditorDraft(draft, base).tags).toContain("最多 20");
    const longTag = { ...itemEditorDraftFromItem(base), tags: ["长".repeat(41)] };
    expect(validateItemEditorDraft(longTag, base).tags).toContain("40");
  });

  it("无库存时数量必须是 1–9999 整数", () => {
    const base = item();
    const draft = { ...itemEditorDraftFromItem(base), quantity: "0" };
    expect(validateItemEditorDraft(draft, base).quantity).toContain("1–9999");
  });
});
