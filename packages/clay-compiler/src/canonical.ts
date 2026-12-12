/**
 * 规范化与哈希：source 规范化、canonical JSON、四舍五入量化、sha256。
 *
 * 职责：为 `sourceHash` / `irHash` 提供**唯一实现**（04 章 §4.1 定稿口径），
 * 并作为 IR 字节预算与确定性比较的底座。
 *
 * 约束：
 * - source 规范化：去 BOM → CRLF/CR→LF → 逐行 rstrip → 去首尾空行 → 末尾补一个 `\n`；
 *   不做语法重排、不改缩进（保留作者风格差异作为 source 身份的一部分）；
 * - canonical JSON：对象键按 UTF-16 code unit 升序、数组保持顺序、数字量化 1e-4、`-0→0`、
 *   字符串 `JSON.stringify` 转义、无空白；出现 `undefined`/非有限数/非法类型即抛错；
 * - 哈希输出 64 位小写十六进制。
 */
import { createHash } from 'node:crypto';

/** 量化精度分母：1e-4（IR 数字定稿口径）。 */
export const QUANTUM = 10_000;

/**
 * 量化到 1e-4，并把 `-0` 归一为 `0`。
 *
 * @param value 有限数字。
 * @returns 量化后的数字。
 * @throws {Error} 非有限数时抛出（调用方应先做范围校验）。
 */
export function quantize4(value: number): number {
  if (!Number.isFinite(value)) {
    throw new Error(`CLAY_IR_NUMBER_INVALID: 非有限数字 ${String(value)}`);
  }
  const quantized = Math.round(value * QUANTUM) / QUANTUM;
  return Object.is(quantized, -0) ? 0 : quantized;
}

/**
 * 规范化 source 文本。
 *
 * @param source 原始 TSX 文本。
 * @returns 规范化文本（LF、行尾去空白、去首尾空行、末尾一个换行）。
 */
export function normalizeSource(source: string): string {
  const withoutBom = source.charCodeAt(0) === 0xfeff ? source.slice(1) : source;
  const lines = withoutBom.replace(/\r\n?/gu, '\n').split('\n').map((line) => line.replace(/[ \t]+$/u, ''));
  let start = 0;
  let end = lines.length;
  while (start < end && (lines[start] as string).length === 0) {
    start += 1;
  }
  while (end > start && (lines[end - 1] as string).length === 0) {
    end -= 1;
  }
  const body = lines.slice(start, end).join('\n');
  return body.length === 0 ? '' : `${body}\n`;
}

/** canonical JSON 无法编码时的错误（调用方转 `CLAY_SERIALIZE_FAILED`）。 */
export class CanonicalJsonError extends Error {
  public constructor(message: string) {
    super(message);
    this.name = 'CanonicalJsonError';
  }
}

/**
 * 生成 canonical JSON（键排序、数字量化、无空白）。
 *
 * @param value 仅允许 null/boolean/number/string/数组/普通对象。
 * @returns 规范 JSON 文本。
 * @throws {CanonicalJsonError} 遇到 undefined/函数/非有限数/循环引用等。
 */
export function canonicalJson(value: unknown): string {
  const seen = new WeakSet<object>();
  const encode = (current: unknown): string => {
    if (current === null) {
      return 'null';
    }
    switch (typeof current) {
      case 'boolean':
        return current ? 'true' : 'false';
      case 'number': {
        if (!Number.isFinite(current)) {
          throw new CanonicalJsonError('数字必须有限');
        }
        const quantized = quantize4(current);
        return JSON.stringify(quantized);
      }
      case 'string':
        return JSON.stringify(current);
      case 'object': {
        if (Array.isArray(current)) {
          if (seen.has(current)) {
            throw new CanonicalJsonError('循环引用');
          }
          seen.add(current);
          const parts = current.map((entry) => {
            if (entry === undefined) {
              throw new CanonicalJsonError('数组元素不能是 undefined');
            }
            return encode(entry);
          });
          seen.delete(current);
          return `[${parts.join(',')}]`;
        }
        const record = current as Record<string, unknown>;
        if (seen.has(record)) {
          throw new CanonicalJsonError('循环引用');
        }
        seen.add(record);
        const keys = Object.keys(record).sort();
        const entries: string[] = [];
        for (const key of keys) {
          const entry = record[key];
          if (entry === undefined) {
            throw new CanonicalJsonError(`对象键 ${key} 的值为 undefined`);
          }
          entries.push(`${JSON.stringify(key)}:${encode(entry)}`);
        }
        seen.delete(record);
        return `{${entries.join(',')}}`;
      }
      default:
        throw new CanonicalJsonError(`不支持的类型 ${typeof current}`);
    }
  };
  return encode(value);
}

/**
 * 计算 SHA-256（小写十六进制）。
 *
 * @param text UTF-8 文本。
 * @returns 64 位小写十六进制。
 */
export function sha256Hex(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

/**
 * UTF-8 字节数（IR 字节预算口径）。
 *
 * @param text 文本。
 * @returns UTF-8 编码后的字节数。
 */
export function utf8Bytes(text: string): number {
  return Buffer.byteLength(text, 'utf8');
}

/**
 * 归一化 `#RRGGBB`（大小写不敏感）。
 *
 * @param value 候选颜色字符串。
 * @returns 小写 `#rrggbb`；非法返回 null。
 */
export function normalizeHexColor(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null;
  }
  const trimmed = value.trim().toLowerCase();
  return /^#[0-9a-f]{6}$/u.test(trimmed) ? trimmed : null;
}
