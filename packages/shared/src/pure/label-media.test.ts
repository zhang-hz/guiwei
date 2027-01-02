/**
 * 标签介质尺寸换算与校准指引单元测试（纯函数）。
 *
 * 覆盖：标称 mm 舍入、校准修正派生、±10% 边界、无 -0 输出；确保服务端校验与前端指引共用
 * 同一换算规则。
 */
import { describe, expect, it } from 'vitest';

import { DOTS_PER_MM, calibratedMmFromDots, nominalMmFromDots, printGuideMm } from './label-media.js';

describe('标签介质尺寸换算', () => {
  it('标称 mm：dots/8 保留 1 位小数', () => {
    expect(DOTS_PER_MM).toBe(8);
    expect(nominalMmFromDots(480)).toBe(60);
    expect(nominalMmFromDots(320)).toBe(40);
    expect(nominalMmFromDots(212)).toBe(26.5);
    expect(nominalMmFromDots(236)).toBe(29.5);
  });

  it('校准后 mm = 标称 × (1 + permille/1000)，1 位小数', () => {
    expect(calibratedMmFromDots(480, 0)).toBe(60);
    expect(calibratedMmFromDots(480, 50)).toBe(63);
    expect(calibratedMmFromDots(480, -25)).toBe(58.5);
    expect(calibratedMmFromDots(320, 10)).toBe(40.4);
    expect(calibratedMmFromDots(360, -50)).toBe(42.8);
  });

  it('±10% 边界仍返回 1 位小数且不出现 -0', () => {
    expect(calibratedMmFromDots(480, 100)).toBe(66);
    expect(calibratedMmFromDots(480, -100)).toBe(54);
    expect(calibratedMmFromDots(320, -1)).toBe(40);
    expect(Object.is(calibratedMmFromDots(320, -0), -0)).toBe(false);
  });

  it('printGuideMm 组合宽高', () => {
    expect(printGuideMm({ widthDots: 480, heightDots: 320 }, {
      widthCorrectionPermille: 50,
      heightCorrectionPermille: -20,
    })).toEqual({ widthMm: 63, heightMm: 39.2 });
  });
});
