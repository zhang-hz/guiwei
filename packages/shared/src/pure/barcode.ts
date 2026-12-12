/**
 * 条码规范化、制式识别与校验位验证（纯函数）。
 *
 * 职责：为扫码输入、家庭商品创建与商品目录查询前校验提供同一份实现；
 * 服务端拒绝与前端即时提示必须同源，禁止第二套条码规则。
 *
 * 权威文档：`docs/architecture/backend/inventory-and-catalog.md` §7.1（条码校验与规范化）、
 * `docs/architecture/implementation/data-and-api.md` §7.8（`GET /catalog/resolve`）；
 * 不变量：INV-CAT-1（校验通过才查询）、PT-INV-04（合法条码通过、改校验位失败、规范化幂等）。
 *
 * 约束与口径：
 * - 规范化：NFKC 全角转半角，去空格与连字符；其余字符视为非法；
 * - 支持 EAN-13、EAN-8、UPC-A（补 0 为 13 位统一存储）、UPC-E（8 位含数制位与校验位）；
 * - EAN-8 与 UPC-E 同为 8 位：先按 EAN-8 校验，失败后再尝试 UPC-E 展开校验（确定性优先）；
 * - 未知但格式合法的条码允许创建物品；校验位失败不查询第三方目录。
 */

/** 支持的条码制式。 */
export const BARCODE_FORMATS = ['ean13', 'ean8', 'upca', 'upce'] as const;
/** {@link BARCODE_FORMATS} 的元素类型。 */
export type BarcodeFormat = (typeof BARCODE_FORMATS)[number];

/** 条码校验失败时可能返回的稳定错误码（与错误码注册表一致）。 */
export type BarcodeErrorCode =
  | 'BARCODE_INVALID'
  | 'BARCODE_SYMBOLOGY_UNSUPPORTED'
  | 'BARCODE_CHECKSUM_FAILED';

/** 条码校验成功结果。 */
export interface BarcodeValidationSuccess {
  /** 固定为 `true`，用于联合类型收窄。 */
  readonly ok: true;
  /** 原始输入（保留用户输入用于展示/回溯）。 */
  readonly original: string;
  /** 规范化后的存储形态：EAN-8 为 8 位，其余统一为 13 位数字字符串。 */
  readonly normalized: string;
  /** 识别出的原始制式。 */
  readonly format: BarcodeFormat;
}

/** 条码校验失败结果。 */
export interface BarcodeValidationFailure {
  /** 固定为 `false`，用于联合类型收窄。 */
  readonly ok: false;
  /** 原始输入。 */
  readonly original: string;
  /** 规范化中间结果（可能为空字符串），用于错误提示。 */
  readonly normalized: string;
  /** 稳定错误码，服务端映射 422。 */
  readonly code: BarcodeErrorCode;
  /** 中文错误说明。 */
  readonly message: string;
}

/** 条码校验结果（成功或失败）。 */
export type BarcodeValidation = BarcodeValidationSuccess | BarcodeValidationFailure;

/**
 * 规范化条码文本。
 *
 * @param raw 用户输入或扫码结果。
 * @returns 去空格/短横线并全角转半角后的字符串；不校验长度与校验位。
 */
export function normalizeBarcode(raw: string): string {
  return raw
    .normalize('NFKC')
    .replace(/[\s\-–—]/g, '')
    .trim();
}

/** 计算数字串（不含校验位）的模 10 加权校验位；从右向左权重 3、1 交替。 */
function computeCheckDigit(payload: string): number {
  let sum = 0;
  let weight = 3;
  for (let index = payload.length - 1; index >= 0; index -= 1) {
    sum += Number.parseInt(payload.charAt(index), 10) * weight;
    weight = 4 - weight;
  }
  return (10 - (sum % 10)) % 10;
}

/** 判断「数字串 + 校验位」是否为合法 EAN-8/EAN-13（UPC-A 补 0 后同规则）。 */
function hasValidMod10Check(digits: string): boolean {
  const payload = digits.slice(0, -1);
  const check = Number.parseInt(digits.slice(-1), 10);
  return Number.isInteger(check) && computeCheckDigit(payload) === check;
}

/**
 * 展开 8 位 UPC-E 为 11 位 UPC-A 主体（不含校验位）。
 *
 * @param digits8 8 位数字：数制位 0/1 + 6 位压缩数据 + 校验位；调用方保证长度与字符集。
 * @returns 11 位 UPC-A 主体；数制位非法时返回 `null`。
 */
function expandUpceToUpcaBody(digits8: string): string | null {
  const numberSystem = digits8.charAt(0);
  if (numberSystem !== '0' && numberSystem !== '1') {
    return null;
  }
  const data = digits8.slice(1, 7);
  const [d1, d2, d3, d4, d5, d6] = data.split('');
  if (d6 === '0' || d6 === '1' || d6 === '2') {
    return `${numberSystem}${d1}${d2}${d6}0000${d3}${d4}${d5}`;
  }
  if (d6 === '3') {
    return `${numberSystem}${d1}${d2}${d3}00000${d4}${d5}`;
  }
  if (d6 === '4') {
    return `${numberSystem}${d1}${d2}${d3}${d4}00000${d5}`;
  }
  return `${numberSystem}${d1}${d2}${d3}${d4}${d5}0000${d6}`;
}

/**
 * 校验并规范化条码。
 *
 * @param raw 用户输入或扫码结果（可含空格/短横线、全角字符）。
 * @returns 成功时给出规范化存储值与制式；失败时给出稳定错误码与中文说明。
 * @remarks 支持长度：13（EAN-13）、12（UPC-A）、8（EAN-8 或 UPC-E）；
 * 其他长度返回 `BARCODE_SYMBOLOGY_UNSUPPORTED`，非法字符返回 `BARCODE_INVALID`，
 * 校验位不匹配返回 `BARCODE_CHECKSUM_FAILED`。
 */
export function validateBarcode(raw: string): BarcodeValidation {
  const original = raw;
  const normalized = normalizeBarcode(raw);

  if (normalized.length === 0) {
    return {
      ok: false,
      original,
      normalized,
      code: 'BARCODE_INVALID',
      message: '条码不能为空',
    };
  }
  if (!/^\d+$/.test(normalized)) {
    return {
      ok: false,
      original,
      normalized,
      code: 'BARCODE_INVALID',
      message: '条码只能包含数字、空格或连字符',
    };
  }

  if (normalized.length === 13) {
    if (!hasValidMod10Check(normalized)) {
      return {
        ok: false,
        original,
        normalized,
        code: 'BARCODE_CHECKSUM_FAILED',
        message: '条码校验位不正确',
      };
    }
    return { ok: true, original, normalized, format: 'ean13' };
  }

  if (normalized.length === 12) {
    const padded = `0${normalized}`;
    if (!hasValidMod10Check(padded)) {
      return {
        ok: false,
        original,
        normalized,
        code: 'BARCODE_CHECKSUM_FAILED',
        message: '条码校验位不正确',
      };
    }
    return { ok: true, original, normalized: padded, format: 'upca' };
  }

  if (normalized.length === 8) {
    if (hasValidMod10Check(normalized)) {
      return { ok: true, original, normalized, format: 'ean8' };
    }
    const upcaBody = expandUpceToUpcaBody(normalized);
    if (upcaBody !== null && computeCheckDigit(upcaBody) === Number(normalized.charAt(7))) {
      return {
        ok: true,
        original,
        normalized: `0${upcaBody}${normalized.charAt(7)}`,
        format: 'upce',
      };
    }
    return {
      ok: false,
      original,
      normalized,
      code: 'BARCODE_CHECKSUM_FAILED',
      message: '条码校验位不正确（已按 EAN-8 与 UPC-E 尝试）',
    };
  }

  return {
    ok: false,
    original,
    normalized,
    code: 'BARCODE_SYMBOLOGY_UNSUPPORTED',
    message: `条码长度 ${normalized.length} 位不在支持范围（EAN-13 / EAN-8 / UPC-A / UPC-E）`,
  };
}
