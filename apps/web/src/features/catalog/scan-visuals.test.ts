/**
 * 条码图形编码测试：EAN-13 / EAN-8 / UPC-A / UPC-E 的模块长度、护线符与数字分组。
 *
 * 约束：只验证编码结构，不依赖 DOM 或查询；UPC-A / UPC-E 使用用户可见的 12 / 8 位
 * 展示值，查询值与路由值仍由共享 `validateBarcode` 规范化。
 */
import { describe, expect, it } from "vitest";

import { BARCODE_FORMAT_LABELS, barcodeGroups, barcodeModules, ean13Modules } from "./scan-visuals";

describe("条码编码", () => {
  it("EAN-13 生成 95 位模块串并以护线符收口", () => {
    const modules = ean13Modules("4006381333931");
    expect(modules).not.toBeNull();
    expect(modules).toHaveLength(95);
    expect(modules?.startsWith("101")).toBe(true);
    expect(modules?.endsWith("101")).toBe(true);
    expect(barcodeGroups("4006381333931", "ean13")).toEqual(["4", "006381", "333931"]);
  });

  it("EAN-8 生成 67 位模块串", () => {
    const modules = barcodeModules("96385074", "ean8");
    expect(modules).toHaveLength(67);
    expect(modules?.startsWith("101")).toBe(true);
    expect(modules?.endsWith("101")).toBe(true);
    expect(barcodeGroups("96385074", "ean8")).toEqual(["9638", "5074"]);
  });

  it("UPC-A 以补 0 的 EAN-13 模块串绘制，数字按 1-5-5-1 分组", () => {
    const modules = barcodeModules("036000291452", "upca");
    expect(modules).toBe(ean13Modules("0036000291452"));
    expect(barcodeGroups("036000291452", "upca")).toEqual(["0", "36000", "29145", "2"]);
  });

  it("UPC-E 生成 51 位模块串，数字按 1-6-1 分组", () => {
    const modules = barcodeModules("00000019", "upce");
    expect(modules).toHaveLength(51);
    expect(modules?.startsWith("101")).toBe(true);
    expect(modules?.endsWith("010101")).toBe(true);
    expect(barcodeGroups("00000019", "upce")).toEqual(["0", "000001", "9"]);
  });

  it("制式与位数不匹配时返回 null，不伪造图形", () => {
    expect(barcodeModules("6901028089296", "ean8")).toBeNull();
    expect(barcodeModules("6901028089296", "upce")).toBeNull();
    expect(barcodeModules("6901028089296", "upca")).toBeNull();
    expect(barcodeModules("", "ean13")).toBeNull();
  });

  it("制式文案不暴露内部枚举名", () => {
    expect(BARCODE_FORMAT_LABELS).toEqual({
      ean13: "EAN-13",
      ean8: "EAN-8",
      upca: "UPC-A",
      upce: "UPC-E",
    });
  });
});
