/**
 * User-Agent 摘要与设备名回退链的纯函数测试。
 *
 * 覆盖：浏览器/系统摘要、手机/平板/桌面分类、原始 UA 拒绝、旧会话回退文案。
 */
import { describe, expect, it } from 'vitest';

import {
  UNRECOGNIZED_DEVICE_NAME,
  deviceKindOfLabel,
  deviceKindOfUserAgent,
  looksLikeRawUserAgent,
  sessionDeviceKind,
  sessionDeviceName,
  summarizeUserAgent,
} from './user-agent.js';

const IPHONE_SAFARI =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
const IPAD_SAFARI =
  'Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
const WINDOWS_CHROME =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const MAC_SAFARI =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.6 Safari/605.1.15';
const ANDROID_PHONE =
  'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';

describe('User-Agent 摘要', () => {
  it('输出「浏览器 · 系统」并区分 iPhone/iPad/桌面', () => {
    expect(summarizeUserAgent(IPHONE_SAFARI)).toBe('Safari · iOS');
    expect(summarizeUserAgent(IPAD_SAFARI)).toBe('Safari · iPadOS');
    expect(summarizeUserAgent(WINDOWS_CHROME)).toBe('Chrome · Windows');
    expect(summarizeUserAgent(MAC_SAFARI)).toBe('Safari · macOS');
    expect(summarizeUserAgent(ANDROID_PHONE)).toBe('Chrome · Android');
  });

  it('缺失 UA 返回稳定默认值', () => {
    expect(summarizeUserAgent(undefined)).toBe('未知设备');
    expect(summarizeUserAgent(null)).toBe('未知设备');
    expect(summarizeUserAgent('   ')).toBe('未知设备');
  });

  it('设备类型分四档，iPad 不当成桌面', () => {
    expect(deviceKindOfUserAgent(IPHONE_SAFARI)).toBe('phone');
    expect(deviceKindOfUserAgent(ANDROID_PHONE)).toBe('phone');
    expect(deviceKindOfUserAgent(IPAD_SAFARI)).toBe('tablet');
    expect(deviceKindOfUserAgent(WINDOWS_CHROME)).toBe('desktop');
    expect(deviceKindOfUserAgent(MAC_SAFARI)).toBe('desktop');
    expect(deviceKindOfUserAgent(undefined)).toBe('unknown');
    expect(deviceKindOfLabel('书房的 Windows')).toBe('desktop');
    expect(deviceKindOfLabel('我的手机')).toBe('phone');
    expect(deviceKindOfLabel('')).toBe('unknown');
  });

  it('识别原始 UA，供展示层拒绝直出', () => {
    expect(looksLikeRawUserAgent(WINDOWS_CHROME)).toBe(true);
    expect(looksLikeRawUserAgent('Chrome · Windows')).toBe(false);
    expect(looksLikeRawUserAgent(null)).toBe(false);
  });
});

describe('会话设备名回退链', () => {
  it('服务端友好名优先，且拒绝把原始 UA 当名字', () => {
    expect(sessionDeviceName({ deviceName: '书房的电脑', userAgent: WINDOWS_CHROME })).toBe(
      '书房的电脑',
    );
    expect(sessionDeviceName({ deviceName: WINDOWS_CHROME, userAgent: WINDOWS_CHROME })).toBe(
      'Chrome · Windows',
    );
  });

  it('旧会话的 deviceLabel 可能是原始 UA：不直出，改走 UA 摘要', () => {
    expect(sessionDeviceName({ deviceLabel: WINDOWS_CHROME.slice(0, 120) })).toBe(
      'Chrome · Windows',
    );
    expect(sessionDeviceName({ deviceLabel: '公司的 MacBook' })).toBe('公司的 MacBook');
  });

  it('无任何可识别信息时给面向用户的失败文案', () => {
    expect(sessionDeviceName({})).toBe(UNRECOGNIZED_DEVICE_NAME);
    expect(sessionDeviceName({ userAgent: 'unknown-agent/1.0' })).toBe('浏览器 · 未知系统');
  });

  it('设备类型优先取 UA，其次从展示名推断', () => {
    expect(sessionDeviceKind({ userAgent: IPHONE_SAFARI })).toBe('phone');
    expect(sessionDeviceKind({ deviceName: '我的 iPad' })).toBe('tablet');
    expect(sessionDeviceKind({})).toBe('unknown');
  });
});
