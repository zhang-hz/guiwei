/**
 * 扫码页的条码图形与解析覆盖层。
 *
 * EAN-13 模块编码与取景/结果卡共用同一函数，避免两处演示割裂；图形只读条码数字，
 * 不参与校验（校验位由共享 `validateBarcode` 在查询前完成）。
 *
 * 视觉归属：识别中覆盖层与结果条码块的类来自 components 层
 * `components/surfaces/scan/ScanRecognizing.module.css` / `ScanResult.module.css`；
 * 本文件只保留编码与图形结构（feature → components 的单向依赖）。
 */
import { useMemo } from "react";

import recognizingStyles from "../../components/surfaces/scan/ScanRecognizing.module.css";
import resultStyles from "../../components/surfaces/scan/ScanResult.module.css";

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

/** 生成 EAN-13 模块串；非 13 位数字返回 null。 */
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

/** 人眼可读的条码数字分组。 */
export function barcodeGroups(barcode: string): string[] {
  return [barcode.slice(0, 1), barcode.slice(1, 7), barcode.slice(7, 13)];
}

/** 条码 SVG；无合法条码时返回 null。`className` 由调用方按所在表面传入组件 Module 类。 */
export function BarcodeGraphic({
  barcode,
  height = 28,
  className = "",
}: {
  barcode: string;
  height?: number;
  className?: string;
}) {
  const modules = useMemo(() => ean13Modules(barcode), [barcode]);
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
  return (
    <svg
      className={className}
      viewBox="0 0 95 26"
      preserveAspectRatio="none"
      role="img"
      aria-label={`EAN-13 条码 ${barcode}`}
      style={{ height }}
    >
      {bars.map((bar) => (
        <rect key={bar.x} x={bar.x} y="0" width={bar.width} height="26" />
      ))}
    </svg>
  );
}

/** 解析中覆盖层。 */
export function ResolvingOverlay({ barcode }: { barcode: string }) {
  return (
    <div
      className={recognizingStyles.recognizing}
      role="status"
      aria-live="polite"
      data-testid="scan-resolving"
    >
      <div className={recognizingStyles.card}>
        <div className={recognizingStyles.barcode}>
          <BarcodeGraphic
            barcode={barcode}
            height={34}
            className={recognizingStyles.barcodeGraphic}
          />
          <span className={recognizingStyles.beam} />
        </div>
        <div className={recognizingStyles.title}>正在查询商品目录…</div>
        <div className={recognizingStyles.steps}>
          <span data-state="done">读取条码</span>
          <span data-state="active">查询商品库</span>
          <span>生成预填</span>
        </div>
        <div className={recognizingStyles.bar}>
          <span />
        </div>
      </div>
    </div>
  );
}

/** 条码块（结果卡/未收录卡共用）；label 由解析响应的制式决定。 */
export function BarcodeBlock({
  barcode,
  label = "EAN-13",
}: {
  barcode: string;
  label?: string;
}) {
  return (
    <div className={resultStyles.barcode}>
      <div className={resultStyles.barcodeGraphicWrap}>
        <BarcodeGraphic barcode={barcode} height={28} className={resultStyles.barcodeGraphic} />
        <span className={resultStyles.barcodeDigits}>{barcodeGroups(barcode).join(" ")}</span>
      </div>
      <span className={resultStyles.barcodeType}>{label}</span>
    </div>
  );
}
