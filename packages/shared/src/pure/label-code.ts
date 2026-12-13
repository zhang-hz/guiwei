/**
 * 标签码格式化、解析与校验位（纯函数，无 I/O）。
 *
 * 职责：`GW-0123-1000123-0` 形态的唯一格式化/解析实现；Web 本地预检、服务端 resolve、
 * 迁移 SQL 的 `gw_label_format` 与测试 golden 向量共用同一语义。
 *
 * 权威文档：`docs/progress/code-feature-design-final-v2.1.md` §4.1（码格式不可变契约）、
 * §4.2（家庭前缀/序列不复用）、§5.1 L1；`docs/architecture/backend/database-invariants.md` I7。
 *
 * 边界：只做字符串与十进制运算；不查库、不判断家庭/实体、不生成随机数、不访问网络。
 * 失败以判别联合返回，不抛异常（输入来自扫码/手输，属常规校验路径）。
 *
 * 关键不变量：
 * - 码串恒 17 字符、全 17 位只在固定位置出现 `GW-` 前缀；serial ∈ [1, 999999]（拒绝 000000）；
 * - 校验位只防手误，不是安全边界；无写入口，无签名；
 * - `formatLabelCode(parseLabelCode(x).parts)` 对合法码恒等（幂等）。
 */

/** 码类型数字：1=物品、2=收纳盒（与数据库 `codes.type` 一致）。 */
export type LabelCodeType = 1 | 2;

/** canonical 码串正则（不可变契约）。 */
export const LABEL_CODE_PATTERN = /^GW-[0-9]{4}-[12][0-9]{6}-[0-9]$/u;

/** canonical 码串长度。 */
export const LABEL_CODE_LENGTH = 17;

/** 家庭前缀正则。 */
const NAMESPACE_PATTERN = /^[0-9]{4}$/u;

/** 解析成功结果。 */
export interface ParsedLabelCode {
  /** 固定为 `true`，用于联合类型收窄。 */
  readonly ok: true;
  /** canonical 码串（与输入逐字符一致）。 */
  readonly code: string;
  /** 家庭短标识（4 位十进制字符串）。 */
  readonly namespace: string;
  /** 类型数字：1=物品、2=收纳盒。 */
  readonly type: LabelCodeType;
  /** 序列号：1–999999。 */
  readonly serial: number;
}

/** 解析失败原因：`CODE_INVALID` 结构非法；`CODE_CHECKSUM_FAILED` 校验位失败（与错误码注册表一致）。 */
export type LabelCodeParseErrorCode = 'CODE_INVALID' | 'CODE_CHECKSUM_FAILED';

/** 解析失败结果。 */
export interface LabelCodeParseFailure {
  /** 固定为 `false`，用于联合类型收窄。 */
  readonly ok: false;
  /** 稳定错误码：结构问题为 `CODE_INVALID`，仅校验位问题为 `CODE_CHECKSUM_FAILED`。 */
  readonly code: LabelCodeParseErrorCode;
  /** 中文说明；前端映射到用户文案，服务端只记 code 不记原文。 */
  readonly message: string;
}

/** 码解析结果（成功或失败）。 */
export type LabelCodeParseResult = ParsedLabelCode | LabelCodeParseFailure;

/**
 * 计算校验位（Luhn mod 10 变体）。
 *
 * @param body 11 位十进制串：家庭 4 位 + 类型 1 位 + 序列 6 位。
 * @returns 0–9 的校验位；`body` 含非数字时返回 `-1`。
 * @remarks 自最右位向左、最右位 ×2、之后每隔一位 ×2，双倍后 >9 减 9，求和 S，
 * `check = (10 − S % 10) % 10`。迁移 SQL `gw_label_check_digit` 与此同语义。
 */
export function labelCheckDigit(body: string): number {
  if (!/^[0-9]{11}$/u.test(body)) {
    return -1;
  }
  let sum = 0;
  for (let index = body.length - 1, position = 1; index >= 0; index -= 1, position += 1) {
    let digit = Number.parseInt(body.charAt(index), 10);
    if (position % 2 === 1) {
      digit *= 2;
      if (digit > 9) {
        digit -= 9;
      }
    }
    sum += digit;
  }
  return (10 - (sum % 10)) % 10;
}

/** 把家庭前缀、类型与序列拼成码串主体（11 位，不含校验位）。 */
function formatBody(namespace: string, type: LabelCodeType, serial: number): string {
  return `${namespace}${type}${String(serial).padStart(6, '0')}`;
}

/**
 * 格式化码串。
 *
 * @param namespace 家庭短标识：4 位十进制字符串（`1000`–`9999`）。
 * @param type 类型数字：1=物品、2=收纳盒。
 * @param serial 序列号：1–999999 的整数（拒绝 0，不做回绕）。
 * @returns canonical 码串，例如 `GW-0123-1000123-0`。
 * @throws RangeError `namespace`/`type`/`serial` 越界时不生成错误码串，直接抛错（编程错误）。
 */
export function formatLabelCode(namespace: string, type: LabelCodeType, serial: number): string {
  if (!NAMESPACE_PATTERN.test(namespace)) {
    throw new RangeError('家庭短标识必须是 4 位十进制字符串');
  }
  if (type !== 1 && type !== 2) {
    throw new RangeError('码类型只能是 1（物品）或 2（收纳盒）');
  }
  if (!Number.isInteger(serial) || serial < 1 || serial > 999_999) {
    throw new RangeError('序列号必须是 1–999999 的整数');
  }
  const body = formatBody(namespace, type, serial);
  return `GW-${namespace}-${type}${String(serial).padStart(6, '0')}-${labelCheckDigit(body)}`;
}

/**
 * 解析 canonical 码串并校验位。
 *
 * @param text 待解析文本；不做 trim/大小写/连字符规范化（手输规范化由调用方先做）。
 * @returns 解析成功结果或带稳定错误码的失败结果。
 */
export function parseLabelCode(text: string): LabelCodeParseResult {
  if (!LABEL_CODE_PATTERN.test(text)) {
    return { ok: false, code: 'CODE_INVALID', message: '编码格式不正确' };
  }
  const namespace = text.slice(3, 7);
  const type = Number.parseInt(text.charAt(8), 10) as LabelCodeType;
  const serial = Number.parseInt(text.slice(9, 15), 10);
  if (serial < 1) {
    return { ok: false, code: 'CODE_INVALID', message: '编码序列号无效' };
  }
  const expected = labelCheckDigit(formatBody(namespace, type, serial));
  const actual = Number.parseInt(text.charAt(16), 10);
  if (expected !== actual) {
    return { ok: false, code: 'CODE_CHECKSUM_FAILED', message: '编码校验位不正确' };
  }
  return { ok: true, code: text, namespace, type, serial };
}

/**
 * 把手输文本规范化为可解析形态（只读入口，不产生信任）。
 *
 * @param raw 用户输入。
 * @returns trim、去空白/连字符、大写、`O→0`、`I/L→1` 后的文本；不补全缺失字符。
 * @remarks 规范化后仍需 {@link parseLabelCode} 校验；失败提示由调用方给出。
 */
export function normalizeLabelCodeInput(raw: string): string {
  return raw
    .trim()
    .normalize('NFKC')
    .replace(/[\s\-_]/gu, '')
    .toUpperCase()
    .replace(/O/gu, '0')
    .replace(/[IL]/gu, '1');
}

/**
 * 解析手输标签码：规范化后重建 canonical 形态并校验校验位。
 *
 * @param raw 用户手输文本（允许空白/连字符/下划线、小写、`O→0`、`I/L→1`）。
 * @returns canonical 码串或稳定错误码；失败以判别联合返回，不抛异常。
 * @remarks `normalizeLabelCodeInput` 只做字符归一化（去分隔符、大写、易混字符替换），
 * 结果带 `GW` 前缀的 12 位主体（家庭 4 + 类型 1 + 序列 6 + 校验 1）却不再有 canonical 分隔符；
 * 本函数把主体重建为 `GW-XXXX-TTTTTTT-C` 后再校验校验位，供 Web 手输预检与服务端 resolve 共用。
 */
export function parseHandLabelCode(raw: string): LabelCodeParseResult {
  const normalized = normalizeLabelCodeInput(raw);
  const body = normalized.startsWith('GW') ? normalized.slice(2) : normalized;
  if (!/^[0-9]{12}$/u.test(body)) {
    return { ok: false, code: 'CODE_INVALID', message: '编码格式不正确' };
  }
  const namespace = body.slice(0, 4);
  const type = Number.parseInt(body.charAt(4), 10);
  const serial = Number.parseInt(body.slice(5, 11), 10);
  const check = Number.parseInt(body.charAt(11), 10);
  if ((type !== 1 && type !== 2) || !Number.isInteger(serial) || serial < 1 || serial > 999_999) {
    return { ok: false, code: 'CODE_INVALID', message: '编码格式不正确' };
  }
  const expected = labelCheckDigit(body.slice(0, 11));
  if (expected !== check) {
    return { ok: false, code: 'CODE_CHECKSUM_FAILED', message: '编码校验位不正确' };
  }
  return {
    ok: true,
    code: formatLabelCode(namespace, type, serial),
    namespace,
    type: type as LabelCodeType,
    serial,
  };
}

/**
 * 判断文本是否具备 canonical 码串形态且校验位正确。
 *
 * @param text 待判断文本。
 * @returns 合法时返回 `true`。
 */
export function isLabelCode(text: string): boolean {
  return parseLabelCode(text).ok;
}
