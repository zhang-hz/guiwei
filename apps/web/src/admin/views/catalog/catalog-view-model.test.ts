// @vitest-environment node
import { describe, expect, it } from "vitest";
import { CatalogProduct, type CatalogProduct as Product } from "@guiwei/shared";

import {
  CATALOG_TABS,
  barcodeText,
  catalogCategoryOptions,
  catalogCountLabel,
  catalogStatusText,
  catalogSuggestionText,
  catalogTabLabel,
  filterCatalogRows,
  isCatalogEditable,
  parseCatalogTab,
  parseCatalogViewState,
  specsSummary,
  writeCatalogViewState,
} from "./catalog-view-model";

/** 商品夹具。 */
function product(overrides: Record<string, unknown> = {}): Product {
  return CatalogProduct.parse({
    id: "prod-1",
    scope: "family",
    name: "抽纸",
    brand: "清风",
    category: "纸品",
    specs: [
      { label: "层数", value: "3 层" },
      { label: "抽数", value: "100 抽" },
      { label: "尺寸", value: "M" },
    ],
    packaging: {
      outer: "箱",
      inner: "包",
      base: "抽",
      perOuter: 12,
      perInner: 10,
      level: "base",
    },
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

describe("商品目录 URL 状态", () => {
  it("默认落在家庭目录", () => {
    expect(parseCatalogViewState(new URLSearchParams())).toEqual({
      tab: "family",
      q: "",
      category: "",
      detailId: null,
    });
    expect(parseCatalogTab("system")).toBe("system");
    expect(parseCatalogTab("bogus")).toBe("family");
  });

  it("写回 URL 时删除默认值并清理旧 scope 参数", () => {
    const next = writeCatalogViewState(new URLSearchParams("scope=system&x=1"), {
      tab: "system",
      q: "抽纸",
      category: "纸品",
      detailId: "prod-1",
    });
    expect(next.get("tab")).toBe("system");
    expect(next.get("scope")).toBeNull();
    expect(next.get("x")).toBe("1");
    expect(next.get("detail")).toBe("prod-1");

    const cleared = writeCatalogViewState(next, {
      tab: "family",
      q: "",
      category: "",
      detailId: null,
    });
    expect(cleared.get("tab")).toBeNull();
    expect(cleared.get("q")).toBeNull();
    expect(cleared.get("category")).toBeNull();
    expect(cleared.get("detail")).toBeNull();
  });

  it("页签文案与顺序稳定", () => {
    expect(CATALOG_TABS.map((tab) => tab.value)).toEqual([
      "family",
      "system",
      "third_party_cache",
    ]);
    expect(catalogTabLabel("system")).toBe("系统目录");
  });
});

describe("商品可编辑性与展示", () => {
  it("只有家庭作用域且可用状态可编辑", () => {
    expect(isCatalogEditable(product())).toBe(true);
    expect(isCatalogEditable(product({ scope: "system" }))).toBe(false);
    expect(isCatalogEditable(product({ status: "deprecated" }))).toBe(false);
    expect(isCatalogEditable(null)).toBe(false);
  });

  it("状态/规格/条码/建议值文案", () => {
    expect(catalogStatusText(product())).toBe("可用");
    expect(catalogStatusText(product({ status: "deprecated" }))).toBe("已停用");
    expect(specsSummary(product())).toBe("层数 3 层 · 抽数 100 抽");
    expect(specsSummary(product({ specs: [] }))).toBe("—");
    expect(barcodeText(product())).toBe("6901234567890");
    expect(barcodeText(product({ barcodes: [] }))).toBe("无条码");
    expect(catalogSuggestionText(product())).toContain("建议库存 12");
    expect(catalogSuggestionText(product())).toContain("建议位置 次卧衣柜");
    expect(catalogSuggestionText(product({ suggestedStock: null, suggestedPlace: null }))).toBe(
      "—",
    );
  });
});

describe("分类筛选（仅已加载条目）", () => {
  const rows = [
    product(),
    product({ id: "prod-2", category: "清洁", name: "洗洁精" }),
    product({ id: "prod-3", category: null, name: "杂物" }),
  ];

  it("从已加载条目收集分类并排序", () => {
    expect(catalogCategoryOptions(rows).map((option) => option.value)).toEqual(["清洁", "纸品"]);
  });

  it("按分类过滤，空分类表示全部", () => {
    expect(filterCatalogRows(rows, "").map((row) => row.id)).toEqual([
      "prod-1",
      "prod-2",
      "prod-3",
    ]);
    expect(filterCatalogRows(rows, "纸品").map((row) => row.id)).toEqual(["prod-1"]);
    expect(filterCatalogRows(rows, "不存在")).toHaveLength(0);
  });

  it("计数文案明示分类只作用于已加载条目", () => {
    expect(catalogCountLabel(3, 3, false)).toBe("共 3 条");
    expect(catalogCountLabel(2, 5, true)).toContain("仅作用于已加载条目");
  });
});
