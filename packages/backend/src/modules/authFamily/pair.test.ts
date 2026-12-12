import { describe, expect, it } from 'vitest';

import {
  buildPairPcContext,
  buildPairQrPayload,
  parsePairPcContext,
  summarizeUserAgent,
} from './pair.js';
import { formatUserCode, generateUserCode, normalizeUserCode } from './types.js';

/**
 * 扫码登录纯函数测试（ci profile，不连数据库/网络）。
 *
 * 覆盖：二维码 payload 固定本站 `/pair`、secret 只在 fragment；用户码生成/规范化/展示；
 * PC 上下文只保留 UA 摘要与脱敏 IP，不保存原始 UA/IP。
 */

describe('二维码 payload', () => {
  it('只指向本站 /pair，secret/用户码在 fragment，不进 query', () => {
    const payload = buildPairQrPayload('https://guiwei.test/', 'secret-value-32-bytes-long-xxxxx', 'ABCD-EFGH');
    const url = new URL(payload);
    expect(url.origin).toBe('https://guiwei.test');
    expect(url.pathname).toBe('/pair');
    expect(url.search).toBe('');
    expect(url.hash).toContain('s=secret-value-32-bytes-long-xxxxx');
    expect(url.hash).toContain('c=ABCDEFGH');
    expect(payload).not.toContain('deviceCode');
  });

  it('拒绝把二维码指向外部 origin（由调用方只传配置的 PUBLIC_ORIGIN）', () => {
    expect(buildPairQrPayload('https://guiwei.test', 's', 'ABCD-EFGH')).toBe(
      'https://guiwei.test/pair#s=s&c=ABCDEFGH',
    );
  });
});

describe('用户码', () => {
  it('生成 8 位 Base32（4-4 分组），可规范化后再次格式化', () => {
    for (let index = 0; index < 20; index += 1) {
      const code = generateUserCode();
      expect(code).toMatch(/^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/u);
      expect(normalizeUserCode(code)).toHaveLength(8);
      expect(formatUserCode(normalizeUserCode(code))).toBe(code);
    }
  });

  it('规范化忽略大小写、空格与连字符', () => {
    expect(normalizeUserCode(' abcd-efgh ')).toBe('ABCDEFGH');
    expect(formatUserCode('abcd efgh')).toBe('ABCD-EFGH');
  });
});

describe('PC 上下文', () => {
  it('只保存 UA 摘要/脱敏 IP/IP 哈希，不保存原始 UA 与精确 IP', () => {
    const userAgent =
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36';
    const context = buildPairPcContext({
      userAgent,
      ip: '203.0.113.42',
      now: new Date('2026-11-22T00:00:00.000Z'),
    });
    expect(context.label).toBe('Chrome · Windows');
    expect(context.userAgentSummary).toBe('Chrome · Windows');
    expect(context.ipSummary).toBe('203.0.*.*');
    expect(context.ipHash.length).toBeGreaterThan(20);
    expect(JSON.stringify(context)).not.toContain('203.0.113.42');
    expect(JSON.stringify(context)).not.toContain('Mozilla/5.0');
    expect(parsePairPcContext(context)).toEqual({
      label: 'Chrome · Windows',
      userAgentSummary: 'Chrome · Windows',
      ipSummary: '203.0.*.*',
      requestedAt: '2026-11-22T00:00:00.000Z',
    });
  });

  it('UA 缺失/损坏时给出安全默认值', () => {
    expect(summarizeUserAgent(undefined)).toBe('未知设备');
    expect(parsePairPcContext(null)).toMatchObject({ label: '未知设备', ipSummary: null });
  });
});
