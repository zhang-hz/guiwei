import { describe, expect, it } from "vitest";
import type { CatalogProduct, RecognizedDraft } from "@guiwei/shared";

import { createAddItemDraft } from "./add-model";
import {
  applyBarcodeDraft,
  barcodeRecognizeHint,
  editedFieldsAfterPatch,
  mergeBarcodeDraft,
} from "./barcode-draft";

/** 目录商品夹具：所有参与合并的字段都有值，便于逐字段断言。 */
function product(overrides: Partial<CatalogProduct> = {}): CatalogProduct {
  return {
    id: "product-1",
    scope: "third_party_cache",
    name: "目录头灯",
    brand: "目录品牌",
    manufacturer: "目录厂家",
    description: "目录描述",
    category: "目录分类",
    specs: [
      { label: "亮度", value: "300lm" },
      { label: "防水", value: "IPX4" },
    ],
    packaging: { base: "件", outer: "盒", inner: "袋", perOuter: 12, perInner: 10, level: "base" },
    color: "#111111",
    sizeCm: [10, 20, 30],
    suggestedStock: 1,
    suggestedPlace: null,
    tags: ["目录标签", "共用"],
    barcodes: ["6901028089296"],
    status: "active",
    mergedIntoId: null,
    version: 1,
    ...overrides,
  };
}

/** AI 草稿夹具：名称/分类/颜色置信达标，规格与标签用于并集/补缺。 */
function aiDraft(overrides: Partial<RecognizedDraft> = {}): RecognizedDraft {
  return {
    name: "AI 头灯",
    category: "AI 分类",
    color: "#222222",
    sizeCm: [5, 6, 7],
    specs: [
      { label: "亮度", value: "500lm" },
      { label: "续航", value: "8h" },
    ],
    packaging: { base: "AI件", outer: "AI盒", inner: "AI袋", perOuter: 12, perInner: 10, level: "base" },
    tags: ["AI 标签", "共用"],
    confidence: 0.9,
    locationSuggestion: null,
    warnings: [],
    ...overrides,
  };
}

describe("条码目录与 AI 草稿静默合并", () => {
  it("逐字段按语义合并：AI 名称/分类/颜色 + 目录尺寸/品牌/厂家/规格/包装/描述 + 标签并集", () => {
    const merged = mergeBarcodeDraft({
      product: product(),
      ai: aiDraft(),
      barcode: " 6901028089296 ",
    });

    expect(merged.name).toBe("AI 头灯");
    expect(merged.category).toBe("AI 分类");
    expect(merged.color).toBe("#222222");
    expect(merged.sizeCm).toEqual([10, 20, 30]);
    expect(merged.brand).toBe("目录品牌");
    expect(merged.manufacturer).toBe("目录厂家");
    // 同 label 目录优先，AI 只补缺。
    expect(merged.specs).toEqual([
      { label: "亮度", value: "300lm" },
      { label: "防水", value: "IPX4" },
      { label: "续航", value: "8h" },
    ]);
    expect(merged.packaging?.base).toBe("件");
    expect(merged.tags).toEqual(["目录标签", "共用", "AI 标签"]);
    expect(merged.description).toBe("目录描述");
    expect(merged.barcode).toBe("6901028089296");
  });

  it("AI 整体置信度低于 0.6 时名称/分类/颜色回退目录，尺寸仍按目录有效值", () => {
    const merged = mergeBarcodeDraft({
      product: product(),
      ai: aiDraft({ confidence: 0.59 }),
      barcode: "6901028089296",
    });

    expect(merged.name).toBe("目录头灯");
    expect(merged.category).toBe("目录分类");
    expect(merged.color).toBe("#111111");
    expect(merged.sizeCm).toEqual([10, 20, 30]);
    // 低置信仍可补充规格与标签：规则只要求名称/分类/颜色回退。
    expect(merged.specs).toContainEqual({ label: "续航", value: "8h" });
    expect(merged.tags).toContain("AI 标签");
  });

  it("AI 名称为空或超过 80 字时不采用，目录名称超过 80 字截断", () => {
    expect(
      mergeBarcodeDraft({ product: product(), ai: aiDraft({ name: null }), barcode: "1" }).name,
    ).toBe("目录头灯");
    expect(
      mergeBarcodeDraft({
        product: product(),
        ai: aiDraft({ name: "AI".repeat(41) }),
        barcode: "1",
      }).name,
    ).toBe("目录头灯");
    expect(
      mergeBarcodeDraft({
        product: product({ name: "目".repeat(90) }),
        ai: null,
        barcode: "1",
      }).name,
    ).toHaveLength(80);
  });

  it("目录尺寸无效（超过 300cm 或非三边）时使用 AI 尺寸；都没有则为 null", () => {
    expect(
      mergeBarcodeDraft({
        product: product({ sizeCm: [10, 20, 301] }),
        ai: aiDraft({ sizeCm: [4, 5, 6] }),
        barcode: "1",
      }).sizeCm,
    ).toEqual([4, 5, 6]);
    expect(
      mergeBarcodeDraft({
        product: product({ sizeCm: null }),
        ai: aiDraft({ sizeCm: [4, 5, 6] }),
        barcode: "1",
      }).sizeCm,
    ).toEqual([4, 5, 6]);
    expect(
      mergeBarcodeDraft({ product: product({ sizeCm: null }), ai: null, barcode: "1" }).sizeCm,
    ).toBeNull();
  });

  it("空目录与空 AI 不伪造字段：只有扫描条码有值", () => {
    const merged = mergeBarcodeDraft({ product: null, ai: null, barcode: "6901028089296" });

    expect(merged.name).toBe("");
    expect(merged.category).toBe("");
    expect(merged.color).toBe("");
    expect(merged.sizeCm).toBeNull();
    expect(merged.brand).toBe("");
    expect(merged.manufacturer).toBe("");
    expect(merged.specs).toEqual([]);
    expect(merged.packaging).toBeNull();
    expect(merged.tags).toEqual([]);
    expect(merged.description).toBe("");
    expect(merged.barcode).toBe("6901028089296");
  });

  it("只采用目录 description（≤2000 字），不采用 AI 字段；目录 note 不存在于契约", () => {
    expect(
      mergeBarcodeDraft({
        product: product({ description: "  " }),
        ai: aiDraft(),
        barcode: "1",
      }).description,
    ).toBe("");
    expect(
      mergeBarcodeDraft({
        product: product({ description: "长".repeat(2001) }),
        ai: aiDraft(),
        barcode: "1",
      }).description,
    ).toBe("");
  });

  it("标签并集去重且保持目录在前", () => {
    const merged = mergeBarcodeDraft({
      product: product({ tags: ["共用", "目录"] }),
      ai: aiDraft({ tags: ["共用", "AI", "目录", "AI"] }),
      barcode: "1",
    });
    expect(merged.tags).toEqual(["共用", "目录", "AI"]);
  });
});

describe("合并结果写入草稿", () => {
  it("用户已编辑字段完全跳过，未编辑字段继续填充", () => {
    const base = createAddItemDraft({
      name: "我的名字",
      category: "我的分类",
      color: "#abcdef",
      barcode: "6900000000000",
      note: "我的备注",
      info: { brand: "我的品牌", manufacturer: "我的厂家", modelName: "", priceYuan: "" },
    });
    const next = applyBarcodeDraft(
      base,
      { product: product(), ai: aiDraft(), barcode: "6901028089296" },
      {
        skipFields: new Set([
          "name",
          "category",
          "color",
          "brand",
          "manufacturer",
          "description",
          "barcode",
        ]),
      },
    );

    expect(next.name).toBe("我的名字");
    expect(next.category).toBe("我的分类");
    expect(next.color).toBe("#abcdef");
    expect(next.note).toBe("我的备注");
    expect(next.info.brand).toBe("我的品牌");
    expect(next.info.manufacturer).toBe("我的厂家");
    expect(next.barcode).toBe("6900000000000");
    // 未编辑字段（尺寸/规格/标签/包装）继续使用合并结果。
    expect(next.sizeCm).toEqual([10, 20, 30]);
    expect(next.specs.length).toBeGreaterThan(0);
    expect(next.tags).toEqual(["目录标签", "共用", "AI 标签"]);
    expect(next.packaging?.base).toBe("件");
  });

  it("目录字段为空时不清空用户已经填写的内容", () => {
    const base = createAddItemDraft({
      name: "我的名字",
      note: "已有备注",
      sizeCm: [1, 2, 3],
    });
    const next = applyBarcodeDraft(base, { product: null, ai: null, barcode: "6901028089296" });
    expect(next.name).toBe("我的名字");
    expect(next.note).toBe("已有备注");
    expect(next.sizeCm).toEqual([1, 2, 3]);
    expect(next.barcode).toBe("6901028089296");
  });
});

describe("视觉识别提示", () => {
  it("名称/品牌/厂家拼成一句并限制 200 字", () => {
    expect(barcodeRecognizeHint(product())).toBe("目录头灯 / 目录品牌 / 目录厂家");
    const long = barcodeRecognizeHint(
      product({ name: "名".repeat(100), brand: "品".repeat(100), manufacturer: "厂".repeat(100) }),
    );
    expect(long).toHaveLength(200);
  });

  it("三个字段都为空时不发送提示", () => {
    expect(
      barcodeRecognizeHint(product({ name: "", brand: null, manufacturer: null })),
    ).toBeNull();
  });
});


describe("用户编辑字段记录", () => {
  it("名称、分类/标签实体与信息区块的具体字段都视为已编辑", () => {
    const current = createAddItemDraft({
      info: { brand: "旧品牌", manufacturer: "旧厂家", modelName: "", priceYuan: "" },
    });
    const next = editedFieldsAfterPatch(
      new Set(),
      {
        name: "新名字",
        categoryId: "category-1",
        tagIds: ["tag-1"],
        info: { ...current.info, brand: "新品牌" },
      },
      current,
    );

    expect([...next].sort()).toEqual(["brand", "category", "name", "tags"]);
  });

  it("照片、数量与位置变更不进入静默合并保护集合", () => {
    const current = createAddItemDraft();
    const next = editedFieldsAfterPatch(
      new Set(),
      {
        photoFileIds: ["file-1"],
        catalogPhotoFileId: "file-product",
        quantity: 2,
        location: { kind: "cell", cellKey: "s0:r0:c0" },
      },
      current,
    );
    expect(next.size).toBe(0);
  });

  it("保留之前已经记录的字段", () => {
    const next = editedFieldsAfterPatch(
      new Set(["name"]),
      { note: "备注" },
      createAddItemDraft(),
    );
    expect(next.has("name")).toBe(true);
    expect(next.has("description")).toBe(true);
  });
});
