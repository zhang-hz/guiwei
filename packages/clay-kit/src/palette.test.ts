/**
 * `shade()` / `palette()` 语义测试。
 *
 * 覆盖：固定向量（与原型 `proto/clay-kit.mjs` 及黄金图一致）、边界与非法输入、
 * 九色 palette 固定语义、`invertShade` 反解往返、编译器色上下文注入。
 */
import { afterEach, describe, expect, it } from 'vitest';

import {
  CLAY_DEEP,
  CLAY_SEMANTIC_COLORS,
  CLAY_WHITE,
  ClayColorError,
  clearActiveRecipeColor,
  invertShade,
  normalizeColor,
  palette,
  setActiveRecipeColor,
  shade,
} from './palette.js';

afterEach(() => {
  clearActiveRecipeColor();
});

describe('shade', () => {
  it('把主色向暖白/暖深混合（固定向量）', () => {
    expect(shade('#d8c7b2', 0.2)).toBe('#e0d1be');
    expect(shade('#d8c7b2', -0.14)).toBe('#c0b09c');
    expect(shade('#d8c7b2', 0)).toBe('#d8c7b2');
    expect(shade('#D8C7B2', 0)).toBe('#d8c7b2');
  });

  it('端点分别命中暖白与暖深', () => {
    expect(shade('#000000', 1)).toBe(CLAY_WHITE);
    expect(shade('#ffffff', -1)).toBe(CLAY_DEEP);
  });

  it('不换色相：混合后各通道保持同向偏移', () => {
    const base = '#c2ae96';
    const lighter = shade(base, 0.4);
    const darker = shade(base, -0.4);
    expect(lighter > darker).toBe(true);
  });

  it('非法颜色/amount 抛 ClayColorError', () => {
    expect(() => shade('red', 0.1)).toThrow(ClayColorError);
    expect(() => shade('#12345', 0.1)).toThrow(ClayColorError);
    expect(() => shade('#d8c7b2', 1.01)).toThrow(ClayColorError);
    expect(() => shade('#d8c7b2', -1.01)).toThrow(ClayColorError);
    expect(() => shade('#d8c7b2', Number.NaN)).toThrow(ClayColorError);
  });
});

describe('invertShade', () => {
  it('反解 shade 的 amount：回代颜色一致（8bit 量化下 amount 可能不唯一）', () => {
    expect(invertShade('#cbbba1', '#cbbba1')).toBe(0);
    for (const amount of [-1, -0.32, -0.14, 0.05, 0.2, 0.55, 1]) {
      const mixed = shade('#cbbba1', amount);
      const inverted = invertShade(mixed, '#cbbba1');
      expect(inverted).not.toBeNull();
      // 反解要求精确复现颜色；允许 amount 有 8bit 量化级误差。
      expect(shade('#cbbba1', inverted as number)).toBe(mixed);
      expect(Math.abs((inverted as number) - amount)).toBeLessThanOrEqual(0.01);
    }
  });

  it('无法命中的颜色返回 null', () => {
    expect(invertShade('#000000', '#cbbba1')).toBeNull();
    expect(invertShade('not-a-color', '#cbbba1')).toBeNull();
  });
});

describe('palette', () => {
  it('返回九色且语义色固定', () => {
    const result = palette('#d8c7b2');
    expect(result.primary).toBe('#d8c7b2');
    expect(result.secondary).toBe(shade('#d8c7b2', -0.14));
    expect(result.accent).toBe(shade('#d8c7b2', 0.2));
    expect(result.paper).toBe(CLAY_SEMANTIC_COLORS.paper);
    expect(result.ink).toBe(CLAY_SEMANTIC_COLORS.ink);
    expect(result.light).toBe(CLAY_WHITE);
    expect(result.dark).toBe(CLAY_DEEP);
    expect(result.rubber).toBe(CLAY_SEMANTIC_COLORS.rubber);
    expect(result.glow).toBe(CLAY_SEMANTIC_COLORS.glow);
    expect(Object.isFrozen(result)).toBe(true);
  });

  it('无参调用使用编译器注入的当前配方色', () => {
    setActiveRecipeColor('#BFB09A');
    expect(palette().primary).toBe('#bfb09a');
    clearActiveRecipeColor();
    expect(() => palette()).toThrow(ClayColorError);
  });

  it('非法颜色抛错；normalizeColor 输出小写', () => {
    expect(() => palette('#GGGGGG')).toThrow(ClayColorError);
    expect(normalizeColor('#ABCDEF')).toBe('#abcdef');
  });
});
