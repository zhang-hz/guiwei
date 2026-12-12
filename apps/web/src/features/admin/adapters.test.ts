import { describe, expect, it } from "vitest";
import type { CatalogProduct, ContainerDTO, ItemDTO } from "@guiwei/shared";

import {
  catalogDraftFromProduct,
  catalogPatchFromDraft,
  catalogRequestFromDraft,
  compartmentsPayload,
  containerColumns,
  containerLocationLabel,
  containerPlacementLabel,
  emptyCatalogDraft,
  hasItemPatch,
  itemDraftFromDetail,
  itemPatchFromDraft,
} from "./adapters";

describe("收纳盒隔板适配", () => {
  it("读取服务端 compartments.columns 并归一化", () => {
    const dto = {
      compartments: {
        columns: [
          { id: "c1", widthRatio: 0.6, rows: [{ id: "r1", heightRatio: 0.7 }, { id: "r2", heightRatio: 0.3 }] },
          { id: "c2", widthRatio: 0.4, rows: [{ id: "r3", heightRatio: 1 }] },
        ],
      },
    } as Pick<ContainerDTO, "compartments">;
    const columns = containerColumns(dto);
    expect(columns).toHaveLength(2);
    expect(columns[0]?.rows).toHaveLength(2);
    expect(columns[0]?.widthRatio).toBeCloseTo(0.6);
  });

  it("脏数据回退到出厂单格，不把非法形状带进编辑器", () => {
    const empty = containerColumns({ compartments: {} } as Pick<ContainerDTO, "compartments">);
    expect(empty).toHaveLength(1);
    expect(empty[0]?.rows).toHaveLength(2);
    const invalid = containerColumns({
      compartments: { columns: [{ id: "x", widthRatio: "0.5", rows: [] }] },
    } as unknown as Pick<ContainerDTO, "compartments">);
    expect(invalid).toHaveLength(1);
  });

  it("整体替换载荷保留列/行 id 与比例", () => {
    const payload = compartmentsPayload([
      { id: "c1", widthRatio: 1, rows: [{ id: "r1", heightRatio: 1 }] },
    ]);
    const columns = payload["columns"];
    expect(Array.isArray(columns)).toBe(true);
    expect(JSON.stringify(payload)).toContain('"id":"c1"');
  });

  it("位置/叠放文案来自服务端字段", () => {
    expect(
      containerLocationLabel({
        cabinetId: "cab-1",
        cabinetName: "玄关柜",
        cellKey: "cab-1-s0:r0:c0",
        cellLabel: "第 1 层 · 左",
      }),
    ).toContain("第 1 层");
    expect(
      containerPlacementLabel({ placement: { layer: 1, column: 2, units: 2 } }),
    ).toBe("第 2 层 · 第 3 位 · 占 2 单位");
  });

  it("服务端把 cellKey 当 cellLabel 时回退中文格位，绝不展示 raw key", () => {
    const text = containerLocationLabel({
      cabinetId: "cab-1",
      cabinetName: "衣柜",
      cellKey: "cab-0193a1f2-s0:r2:c1",
      cellLabel: "cab-0193a1f2-s0:r2:c1",
    });
    expect(text).toContain("衣柜");
    expect(text).not.toContain(":r");
    expect(text).not.toContain("s0");
    expect(text).toContain("第");
  });
});

const PRODUCT = {
  id: "product-1",
  scope: "family",
  name: "旅行保温杯",
  brand: "膳魔师",
  category: "厨房 / 饮用",
  specs: [{ label: "容量", value: "500ml" }],
  packaging: { outer: "箱", inner: "包", base: "个", perOuter: 6, perInner: 2, level: "base" },
  color: null,
  sizeCm: null,
  suggestedStock: 2,
  suggestedPlace: "厨房吊柜",
  tags: ["厨房"],
  barcodes: ["6904423901187"],
  status: "active",
  mergedIntoId: null,
  version: 3,
} as CatalogProduct;

describe("商品目录草稿", () => {
  it("DTO → 草稿 → 写请求保持可编辑字段", () => {
    const draft = catalogDraftFromProduct(PRODUCT);
    expect(draft.packagingEnabled).toBe(true);
    expect(draft.barcode).toBe("6904423901187");
    const validated = catalogRequestFromDraft(draft);
    expect(validated.ok).toBe(true);
    if (validated.ok) {
      expect(validated.request.name).toBe("旅行保温杯");
      expect(validated.request.packaging?.perOuter).toBe(6);
      expect(validated.request.tags).toEqual([]);
    }
  });

  it("编辑 patch 不包含条码与标签（避免误改）", () => {
    const patch = catalogPatchFromDraft(catalogDraftFromProduct(PRODUCT));
    expect(patch).not.toBeNull();
    expect(patch && "barcode" in patch).toBe(false);
    expect(patch && "tags" in patch).toBe(false);
  });

  it("必填/范围校验可读", () => {
    const invalid = catalogRequestFromDraft({
      ...emptyCatalogDraft(),
      name: "",
      barcode: "abc",
      suggestedStock: "-1",
      packagingEnabled: true,
      packagingOuter: "",
      packagingInner: "",
      packagingBase: "",
      packagingPerOuter: "0",
      packagingPerInner: "0",
    });
    expect(invalid.ok).toBe(false);
    if (!invalid.ok) {
      expect(invalid.errors.join("；")).toContain("商品名称");
      expect(invalid.errors.join("；")).toContain("条码");
      expect(invalid.errors.join("；")).toContain("建议库存");
      expect(invalid.errors.join("；")).toContain("包装");
    }
  });
});

const ITEM = {
  id: "item-1",
  name: "露营头灯",
  description: null,
  brand: "山力士",
  quantity: 2,
  unit: "件",
  status: "stored",
  inventory: null,
  version: 4,
} as unknown as ItemDTO;

describe("物品编辑草稿", () => {
  it("只生成变化的字段，并使用当前版本", () => {
    const draft = itemDraftFromDetail(ITEM);
    expect(draft.name).toBe("露营头灯");
    const unchanged = itemPatchFromDraft(draft, ITEM);
    expect(unchanged.ok).toBe(true);
    if (unchanged.ok) expect(hasItemPatch(unchanged.patch)).toBe(false);
    const changed = itemPatchFromDraft({ ...draft, name: "新头灯", quantity: "3" }, ITEM);
    expect(changed.ok).toBe(true);
    if (changed.ok) {
      expect(changed.patch.name).toBe("新头灯");
      expect(changed.patch.quantity).toBe(3);
    }
  });

  it("库存型物品不提交数量，数量由库存流水维护", () => {
    const inventoryItem = {
      ...ITEM,
      inventory: { remaining: 1, total: 2, unit: "件", lowThreshold: 1, low: false },
    } as unknown as ItemDTO;
    const draft = itemDraftFromDetail(inventoryItem);
    const result = itemPatchFromDraft({ ...draft, quantity: "999" }, inventoryItem);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.patch.quantity).toBeUndefined();
  });
});
