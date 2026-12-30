/**
 * 标签码格式化/解析/校验位测试。
 *
 * 覆盖：5 个 golden 向量、长度/字符/类型/serial 边界、校验位失败与结构失败区分、
 * 格式化-解析往返幂等、手输规范化。
 * 权威：`docs/architecture/implementation/data-and-api.md` §4.9；
 * `docs/architecture/backend/database-invariants.md` I7（L1）。
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import {
  LABEL_CODE_LENGTH,
  formatLabelCode,
  isLabelCode,
  labelCheckDigit,
  normalizeLabelCodeInput,
  parseLabelCode,
} from './label-code.js';

describe('golden 向量', () => {
  it('格式化 5 个冻结向量', () => {
    expect(formatLabelCode('0123', 1, 123)).toBe('GW-0123-1000123-0');
    expect(formatLabelCode('0001', 2, 1)).toBe('GW-0001-2000001-3');
    expect(formatLabelCode('7391', 1, 999999)).toBe('GW-7391-1999999-6');
    expect(formatLabelCode('1024', 1, 1)).toBe('GW-1024-1000001-6');
    expect(formatLabelCode('0000', 1, 1)).toBe('GW-0000-1000001-6');
  });

  it('解析后回格式化一致（往返幂等）', () => {
    for (const code of [
      'GW-0123-1000123-0',
      'GW-0001-2000001-3',
      'GW-7391-1999999-6',
      'GW-1024-1000001-6',
      'GW-0000-1000001-6',
    ]) {
      const parsed = parseLabelCode(code);
      expect(parsed.ok).toBe(true);
      if (parsed.ok) {
        expect(formatLabelCode(parsed.namespace, parsed.type, parsed.serial)).toBe(code);
      }
    }
  });

  it('码串长度恒 17', () => {
    for (const [ns, type, serial] of [
      ['1000', 1, 1],
      ['9999', 2, 999999],
    ] as const) {
      expect(formatLabelCode(ns, type, serial)).toHaveLength(LABEL_CODE_LENGTH);
    }
  });
});

describe('校验位', () => {
  it('11 位 body 的 Luhn mod 10 变体', () => {
    expect(labelCheckDigit('01231000123')).toBe(0);
    expect(labelCheckDigit('00012000001')).toBe(3);
    expect(labelCheckDigit('73911999999')).toBe(6);
  });

  it('非 11 位或含非数字返回 -1', () => {
    expect(labelCheckDigit('123')).toBe(-1);
    expect(labelCheckDigit('0123100012x')).toBe(-1);
  });
});

describe('解析失败分类', () => {
  it('结构非法 → CODE_INVALID', () => {
    for (const text of [
      '',
      'GW-0123-1000123',
      'GW-0123-1000123-00',
      'GW-012-1000123-0',
      'gw-0123-1000123-0',
      'GW-0123-3000123-0',
      'GW-0123-1000000-0',
      'GW-0123-1ABCDEF-0',
      'https://ab.invalid/s/GW-0123-1000123-0',
    ]) {
      const parsed = parseLabelCode(text);
      expect(parsed.ok, text).toBe(false);
      if (!parsed.ok) {
        expect(parsed.code, text).toBe('CODE_INVALID');
      }
    }
  });

  it('校验位错误 → CODE_CHECKSUM_FAILED', () => {
    const parsed = parseLabelCode('GW-0123-1000123-1');
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) {
      expect(parsed.code).toBe('CODE_CHECKSUM_FAILED');
    }
  });

  it('isLabelCode 对非法码返回 false', () => {
    expect(isLabelCode('GW-0123-1000123-0')).toBe(true);
    expect(isLabelCode('GW-0123-1000123-9')).toBe(false);
  });
});

describe('格式化边界', () => {
  it('拒绝序列 0 / 超界 / 非整数', () => {
    expect(() => formatLabelCode('0123', 1, 0)).toThrow(RangeError);
    expect(() => formatLabelCode('0123', 1, 1_000_000)).toThrow(RangeError);
    expect(() => formatLabelCode('0123', 1, 1.5)).toThrow(RangeError);
  });

  it('拒绝非法家庭前缀/类型', () => {
    expect(() => formatLabelCode('123', 1, 1)).toThrow(RangeError);
    expect(() => formatLabelCode('abcd', 1, 1)).toThrow(RangeError);
    expect(() => formatLabelCode('0123', 3 as 1 | 2, 1)).toThrow(RangeError);
  });

  it('属性：任意合法三元组往返', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 9999 }).map((value) => String(value).padStart(4, '0')),
        fc.constantFrom(1 as const, 2 as const),
        fc.integer({ min: 1, max: 999_999 }),
        (namespace, type, serial) => {
          const code = formatLabelCode(namespace, type, serial);
          expect(code).toHaveLength(LABEL_CODE_LENGTH);
          const parsed = parseLabelCode(code);
          expect(parsed.ok).toBe(true);
          if (parsed.ok) {
            expect(parsed.namespace).toBe(namespace);
            expect(parsed.type).toBe(type);
            expect(parsed.serial).toBe(serial);
          }
        },
      ),
    );
  });
});

describe('手输规范化', () => {
  it('去空白/连字符、大写、O→0、I/L→1', () => {
    expect(normalizeLabelCodeInput(' gw-0123-1oo0123-o ')).toBe('GW012310001230');
    expect(normalizeLabelCodeInput('gw 0123 1oo0l23 o')).toBe('GW012310001230');
  });
});
