/**
 * 条码校验测试：制式识别、校验位、规范化与 PT-INV-04 属性。
 *
 * 覆盖：EAN-13 / EAN-8 / UPC-A / UPC-E 正例与失败路径、全角/空格/连字符规范化、幂等。
 * 权威：inventory-and-catalog §7.1；data-and-api §7.8；不变量 INV-CAT-1。
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { normalizeBarcode, validateBarcode } from './barcode.js';
import { independentCheckDigit } from './__fixtures__/generators.js';

/** 把数字串转成全角数字（验证 NFKC 规范化）。 */
function toFullWidth(digits: string): string {
  return [...digits]
    .map((digit) => String.fromCharCode(0xff10 + Number.parseInt(digit, 10)))
    .join('');
}

describe('validateBarcode 正例', () => {
  it('EAN-13', () => {
    expect(validateBarcode('4006381333931')).toEqual({
      ok: true,
      original: '4006381333931',
      normalized: '4006381333931',
      format: 'ean13',
    });
  });

  it('EAN-8', () => {
    expect(validateBarcode('96385074')).toEqual({
      ok: true,
      original: '96385074',
      normalized: '96385074',
      format: 'ean8',
    });
  });

  it('UPC-A 补 0 为 13 位统一存储', () => {
    expect(validateBarcode('036000291452')).toEqual({
      ok: true,
      original: '036000291452',
      normalized: '0036000291452',
      format: 'upca',
    });
  });

  it('UPC-E 展开为 13 位 UPC-A 存储', () => {
    expect(validateBarcode('00000019')).toEqual({
      ok: true,
      original: '00000019',
      normalized: '0000100000009',
      format: 'upce',
    });
  });

  it('空格、连字符与全角数字被规范化', () => {
    const expected = {
      ok: true,
      original: ' 4006-3813-3393-1 ',
      normalized: '4006381333931',
      format: 'ean13',
    };
    expect(validateBarcode(' 4006-3813-3393-1 ')).toEqual(expected);
    const fullWidth = toFullWidth('4006381333931');
    expect(validateBarcode(fullWidth)).toEqual({
      ok: true,
      original: fullWidth,
      normalized: '4006381333931',
      format: 'ean13',
    });
  });
});

describe('validateBarcode 失败路径', () => {
  it('校验位错误', () => {
    const result = validateBarcode('4006381333932');
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe('BARCODE_CHECKSUM_FAILED');
      expect(result.message).toContain('校验位');
    }
  });

  it('8 位条码分别按 EAN-8 与 UPC-E 尝试后失败', () => {
    const result = validateBarcode('96385075');
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe('BARCODE_CHECKSUM_FAILED');
      expect(result.message).toContain('EAN-8 与 UPC-E');
    }
  });

  it('非法字符', () => {
    const result = validateBarcode('40063813339a1');
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe('BARCODE_INVALID');
    }
  });

  it('空输入', () => {
    const result = validateBarcode('   ');
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe('BARCODE_INVALID');
      expect(result.message).toContain('不能为空');
    }
  });

  it('不支持的条码长度', () => {
    for (const length of [6, 7, 9, 10, 14]) {
      const raw = '1'.repeat(length);
      const result = validateBarcode(raw);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.code).toBe('BARCODE_SYMBOLOGY_UNSUPPORTED');
      }
    }
  });

  it('UPC-A 校验位错误被拒绝', () => {
    const result = validateBarcode('036000291453');
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe('BARCODE_CHECKSUM_FAILED');
    }
  });

  it('8 位条码覆盖 UPC-E 全部压缩分支与非法数制位', () => {
    // 这些输入 EAN-8 校验位不通过，会依次尝试 UPC-E 展开的 d6=3 / 4 / 5..9 分支。
    for (const raw of ['01234530', '01234540', '01234550', '01234570']) {
      const result = validateBarcode(raw);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.code).toBe('BARCODE_CHECKSUM_FAILED');
      }
    }
    for (const raw of ['21234550', '91234570']) {
      const result = validateBarcode(raw);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.code).toBe('BARCODE_CHECKSUM_FAILED');
      }
    }
  });
});

describe('PT-INV-04 属性', () => {
  it('合法 EAN-13：独立算法生成校验位可通过、改任一位失败、规范化幂等', () => {
    fc.assert(
      fc.property(fc.stringMatching(/^\d{12}$/), (payload) => {
        const raw = `${payload}${independentCheckDigit(payload)}`;
        const result = validateBarcode(raw);
        expect(result.ok).toBe(true);
        if (result.ok) {
          expect(result.format).toBe('ean13');
          expect(result.normalized).toBe(raw);

          for (let index = 0; index < raw.length; index += 1) {
            const replaced = (Number.parseInt(raw.charAt(index), 10) + 1) % 10;
            const corrupted = `${raw.slice(0, index)}${replaced}${raw.slice(index + 1)}`;
            expect(validateBarcode(corrupted).ok).toBe(false);
          }
        }
      }),
      { numRuns: 40 },
    );
  });

  it('合法 EAN-8：独立算法生成校验位可通过', () => {
    fc.assert(
      fc.property(fc.stringMatching(/^\d{7}$/), (payload) => {
        const raw = `${payload}${independentCheckDigit(payload)}`;
        const result = validateBarcode(raw);
        expect(result.ok).toBe(true);
        if (result.ok) {
          expect(result.format).toBe('ean8');
        }
      }),
      { numRuns: 40 },
    );
  });

  it('规范化幂等：normalize(normalize(x)) = normalize(x)', () => {
    fc.assert(
      fc.property(fc.string(), (raw) => {
        const once = normalizeBarcode(raw);
        expect(normalizeBarcode(once)).toBe(once);
      }),
      { numRuns: 60 },
    );
  });
});
