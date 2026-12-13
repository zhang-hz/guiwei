/**
 * 图片魔数嗅探测试。
 *
 * 覆盖：JPEG/PNG/WebP/AVIF 识别、HEIC/HEIF 显式识别与 415 口径、伪造 MIME 拒绝、未知格式。
 */
import { describe, expect, it } from 'vitest';

import { assertBytesMatchMime, sniffImageFormat } from './image-sniff.js';

/** 构造 ftyp 头（ISO BMFF）。 */
function ftyp(brand: string, compatible: readonly string[] = []): Uint8Array {
  const header = [0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70]; // size(24) + 'ftyp'
  const brands = [brand, ...compatible];
  const bytes = [...header, ...Buffer.from(brand, 'ascii'), 0, 0, 0, 0];
  for (const item of compatible) {
    bytes.push(...Buffer.from(item, 'ascii'));
  }
  void brands;
  return Uint8Array.from(bytes);
}

describe('sniffImageFormat', () => {
  it('识别 JPEG/PNG/WebP/AVIF', () => {
    expect(sniffImageFormat(Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0x00]))).toBe('jpeg');
    expect(
      sniffImageFormat(Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00])),
    ).toBe('png');
    expect(
      sniffImageFormat(
        Uint8Array.from([0x52, 0x49, 0x46, 0x46, 0x00, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50]),
      ),
    ).toBe('webp');
    expect(sniffImageFormat(ftyp('avif', ['mif1']))).toBe('avif');
  });

  it('识别 HEIC/HEIF 品牌', () => {
    expect(sniffImageFormat(ftyp('heic', ['mif1', 'heic']))).toBe('heic');
    expect(sniffImageFormat(ftyp('heix'))).toBe('heic');
    expect(sniffImageFormat(ftyp('hevc'))).toBe('heif');
    expect(sniffImageFormat(ftyp('mif1', ['heic']))).toBe('heic');
  });

  it('未知格式返回 unknown', () => {
    expect(sniffImageFormat(Uint8Array.from([0x47, 0x4c, 0x42, 0x32]))).toBe('unknown');
    expect(sniffImageFormat(Uint8Array.from([]))).toBe('unknown');
  });
});

describe('assertBytesMatchMime', () => {
  it('声明与内容一致时通过', () => {
    expect(() =>
      assertBytesMatchMime('image/jpeg', Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0x00])),
    ).not.toThrow();
  });

  it('声明为白名单但实际是 HEIC/HEIF → 415（明确提示转码）', () => {
    expect(() => assertBytesMatchMime('image/jpeg', ftyp('heic', ['mif1']))).toThrow(/HEIC/);
    expect(() => assertBytesMatchMime('image/png', ftyp('heif'))).toThrow(/HEIC\/HEIF/);
  });

  it('声明与内容不一致或未知格式 → 415', () => {
    expect(() => assertBytesMatchMime('image/png', Uint8Array.from([0xff, 0xd8, 0xff]))).toThrow(
      /内容与声明类型不一致/,
    );
    expect(() => assertBytesMatchMime('image/jpeg', Uint8Array.from([0x00, 0x01]))).toThrow(
      /无法识别的图片格式/,
    );
  });
});
