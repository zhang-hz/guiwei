import { describe, expect, it } from "vitest";

import { makeItemDTO, makePhoto } from "./test-fixtures";
import {
  appendSpec,
  barcodeError,
  formatPrice,
  itemAttributeRows,
  itemCoreInfoRows,
  itemDetailInfoGroups,
  itemInfoFromItem,
  priceCentsFromYuan,
  priceYuanFromCents,
  removeSpec,
  resolveSizeDraft,
  sizeTextFromCm,
  validateItemInfo,
  validateSpecs,
} from "./item-info";

describe("价格元/分转换与校验", () => {
  it("整数元、角分与空值正确转换", () => {
    expect(priceCentsFromYuan("")).toEqual({ ok: true, cents: null });
    expect(priceCentsFromYuan(" 12 ")).toEqual({ ok: true, cents: 1200 });
    expect(priceCentsFromYuan("12.5")).toEqual({ ok: true, cents: 1250 });
    expect(priceCentsFromYuan("12.50")).toEqual({ ok: true, cents: 1250 });
    expect(priceCentsFromYuan("0.01")).toEqual({ ok: true, cents: 1 });
    expect(priceYuanFromCents(1250)).toBe("12.50");
    expect(priceYuanFromCents(1200)).toBe("12");
    expect(priceYuanFromCents(null)).toBe("");
  });

  it("负数、超过两位小数与非数字给出可读错误", () => {
    expect(priceCentsFromYuan("-1").ok).toBe(false);
    expect(priceCentsFromYuan("1.234").ok).toBe(false);
    expect(priceCentsFromYuan("abc").ok).toBe(false);
    const tooLarge = priceCentsFromYuan("100000000");
    expect(tooLarge.ok).toBe(false);
    if (!tooLarge.ok) expect(tooLarge.message).toContain("99,999,999.99");
  });

  it("展示价格按币种格式化，缺失不渲染", () => {
    expect(formatPrice(2990, "CNY")).toBe("¥29.90");
    expect(formatPrice(2990, null)).toBe("¥29.90");
    expect(formatPrice(2990, "USD")).toBe("USD 29.90");
    expect(formatPrice(null, "CNY")).toBeNull();
  });
});

describe("条码格式", () => {
  it("空值合法；8/12/13/14 位纯数字合法", () => {
    expect(barcodeError("")).toBeNull();
    expect(barcodeError("69012345")).toBeNull();
    expect(barcodeError("690123456789")).toBeNull();
    expect(barcodeError("6901234567890")).toBeNull();
    expect(barcodeError("69012345678901")).toBeNull();
  });

  it("非数字或长度不符给出提示", () => {
    expect(barcodeError("6901234A")).toContain("数字");
    expect(barcodeError("12345")).toContain("8、12、13 或 14");
    expect(barcodeError("123456789012345")).toContain("8、12、13 或 14");
  });
});

describe("长度与尺寸校验", () => {
  it("品牌/厂家/型号最多 80 字符", () => {
    const errors = validateItemInfo(
      { brand: "b".repeat(81), manufacturer: "m".repeat(81), modelName: "n".repeat(81), priceYuan: "" },
      "",
    );
    expect(errors.brand).toContain("80");
    expect(errors.manufacturer).toContain("80");
    expect(errors.modelName).toContain("80");
  });

  it("尺寸三边全空不提交；填写一半或非正数报错", () => {
    expect(resolveSizeDraft(null, [7, 22, 7]).size).toEqual([7, 22, 7]);
    expect(resolveSizeDraft(["", "", ""], null)).toEqual({ size: null, error: null });
    expect(resolveSizeDraft(["7", "", "7"], null).error).toContain("完整");
    expect(resolveSizeDraft(["0", "2", "3"], null).error).toContain("正数");
    expect(resolveSizeDraft(["7.5", "22", "7"], null).size).toEqual([7.5, 22, 7]);
    expect(sizeTextFromCm([7, 22, 7])).toEqual(["7", "22", "7"]);
  });
});

describe("规格草稿", () => {
  it("校验半填行与长度，并允许空白行", () => {
    expect(validateSpecs([{ label: "", value: "" }])).toEqual({});
    const errors = validateSpecs([{ label: "容量", value: "" }]);
    expect(errors["specs.0.value"]).toContain("请填写规格值");
    const tooLong = validateSpecs([{ label: "l".repeat(41), value: "v".repeat(201) }]);
    expect(tooLong["specs.0.label"]).toContain("40");
    expect(tooLong["specs.0.value"]).toContain("200");
    expect(validateSpecs([], 20)).toEqual({});
    expect(validateSpecs([{ label: "", value: "" }], 20)).toEqual({});
    expect(validateSpecs([{ label: "a", value: "b" }], 20).specs).toContain("最多 20 条");
  });

  it("增删规格行保持不可变", () => {
    const base = [{ label: "容量", value: "500ml" }];
    const added = appendSpec(base);
    expect(added).toHaveLength(2);
    expect(base).toHaveLength(1);
    expect(removeSpec(added, 0)).toEqual([{ label: "", value: "" }]);
  });
});

describe("编辑回填与详情展示行", () => {
  it("从 ItemDTO 回填品牌/厂家/型号/价格", () => {
    const info = itemInfoFromItem(
      makeItemDTO({ brand: "清风", manufacturer: "清风纸业", modelName: "3 层", purchasePriceCents: 2990 }),
    );
    expect(info).toEqual({
      brand: "清风",
      manufacturer: "清风纸业",
      modelName: "3 层",
      priceYuan: "29.90",
    });
  });

  it("旧数据缺失字段回填空串", () => {
    expect(itemInfoFromItem(makeItemDTO())).toEqual({
      brand: "",
      manufacturer: "",
      modelName: "",
      priceYuan: "",
    });
  });

  it("详情只展示有值字段，缺失字段不产生行", () => {
    const empty = makeItemDTO({
      categoryPath: null,
      brand: null,
      manufacturer: null,
      modelName: null,
      barcode: null,
      color: null,
      material: null,
      dimensionsCm: null,
      specs: [],
      purchasePriceCents: null,
      attributes: {},
      tags: [],
      photos: [makePhoto()],
    });
    expect(itemCoreInfoRows(empty)).toEqual([]);
    expect(itemAttributeRows(empty)).toEqual([]);

    const full = makeItemDTO({
      manufacturer: "清风",
      modelName: "3 层",
      purchasePriceCents: 2990,
      currency: "CNY",
      barcode: "6901234567890",
    });
    const core = itemCoreInfoRows(full);
    expect(core.map((row) => row.label)).toEqual(
      expect.arrayContaining(["分类", "厂家", "型号", "价格", "条码"]),
    );
    expect(core.find((row) => row.key === "price")?.value).toBe("¥29.90");
    expect(itemAttributeRows(full).find((row) => row.key === "color")?.swatch).toBe("#C9805C");
    // 形状不是物品字段：详情行不包含形状。
    expect(itemAttributeRows(full).find((row) => row.key === "shape")).toBeUndefined();
  });

  it("颜色行展示中文名与规范色块，未知色名只显示原文", () => {
    const known = itemAttributeRows(makeItemDTO({ color: "黑色" })).find((row) => row.key === "color");
    expect(known).toMatchObject({ value: "黑色", swatch: "#2B2B2B" });

    const unknown = itemAttributeRows(makeItemDTO({ color: "玫瑰金" })).find((row) => row.key === "color");
    expect(unknown?.value).toBe("玫瑰金");
    expect(unknown).not.toHaveProperty("swatch");

    const detail = itemDetailInfoGroups(makeItemDTO({ color: "#c9805c" })).attributes.find(
      (row) => row.key === "color",
    );
    expect(detail).toMatchObject({ value: "陶土", swatch: "#C9805C" });

    const canonicalBeige = itemAttributeRows(makeItemDTO({ color: "#D9C6A6" })).find(
      (row) => row.key === "color",
    );
    expect(canonicalBeige).toMatchObject({ value: "米色", swatch: "#D9C6A6" });

    const legacyBeige = itemAttributeRows(makeItemDTO({ color: "#D8C7A4" })).find(
      (row) => row.key === "color",
    );
    expect(legacyBeige).toMatchObject({ value: "米色", swatch: "#D8C7A4" });
  });
});
