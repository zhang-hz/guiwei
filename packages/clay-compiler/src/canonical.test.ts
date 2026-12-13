/**
 * canonical/source 规范化单测：hash 唯一实现与确定性口径。
 */
import { describe, expect, it } from 'vitest';

import {
  canonicalJson,
  normalizeHexColor,
  normalizeSource,
  quantize4,
  sha256Hex,
  utf8Bytes,
} from './canonical.js';

describe('normalizeSource', () => {
  it('去 BOM、统一 LF、逐行 rstrip、去首尾空行并补一个换行（内部空行保留）', () => {
    const input = '\uFEFFimport { Box } from "@guiwei/clay-kit";  \r\n\r\n  const a = 1;\t\r\n\r\n';
    expect(normalizeSource(input)).toBe('import { Box } from "@guiwei/clay-kit";\n\n  const a = 1;\n');
  });

  it('空/纯空白 source 规范化为空字符串', () => {
    expect(normalizeSource('   \n\t\n')).toBe('');
  });

  it('不改变缩进与内部空行（source 身份保留作者格式）', () => {
    const input = 'a\n\n    b\n';
    expect(normalizeSource(input)).toBe(input);
  });
});

describe('canonicalJson', () => {
  it('对象键排序、数组保序、数字量化 1e-4、-0 归一', () => {
    const text = canonicalJson({ b: 1.23456, a: [3, 2, 1], c: -0, d: { z: 1, y: 2 } });
    expect(text).toBe('{"a":[3,2,1],"b":1.2346,"c":0,"d":{"y":2,"z":1}}');
  });

  it('undefined/非有限数/函数抛错（fail-closed）', () => {
    expect(() => canonicalJson({ a: undefined })).toThrow();
    expect(() => canonicalJson({ a: Number.NaN })).toThrow();
    expect(() => canonicalJson({ a: Number.POSITIVE_INFINITY })).toThrow();
    expect(() => canonicalJson([undefined])).toThrow();
    expect(() => canonicalJson({ a: () => 1 })).toThrow();
  });

  it('相同内容不同键顺序生成相同 canonical JSON', () => {
    expect(canonicalJson({ a: 1, b: 2 })).toBe(canonicalJson({ b: 2, a: 1 }));
  });
});

describe('量化与哈希', () => {
  it('quantize4 四舍五入到 1e-4', () => {
    expect(quantize4(1.234567)).toBe(1.2346);
    expect(quantize4(-1.234567)).toBe(-1.2346);
    expect(Object.is(quantize4(-0.00001), 0)).toBe(true);
  });

  it('sha256Hex 输出 64 位小写十六进制且稳定', () => {
    const first = sha256Hex('clay');
    const second = sha256Hex('clay');
    expect(first).toBe(second);
    expect(first).toMatch(/^[0-9a-f]{64}$/u);
  });

  it('normalizeHexColor 大小写与非法值', () => {
    expect(normalizeHexColor('#AABBCC')).toBe('#aabbcc');
    expect(normalizeHexColor(' #aabbcc ')).toBe('#aabbcc');
    expect(normalizeHexColor('#12345')).toBeNull();
    expect(normalizeHexColor('red')).toBeNull();
  });

  it('utf8Bytes 按 UTF-8 计算字节数', () => {
    expect(utf8Bytes('abc')).toBe(3);
    expect(utf8Bytes('中')).toBe(3);
  });
});
