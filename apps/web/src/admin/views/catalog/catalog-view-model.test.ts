// @vitest-environment node
import { describe, expect, it } from "vitest";
import { CatalogProduct, type CatalogProduct as Product } from "@guiwei/shared";

import { AppError } from "../../../data/http/app-error";
import {
  CATALOG_TABS,
  THIRD_PARTY_DELETE_CONFIRMATION,
  barcodeText,
  canDeleteThirdPartyProduct,
  catalogCategoryOptions,
  catalogCountLabel,
  catalogRowTestIdPrefix,
  catalogStatusText,
  catalogSuggestionText,
  catalogTabLabel,
  catalogTabTestId,
  describeThirdPartyDeleteFailure,
  filterCatalogRows,
  isCatalogEditable,
  isThirdPartyCacheProduct,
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
    expect(catalogTabTestId("family")).toBe("admin-catalog-tab-family");
    expect(catalogTabTestId("third_party_cache")).toBe("admin-catalog-tab-third-party");
    expect(catalogRowTestIdPrefix("third_party_cache")).toBe(
      "admin-catalog-third-party-row",
    );
    expect(catalogRowTestIdPrefix("family")).toBe("admin-row");
  });
});

describe("商品可编辑性与展示", () => {
  it("只有家庭作用域且可用状态可编辑", () => {
    expect(isCatalogEditable(product())).toBe(true);
    expect(isCatalogEditable(product({ scope: "system" }))).toBe(false);
    expect(isCatalogEditable(product({ scope: "third_party_cache" }))).toBe(false);
    expect(isCatalogEditable(product({ status: "deprecated" }))).toBe(false);
    expect(isCatalogEditable(null)).toBe(false);
  });

  it("只有第三方缓存条目提供删除动作", () => {
    const cached = product({ scope: "third_party_cache", version: 3 });
    expect(isThirdPartyCacheProduct(cached)).toBe(true);
    expect(canDeleteThirdPartyProduct(cached)).toBe(true);
    expect(canDeleteThirdPartyProduct(product())).toBe(false);
    expect(canDeleteThirdPartyProduct(product({ scope: "system" }))).toBe(false);
    expect(canDeleteThirdPartyProduct(null)).toBe(false);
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

describe("第三方缓存删除文案", () => {
  it("确认说明覆盖硬删除、重新查询与不受影响的数据", () => {
    expect(THIRD_PARTY_DELETE_CONFIRMATION).toContain("硬删除");
    expect(THIRD_PARTY_DELETE_CONFIRMATION).toContain("ShowAPI");
    expect(THIRD_PARTY_DELETE_CONFIRMATION).toContain("已创建物品");
    expect(THIRD_PARTY_DELETE_CONFIRMATION).toContain("家庭商品");
  });

  it("冲突与版本缺失要求重新加载，404 关闭详情", () => {
    const conflict = describeThirdPartyDeleteFailure(
      new AppError({ code: "CONFLICT", status: 409, title: "版本冲突" }),
    );
    expect(conflict.text).toContain("已被其他成员修改");
    expect(conflict.reload).toBe(true);
    expect(conflict.clearSelection).toBe(false);

    const missing = describeThirdPartyDeleteFailure(
      new AppError({ code: "PRECONDITION_REQUIRED", status: 428, title: "缺少版本" }),
    );
    expect(missing.text).toContain("缺少版本信息");
    expect(missing.reload).toBe(true);

    const gone = describeThirdPartyDeleteFailure(
      new AppError({ code: "NOT_FOUND", status: 404, title: "不存在" }),
    );
    expect(gone.text).toContain("已经不存在");
    expect(gone.reload).toBe(true);
    expect(gone.clearSelection).toBe(true);
  });

  it("其它错误回落到管理台通用可读文案", () => {
    const failed = describeThirdPartyDeleteFailure(
      new AppError({ code: "INTERNAL", status: 500, title: "服务内部错误" }),
    );
    expect(failed.text).toContain("服务暂时不可用");
    expect(failed.reload).toBe(false);
    expect(failed.clearSelection).toBe(false);
  });
});
