/**
 * 会话设备标签与 Passkey 展示名映射的单元测试（不连数据库）。
 *
 * 覆盖：新会话只写 UA 摘要、历史原始 UA 不直出、设备类型归一、
 * Passkey 未命名时用认证器类型描述兜底（禁止「未命名设备」标题）。
 */
import { describe, expect, it } from 'vitest';

import { describeSessionDevice, newSessionDeviceLabel } from './device-label.js';
import { passkeyDisplayName, passkeyTypeLabel, toPasskeySummary } from './passkey-summary.js';
import type { PasskeySummaryRow } from './repository-auth.js';

const WINDOWS_CHROME =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const IPHONE_SAFARI =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';

function passkeyRow(overrides: Partial<PasskeySummaryRow> = {}): PasskeySummaryRow {
  return {
    id: 'pk-1',
    device_name: null,
    label: null,
    created_via: 'device_add',
    created_at: new Date('2026-01-02T03:04:05.000Z'),
    last_used_at: null,
    transports: ['internal'],
    backup_eligible: false,
    ...overrides,
  };
}

describe('会话设备标签', () => {
  it('新会话只写入 UA 摘要，缺失 UA 写入 null', () => {
    expect(newSessionDeviceLabel(WINDOWS_CHROME)).toBe('Chrome · Windows');
    expect(newSessionDeviceLabel(IPHONE_SAFARI)).toBe('Safari · iOS');
    expect(newSessionDeviceLabel(undefined)).toBeNull();
    expect(newSessionDeviceLabel('  ')).toBeNull();
  });

  it('历史会话的原始 UA 标签被摘要替换，不直出 Mozilla', () => {
    const device = describeSessionDevice({ deviceLabel: WINDOWS_CHROME.slice(0, 120) });
    expect(device.deviceName).toBe('Chrome · Windows');
    expect(device.deviceKind).toBe('desktop');
    expect(device.deviceName).not.toContain('Mozilla');
  });

  it('友好标签优先；完全无法识别时给面向用户的失败文案', () => {
    expect(
      describeSessionDevice({ deviceLabel: '公司的 Windows', userAgent: WINDOWS_CHROME }),
    ).toEqual({ deviceName: '公司的 Windows', deviceKind: 'desktop' });
    expect(describeSessionDevice({})).toEqual({
      deviceName: '无法识别的设备（较早登录）',
      deviceKind: 'unknown',
    });
  });
});

describe('Passkey 展示名回退链', () => {
  it('用户标签 > 认证器默认名 > 类型描述', () => {
    expect(passkeyDisplayName('书房的钥匙', 'Chrome', ['internal'])).toBe('书房的钥匙');
    expect(passkeyDisplayName(null, 'Chrome', ['usb'])).toBe('Chrome');
    expect(passkeyDisplayName(null, null, ['usb'])).toBe('USB 安全密钥');
    expect(passkeyDisplayName('  ', '  ', ['internal'])).toBe('本机 Passkey（面容或指纹）');
    expect(passkeyDisplayName(null, null, [])).toBe('这台设备的 Passkey');
  });

  it('类型描述不使用原始 transport 枚举值', () => {
    for (const transports of [['usb'], ['nfc'], ['ble'], ['internal'], ['hybrid'], []]) {
      const label = passkeyTypeLabel(transports);
      expect(label).not.toMatch(/^(usb|nfc|ble|internal|hybrid)$/u);
      expect(label.length).toBeGreaterThan(0);
    }
  });

  it('不会返回「未命名设备」作为标题，且保留可命名信号', () => {
    const summary = toPasskeySummary(passkeyRow());
    expect(summary.deviceName).toBe('本机 Passkey（面容或指纹）');
    expect(summary.label).toBeNull();
    expect(summary.deviceName).not.toBe('未命名设备');
  });

  it('已命名凭据映射 label/createdVia/lastUsedAt', () => {
    const summary = toPasskeySummary(
      passkeyRow({
        label: '办公室电脑',
        created_via: 'registration',
        last_used_at: new Date('2026-01-03T00:00:00.000Z'),
        transports: ['usb'],
        backup_eligible: true,
      }),
    );
    expect(summary).toMatchObject({
      id: 'pk-1',
      deviceName: '办公室电脑',
      label: '办公室电脑',
      createdVia: 'registration',
      lastUsedAt: '2026-01-03T00:00:00.000Z',
      transports: ['usb'],
      backupEligible: true,
    });
  });
});
