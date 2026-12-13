/**
 * 扫码页的条码图形（EAN-13 / EAN-8 / UPC-A / UPC-E）。
 *
 * 职责：把本地解码或手输得到的数字串编码成条码模块串，并渲染为可访问的 SVG；
 * 同时提供人工核对用的数字分组与制式文案。
 *
 * 边界：只读条码数字，不参与校验（校验位由共享 `validateBarcode` 在查询前完成），
 * 不发起查询、不决定商品字段。UPC-A / UPC-E 的图形使用原始 12 / 8 位展示值，
 * 调用方负责传入 `validateBarcode` 给出的原始制式与展示数字；查询值仍用规范化 13 位。
 *
 * 依赖方向：feature → 共享纯函数与 React；不导入页面、数据层或组件视觉。
 *
 * 关键不变量：EAN-13 编码与扫码解码测试共用同一函数；图形不裁切、不叠加装饰；
 * 静区由对话框容器的白底留白承担。
 */
import { useMemo } from "react";
import type { BarcodeFormat } from "@guiwei/shared/pure";

const EAN13_L = [
  "0001101", "0011001", "0010011", "0111101", "0100011",
  "0110001", "0101111", "0111011", "0110111", "0001011",
];
const EAN13_G = [
  "0100111", "0110011", "0011011", "0100001", "0011101",
  "0111001", "0000101", "0010001", "0001001", "0010111",
];
const EAN13_R = [
  "1110010", "1100110", "1101100", "1000010", "1011100",
  "1001110", "1010000", "1000100", "1001000", "1110100",
];
/** 首位数字决定左侧 6 位的 L/G 编码顺序。 */
const EAN13_PARITY = [
  "LLLLLL", "LLGLGG", "LLGGLG", "LLGGGL", "LGLLGG",
  "LGGLLG", "LGGGLL", "LGLGLG", "LGLGGL", "LGGLGL",
];
/**
 * UPC-E 的 6 位数据奇偶模式，索引为校验位。
 *
 * 数制位 0 时使用该表；数制位 1 时 O/E 互换（`O` 走 L 表、`E` 走 G 表）。
 */
const UPC_E_PARITY_NS0 = [
  "EEEOOO", "EEOEOO", "EEOOEO", "EEOOOE", "EOEEOO",
  "EOOEEO", "EOOOEE", "EOEOEO", "EOEOOE", "EOOEOE",
];

/** 条码制式 → 用户可读名称；不展示内部枚举名。 */
export const BARCODE_FORMAT_LABELS: Record<BarcodeFormat, string> = {
  ean13: "EAN-13",
  ean8: "EAN-8",
  upca: "UPC-A",
  upce: "UPC-E",
};

/**
 * 生成 EAN-13 模块串。
 *
 * @param barcode 13 位数字。
 * @returns 95 位模块串（含左右护线符）；输入非法时返回 `null`。
 */
export function ean13Modules(barcode: string): string | null {
  if (!/^\d{13}$/u.test(barcode)) return null;
  const digits = barcode.split("").map(Number);
  const parity = EAN13_PARITY[digits[0] ?? 0];
  if (!parity) return null;
  let modules = "101";
  for (let index = 0; index < 6; index += 1) {
    const table = parity[index] === "L" ? EAN13_L : EAN13_G;
    modules += table[digits[index + 1] ?? 0] ?? "";
  }
  modules += "01010";
  for (let index = 0; index < 6; index += 1) {
    modules += EAN13_R[digits[index + 7] ?? 0] ?? "";
  }
  return `${modules}101`;
}

/**
 * 生成 EAN-8 模块串。
 *
 * @param barcode 8 位数字。
 * @returns 67 位模块串；输入非法时返回 `null`。
 */
function ean8Modules(barcode: string): string | null {
  if (!/^\d{8}$/u.test(barcode)) return null;
  const digits = barcode.split("").map(Number);
  let modules = "101";
  for (let index = 0; index < 4; index += 1) {
    modules += EAN13_L[digits[index] ?? 0] ?? "";
  }
  modules += "01010";
  for (let index = 0; index < 4; index += 1) {
    modules += EAN13_R[digits[index + 4] ?? 0] ?? "";
  }
  return `${modules}101`;
}

/**
 * 生成 UPC-E 模块串。
 *
 * @param barcode 8 位数字：数制位 + 6 位压缩数据 + 校验位。
 * @returns 51 位模块串；输入非法时返回 `null`。
 */
function upceModules(barcode: string): string | null {
  if (!/^\d{8}$/u.test(barcode)) return null;
  const numberSystem = barcode.charAt(0);
  const check = barcode.charAt(7);
  if (numberSystem !== "0" && numberSystem !== "1") return null;
  const base = UPC_E_PARITY_NS0[Number(check)];
  if (!base) return null;
  const parity =
    numberSystem === "0" ? base : base.replace(/[EO]/gu, (flag) => (flag === "E" ? "O" : "E"));
  const data = barcode.slice(1, 7).split("").map(Number);
  let modules = "101";
  for (let index = 0; index < 6; index += 1) {
    modules += (parity[index] === "O" ? EAN13_L : EAN13_G)[data[index] ?? 0] ?? "";
  }
  return `${modules}010101`;
}

/**
 * 生成任意支持制式的模块串。
 *
 * @param barcode 展示数字（UPC-A 12 位、UPC-E 8 位、EAN 族为规范化位数）。
 * @param format 本地解码/校验得到的制式。
 * @returns 模块串；制式与数字位数不匹配时返回 `null`。
 */
export function barcodeModules(
  barcode: string,
  format: BarcodeFormat,
): string | null {
  switch (format) {
    case "ean13":
      return ean13Modules(barcode);
    case "ean8":
      return ean8Modules(barcode);
    case "upca": {
      if (/^\d{12}$/u.test(barcode)) return ean13Modules(`0${barcode}`);
      if (/^0\d{12}$/u.test(barcode)) return ean13Modules(barcode);
      return null;
    }
    case "upce":
      return upceModules(barcode);
    default:
      return null;
  }
}

/**
 * 人眼可读的条码数字分组；分组只影响展示，不改变数字本身。
 *
 * @param barcode 展示数字。
 * @param format 制式；缺省按 EAN-13 分组。
 * @returns 按制式切分的数字组。
 */
export function barcodeGroups(barcode: string, format: BarcodeFormat = "ean13"): string[] {
  switch (format) {
    case "ean8":
      return [barcode.slice(0, 4), barcode.slice(4, 8)];
    case "upca":
      return [
        barcode.slice(0, 1),
        barcode.slice(1, 6),
        barcode.slice(6, 11),
        barcode.slice(11, 12),
      ];
    case "upce":
      return [barcode.slice(0, 1), barcode.slice(1, 7), barcode.slice(7, 8)];
    case "ean13":
    default:
      return [barcode.slice(0, 1), barcode.slice(1, 7), barcode.slice(7, 13)];
  }
}

/** 条码 SVG 的展示属性。 */
export interface BarcodeGraphicProps {
  /** 展示数字；UPC-A / UPC-E 使用原始 12 / 8 位。 */
  barcode: string;
  /** 制式；缺省 EAN-13。 */
  format?: BarcodeFormat;
  /** 图形高度（px）；省略时按容器宽度与条码比例自适应。 */
  height?: number;
  /** 调用方传组件 Module 类；本组件不内置尺寸与颜色。 */
  className?: string;
}

/**
 * 条码 SVG；可访问名称包含制式与完整数字。
 *
 * @param props 见 {@link BarcodeGraphicProps}。
 * @returns SVG；输入与制式不匹配时返回 `null`。
 */
export function BarcodeGraphic({
  barcode,
  format = "ean13",
  height,
  className = "",
}: BarcodeGraphicProps) {
  const modules = useMemo(() => barcodeModules(barcode, format), [barcode, format]);
  if (!modules) return null;
  const bars: { x: number; width: number }[] = [];
  let cursor = 0;
  while (cursor < modules.length) {
    if (modules[cursor] === "1") {
      let width = 1;
      while (modules[cursor + width] === "1") width += 1;
      bars.push({ x: cursor, width });
      cursor += width;
    } else {
      cursor += 1;
    }
  }
  const label = BARCODE_FORMAT_LABELS[format];
  return (
    <svg
      className={className}
      viewBox={`0 0 ${modules.length} 26`}
      preserveAspectRatio="xMidYMid meet"
      role="img"
      aria-label={`${label} 条码，${barcode}`}
      style={height === undefined ? undefined : { height }}
    >
      {bars.map((bar) => (
        <rect key={bar.x} x={bar.x} y="0" width={bar.width} height="26" />
      ))}
    </svg>
  );
}
