/**
 * 二维码载荷测试。
 *
 * 覆盖：38/49 字节、origin 严格相等、路径/query/fragment/userinfo 拒绝、超长与不可打印拒绝、
 * 非本站域名与本站其它路径拒绝、码串校验位透传、QR 几何常量。
 * 权威：`docs/design/patterns/code-labels.md` §2.2（本地预检）；
 * `docs/architecture/backend/database-invariants.md` I7（码格式）。
 */
import { describe, expect, it } from 'vitest';

import {
  QR_BOX_DOTS,
  QR_BOX_MM,
  QR_DOTS_PER_MODULE,
  QR_ERROR_CORRECTION,
  QR_MODULE_COUNT,
  QR_PAYLOAD_MAX_BYTES,
  QR_QUIET_ZONE_MODULES,
  QR_TOTAL_MODULES,
  QR_VERSION,
  formatCodeQrPayload,
  normalizePublicOrigin,
  parseCodeQrPayload,
} from './label-payload.js';

const DEV_ORIGIN = 'https://ab.invalid';
const PROD_ORIGIN = 'https://abcde.example.invalid';
const CODE = 'GW-0123-1000123-0';

describe('载荷格式化', () => {
  it('开发 origin 38 字节、生产 origin 49 字节', () => {
    expect(formatCodeQrPayload(DEV_ORIGIN, CODE)).toBe(`${DEV_ORIGIN}/s/${CODE}`);
    expect(new TextEncoder().encode(formatCodeQrPayload(DEV_ORIGIN, CODE)).length).toBe(38);
    expect(new TextEncoder().encode(formatCodeQrPayload(PROD_ORIGIN, CODE)).length).toBe(49);
    expect(new TextEncoder().encode(formatCodeQrPayload(PROD_ORIGIN, CODE)).length).toBeLessThanOrEqual(
      QR_PAYLOAD_MAX_BYTES,
    );
  });

  it('接受带根斜杠的 origin 并规范化', () => {
    expect(formatCodeQrPayload(`${DEV_ORIGIN}/`, CODE)).toBe(`${DEV_ORIGIN}/s/${CODE}`);
  });

  it('拒绝非法 origin 与非法码', () => {
    expect(() => formatCodeQrPayload('https://ab.invalid/app', CODE)).toThrow(RangeError);
    expect(() => formatCodeQrPayload('https://ab.invalid?a=1', CODE)).toThrow(RangeError);
    expect(() => formatCodeQrPayload('not-a-url', CODE)).toThrow(RangeError);
    expect(() => formatCodeQrPayload(DEV_ORIGIN, 'GW-0123-1000123-9')).toThrow(RangeError);
  });
});

describe('载荷解析与本地预检', () => {
  it('本站正确载荷 → 码串', () => {
    expect(parseCodeQrPayload(`${DEV_ORIGIN}/s/${CODE}`, DEV_ORIGIN)).toEqual({ ok: true, code: CODE });
    expect(parseCodeQrPayload(`  ${DEV_ORIGIN}/s/${CODE}\n`, DEV_ORIGIN)).toEqual({ ok: true, code: CODE });
  });

  it('其它域名 / 本站其它路径 / query / fragment / userinfo / 多段 → 拒绝', () => {
    const rejected = [
      `${PROD_ORIGIN}/s/${CODE}`,
      `${DEV_ORIGIN}/x/${CODE}`,
      `${DEV_ORIGIN}/s/${CODE}?a=1`,
      `${DEV_ORIGIN}/s/${CODE}#top`,
      `https://u:p@ab.invalid/s/${CODE}`,
      `${DEV_ORIGIN}/s/${CODE}/extra`,
      `${DEV_ORIGIN}/admin`,
      'https://example.com/',
      'https://ab.invalid/s/',
      'hello world',
      'WIFI:S:test;T:WPA;P:secret;;',
    ];
    for (const raw of rejected) {
      const result = parseCodeQrPayload(raw, DEV_ORIGIN);
      expect(result.ok, raw).toBe(false);
      if (!result.ok) {
        expect(result.code, raw).toBe('CODE_INVALID');
      }
    }
  });

  it('校验位失败透传 CODE_CHECKSUM_FAILED', () => {
    const result = parseCodeQrPayload(`${DEV_ORIGIN}/s/GW-0123-1000123-1`, DEV_ORIGIN);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe('CODE_CHECKSUM_FAILED');
    }
  });

  it('超长原文与不可打印字节 → CODE_INVALID', () => {
    expect(parseCodeQrPayload(`https://ab.invalid/s/${'A'.repeat(600)}`, DEV_ORIGIN).ok).toBe(false);
    expect(parseCodeQrPayload(`https://ab.invalid/s/${CODE}\u0000`, DEV_ORIGIN).ok).toBe(false);
    expect(parseCodeQrPayload('', DEV_ORIGIN).ok).toBe(false);
  });

  it('不跟随链接、不回显原文（失败信息不含 raw）', () => {
    const raw = `${PROD_ORIGIN}/s/${CODE}`;
    const result = parseCodeQrPayload(raw, DEV_ORIGIN);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.message).not.toContain(raw);
    }
  });
});

describe('origin 规范化', () => {
  it('接受 http(s) 根 origin，拒绝路径/query/凭据/非 http', () => {
    expect(normalizePublicOrigin('https://ab.invalid')).toEqual({ origin: 'https://ab.invalid' });
    expect(normalizePublicOrigin('https://ab.invalid/')).toEqual({ origin: 'https://ab.invalid' });
    expect(normalizePublicOrigin('http://192.0.2.51:8080')).toEqual({ origin: 'http://192.0.2.51:8080' });
    expect(normalizePublicOrigin('https://ab.invalid/app')).toBeNull();
    expect(normalizePublicOrigin('https://ab.invalid?x=1')).toBeNull();
    expect(normalizePublicOrigin('ftp://ab.invalid')).toBeNull();
    expect(normalizePublicOrigin('https://u:p@ab.invalid')).toBeNull();
  });
});

describe('QR 几何常量（固定 v5/Q）', () => {
  it('37+每边 2 模块静区=41 模块 × 5 dots → 205 dots = 25.625mm', () => {
    expect(QR_VERSION).toBe(5);
    expect(QR_ERROR_CORRECTION).toBe('Q');
    expect(QR_MODULE_COUNT).toBe(37);
    expect(QR_QUIET_ZONE_MODULES).toBe(2);
    expect(QR_TOTAL_MODULES).toBe(41);
    expect(QR_DOTS_PER_MODULE).toBe(5);
    expect(QR_BOX_DOTS).toBe(205);
    expect(QR_BOX_MM).toBe(25.625);
    expect(QR_PAYLOAD_MAX_BYTES).toBe(60);
  });
});
