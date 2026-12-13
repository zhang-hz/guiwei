import { describe, expect, it } from "vitest";
import { CatalogProduct } from "@guiwei/shared";

import { AppError } from "../../data/http/app-error";
import {
  catalogEntryLabel,
  catalogEntryMode,
  catalogScopeLabel,
  describeFamilyCatalogError,
  familyCatalogDraft,
  familyCatalogPatch,
  familyCatalogRequest,
} from "./catalog-form";

/** 系统目录条目：含包装与建议值，验证「加入」时的预填与来源字段保留。 */
const SYSTEM_PRODUCT = CatalogProduct.parse({
  id: "product-system-lamp",
  scope: "system",
  name: "山力士露营头灯",
  brand: "山力士",
  category: "户外 / 照明",
  specs: [
    { label: "亮度", value: "400lm" },
    { label: "防水", value: "IPX4" },
  ],
  packaging: { outer: "盒", inner: "包", base: "件", perOuter: 6, perInner: 2, level: "base" },
  color: "#C9805C",
  sizeCm: [6, 5, 3],
  suggestedStock: 2,
  suggestedPlace: "次卧衣柜 · 第 1 层",
  tags: ["户外", "露营"],
  barcodes: ["6901028089296"],
  status: "active",
  mergedIntoId: null,
  version: 1,
});

/** 家庭条目：条码不同，用于「编辑」路径。 */
const FAMILY_PRODUCT = CatalogProduct.parse({
  ...SYSTEM_PRODUCT,
  id: "product-family-tape",
  scope: "family",
  name: "家庭装透明胶带",
  barcodes: ["6904423901187"],
  version: 3,
});

describe("扫码目录入口判定", () => {
  it("家庭条目走编辑，系统/第三方目录与未收录走加入", () => {
    expect(catalogEntryMode(FAMILY_PRODUCT)).toBe("edit");
    expect(catalogEntryMode(SYSTEM_PRODUCT)).toBe("add");
    expect(catalogEntryMode(null)).toBe("add");
    expect(catalogEntryLabel("edit")).toBe("编辑商品");
    expect(catalogEntryLabel("add")).toBe("加入我的商品目录");
  });

  it("作用域文案来自 DTO，不猜测来源", () => {
    expect(catalogScopeLabel(FAMILY_PRODUCT)).toBe("家庭目录");
    expect(catalogScopeLabel(SYSTEM_PRODUCT)).toBe("系统目录");
    expect(catalogScopeLabel(CatalogProduct.parse({ ...SYSTEM_PRODUCT, scope: "third_party_cache" }))).toBe(
      "第三方目录",
    );
    expect(catalogScopeLabel(null)).toBe("家庭目录");
  });
});

describe("家庭商品草稿", () => {
  it("从命中商品预填全部可编辑字段", () => {
    const draft = familyCatalogDraft(SYSTEM_PRODUCT, "6901028089296");
    expect(draft.name).toBe("山力士露营头灯");
    expect(draft.brand).toBe("山力士");
    expect(draft.category).toBe("户外 / 照明");
    expect(draft.barcode).toBe("6901028089296");
    expect(draft.specs).toHaveLength(2);
    expect(draft.packagingEnabled).toBe(true);
    expect(draft.packagingOuter).toBe("盒");
    expect(draft.packagingPerOuter).toBe("6");
    expect(draft.suggestedStock).toBe("2");
    expect(draft.suggestedPlace).toBe("次卧衣柜 · 第 1 层");
  });

  it("未收录时用扫描条码构造空草稿", () => {
    const draft = familyCatalogDraft(null, "6901028089297");
    expect(draft.name).toBe("");
    expect(draft.barcode).toBe("6901028089297");
    expect(draft.packagingEnabled).toBe(false);
    expect(draft.specs).toEqual([]);
  });
});

describe("家庭商品写请求", () => {
  it("加入时保留来源的颜色/形状/尺寸/标签，并提交扫描条码", () => {
    const draft = familyCatalogDraft(SYSTEM_PRODUCT, "6901028089296");
    const validated = familyCatalogRequest(draft, SYSTEM_PRODUCT);
    expect(validated.ok).toBe(true);
    if (!validated.ok) return;
    expect(validated.request).toMatchObject({
      name: "山力士露营头灯",
      brand: "山力士",
      category: "户外 / 照明",
      barcode: "6901028089296",
      color: "#C9805C",
      sizeCm: [6, 5, 3],
      tags: ["户外", "露营"],
      suggestedStock: 2,
      suggestedPlace: "次卧衣柜 · 第 1 层",
    });
    expect(validated.request.packaging).toMatchObject({ outer: "盒", perOuter: 6 });
  });

  it("空名称与非法条码内联报错，不发起写入", () => {
    const draft = { ...familyCatalogDraft(null, "123"), name: "  " };
    const validated = familyCatalogRequest(draft);
    expect(validated.ok).toBe(false);
    if (validated.ok) return;
    expect(validated.errors).toContain("请填写商品名称");
    expect(validated.errors).toContain("条码需为 8–14 位数字");
  });

  it("规格半填、包装缺项与负库存都会阻止提交", () => {
    const base = familyCatalogDraft(SYSTEM_PRODUCT, "6901028089296");
    const spec = familyCatalogRequest({
      ...base,
      specs: [{ label: "亮度", value: " " }],
    });
    expect(spec.ok).toBe(false);

    const packaging = familyCatalogRequest({
      ...base,
      packagingEnabled: true,
      packagingOuter: "",
    });
    expect(packaging.ok).toBe(false);

    const stock = familyCatalogRequest({ ...base, suggestedStock: "-1" });
    expect(stock.ok).toBe(false);

    const decimal = familyCatalogRequest({ ...base, suggestedStock: "1.5" });
    expect(decimal.ok).toBe(false);
  });

  it("编辑只提交表单字段，不回写条码与来源扩展字段", () => {
    const draft = familyCatalogDraft(FAMILY_PRODUCT, "6904423901187");
    draft.name = "透明胶带（家庭装）";
    const patch = familyCatalogPatch(draft);
    expect(patch).not.toBeNull();
    expect(patch).toMatchObject({
      name: "透明胶带（家庭装）",
      brand: "山力士",
      specs: draft.specs,
    });
    expect(patch).not.toHaveProperty("barcode");
    expect(patch).not.toHaveProperty("color");
    expect(patch).not.toHaveProperty("tags");
  });
});

describe("目录写入失败文案", () => {
  it("条码冲突展示服务端可读原因（当前契约没有 PRODUCT_BARCODE_EXISTS）", () => {
    const error = new AppError({
      code: "CONFLICT",
      status: 409,
      title: "条码 6901028089296 已被本家庭其他商品占用",
    });
    expect(describeFamilyCatalogError(error)).toContain("已被本家庭其他商品占用");
  });

  it("版本冲突提示重新打开，权限/网络/校验各有可读文案", () => {
    expect(
      describeFamilyCatalogError(
        new AppError({ code: "CONFLICT", status: 409, title: "版本冲突", currentVersion: 3 }),
      ),
    ).toContain("家人刚更新过");
    expect(
      describeFamilyCatalogError(new AppError({ code: "FORBIDDEN", status: 403, title: "没有权限" })),
    ).toContain("编辑成员权限");
    expect(
      describeFamilyCatalogError(new AppError({ code: "INTERNAL", status: 0, title: "网络连接失败" })),
    ).toContain("网络连接失败");
    expect(
      describeFamilyCatalogError(
        new AppError({
          code: "VALIDATION_FAILED",
          status: 422,
          title: "参数不正确",
          fieldErrors: [{ path: "name", message: "商品名称最多 80 个字符" }],
        }),
      ),
    ).toBe("商品名称最多 80 个字符");
    expect(describeFamilyCatalogError(new Error("boom"))).toContain("没有保存");
  });
});
