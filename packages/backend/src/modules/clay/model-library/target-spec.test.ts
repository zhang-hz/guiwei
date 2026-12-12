/**
 * 生产规格（`model_targets.spec`）契约单元测试：形状/范围/缺省归一与 422 映射。
 *
 * 覆盖：合法 create/instruction 规格归一；未知字段、非法颜色/尺寸/seed、instruction 缺要求被拒绝。
 * 边界：纯函数，不访问数据库/内容链。
 */
import { describe, expect, it } from 'vitest';

import { normalizeModelTargetSpec, MODEL_TARGET_SPEC_DEFAULTS } from './target-spec.js';

describe('normalizeModelTargetSpec', () => {
  it('create 规格补齐缺省值并复制数组', () => {
    const spec = normalizeModelTargetSpec({
      mode: 'create',
      referenceFileIds: ['11111111-1111-4111-8111-111111111111'],
      shapeHints: ['box'],
    });
    expect(spec.mode).toBe('create');
    expect(spec.color).toBe(MODEL_TARGET_SPEC_DEFAULTS.color);
    expect(spec.dimsCm).toEqual([20, 20, 20]);
    expect(spec.seed).toBe(1);
    expect(spec.instruction).toBeNull();
    expect(spec.referenceFileIds).toHaveLength(1);
  });

  it('instruction 规格要求 instruction 且颜色归一为小写', () => {
    const spec = normalizeModelTargetSpec({
      mode: 'instruction',
      instruction: '  把高度增加 20%  ',
      color: '#AABBCC',
      dimsCm: [9, 9, 10.5],
      seed: 7,
    });
    expect(spec.instruction).toBe('把高度增加 20%');
    expect(spec.color).toBe('#aabbcc');
    expect(spec.dimsCm).toEqual([9, 9, 10.5]);
    expect(spec.seed).toBe(7);
  });

  it('instruction 模式缺少 instruction 返回 422 VALIDATION_FAILED', () => {
    expect(() => normalizeModelTargetSpec({ mode: 'instruction' })).toThrowError(/VALIDATION_FAILED/);
  });

  it('未知字段/非法颜色/非法尺寸/非法 seed 显式拒绝', () => {
    expect(() => normalizeModelTargetSpec({ mode: 'create', unknown: 1 })).toThrowError(
      /VALIDATION_FAILED/,
    );
    expect(() => normalizeModelTargetSpec({ mode: 'create', color: 'red' })).toThrowError(
      /VALIDATION_FAILED/,
    );
    expect(() => normalizeModelTargetSpec({ mode: 'create', dimsCm: [0, 1, 1] })).toThrowError(
      /VALIDATION_FAILED/,
    );
    expect(() => normalizeModelTargetSpec({ mode: 'create', seed: -1 })).toThrowError(
      /VALIDATION_FAILED/,
    );
    expect(() => normalizeModelTargetSpec({ mode: 'create', referenceFileIds: Array(5).fill('x') })).toThrowError(
      /VALIDATION_FAILED/,
    );
  });
});
