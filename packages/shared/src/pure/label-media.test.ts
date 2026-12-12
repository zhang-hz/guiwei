/**
 * 标签介质尺寸换算与校准指引单元测试（纯函数）。
 *
 * 覆盖：标称 mm 舍入、校准修正派生、±10% 边界、无 -0 输出；确保服务端校验与前端指引共用
 * 同一换算规则（AC24）。
 */
import { describe, expect, it } from 'vitest';

import { DOTS_PER_MM, calibratedMmFromDots, nominalMmFromDots, printGuideMm } from './label-media.js';

describe('标签介质尺寸换算（AC24）', () => {
  it('标称 mm：dots/8 保留 1 位小数', () => {
    expect(DOTS_PER_MM).toBe(8);
    expect(nominalMmFromDots(320)).toBe(40);
    expect(nominalMmFromDots(240)).toBe(30);
    expect(nominalMmFromDots(212)).toBe(26.5);
    expect(nominalMmFromDots(236)).toBe(29.5);
  });

  it('校准后 mm = 标称 × (1 + permille/1000)，1 位小数', () => {
    expect(calibratedMmFromDots(320, 0)).toBe(40);
    expect(calibratedMmFromDots(320, 50)).toBe(42);
    expect(calibratedMmFromDots(320, -25)).toBe(39);
    expect(calibratedMmFromDots(240, 10)).toBe(30.3);
    expect(calibratedMmFromDots(360, -50)).toBe(42.8);
  });

  it('±10% 边界仍返回 1 位小数且不出现 -0', () => {
    expect(calibratedMmFromDots(320, 100)).toBe(44);
    expect(calibratedMmFromDots(320, -100)).toBe(36);
    expect(calibratedMmFromDots(240, -1)).toBe(30);
    expect(Object.is(calibratedMmFromDots(240, -0), -0)).toBe(false);
  });

  it('printGuideMm 组合宽高', () => {
    expect(printGuideMm({ widthDots: 320, heightDots: 240 }, {
      widthCorrectionPermille: 50,
      heightCorrectionPermille: -20,
    })).toEqual({ widthMm: 42, heightMm: 29.4 });
  });
});
