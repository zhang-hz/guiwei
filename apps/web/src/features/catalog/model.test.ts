import { describe, expect, it } from "vitest";
import type { CatalogProduct, ResolveResponse } from "@guiwei/shared";

import { AppError } from "../../data/http/app-error";
import { catalogPrefill, catalogResolveView, describeCatalogError } from "./model";

/** 商品夹具。 */
function product(overrides: Partial<CatalogProduct> = {}): CatalogProduct {
  return {
    id: "product-1",
    scope: "system",
    name: "山力士露营头灯",
    brand: "山力士",
    category: "户外 / 照明",
    specs: [{ label: "亮度", value: "400lm" }],
    packaging: null,
    color: "#C9805C",
    sizeCm: [6, 5, 3],
    suggestedStock: 2,
    suggestedPlace: "次卧衣柜",
    tags: ["户外"],
    barcodes: ["6901028089296"],
    status: "active",
    mergedIntoId: null,
    version: 1,
    ...overrides,
  };
}

/** 解析响应夹具。 */
function response(overrides: Partial<ResolveResponse> = {}): ResolveResponse {
  return {
    barcode: "6901028089296",
    format: "ean13",
    status: "hit",
    product: product(),
    fallback: null,
    message: null,
    ...overrides,
  };
}

describe("商品目录视图模型", () => {
  it("hit/miss/unavailable 归一为结果卡状态", () => {
    expect(catalogResolveView(response()).status).toBe("hit");
    expect(catalogResolveView(response({ status: "miss", product: null })).status).toBe("miss");
    expect(
      catalogResolveView(response({ status: "unavailable", product: null, message: null })).message,
    ).toContain("暂不可用");
  });

  it("命中商品 → 创建预填只映射可编辑字段", () => {
    const prefill = catalogPrefill(product());
    expect(prefill.name).toBe("山力士露营头灯");
    expect(prefill.sizeCm).toEqual([6, 5, 3]);
    expect(prefill.specs).toEqual([{ label: "亮度", value: "400lm" }]);
    expect(catalogPrefill(product({ sizeCm: null })).sizeCm).toBeNull();
    expect(catalogPrefill(product({ sizeCm: [1, 2] as never })).sizeCm).toBeNull();
  });

  it("解析失败文案区分 404/429/5xx", () => {
    expect(
      describeCatalogError(new AppError({ code: "NOT_FOUND", status: 404, title: "不存在", detail: "" })),
    ).toContain("格式");
    expect(
      describeCatalogError(new AppError({ code: "RATE_LIMITED", status: 429, title: "限流", detail: "" })),
    ).toContain("频繁");
    expect(
      describeCatalogError(new AppError({ code: "INTERNAL", status: 500, title: "故障", detail: "" })),
    ).toContain("手动填写");
  });
});
