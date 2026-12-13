/**
 * 柜体结构 schema 测试。
 *
 * 覆盖：schema 默认值、尺寸小数位、结构标识、id 规则与语义校验入口。
 * 权威：data-and-api §7.4；placement-and-capacity §4.2。
 */
import { describe, expect, it } from 'vitest';

import {
  CABINET_STRUCTURE_ID_PATTERN,
  CABINET_STRUCTURE_LIMITS,
  CABINET_STRUCTURE_SCHEMA,
  CabinetDoors,
  CabinetStructure,
  CabinetStructureShape,
  validateStructure,
} from './cabinet-structure.js';
import { GOLDEN_STRUCTURES } from '../pure/__fixtures__/golden-structures.js';

/** 黄金衣柜结构的可变更副本。 */
function wardrobeInput(): Record<string, unknown> {
  return JSON.parse(JSON.stringify(GOLDEN_STRUCTURES[0]!.structure)) as Record<string, unknown>;
}

describe('常量', () => {
  it('结构标识与限制与权威文档一致', () => {
    expect(CABINET_STRUCTURE_SCHEMA).toBe('guiwei.cabinet/2');
    expect(CABINET_STRUCTURE_ID_PATTERN.test('s0')).toBe(true);
    expect(CABINET_STRUCTURE_ID_PATTERN.test('left_2-a')).toBe(true);
    expect(CABINET_STRUCTURE_ID_PATTERN.test('S0')).toBe(false);
    expect(CABINET_STRUCTURE_LIMITS.totalRows).toBe(20);
    expect(CABINET_STRUCTURE_LIMITS.sections).toEqual({ min: 1, max: 4 });
    expect(CABINET_STRUCTURE_LIMITS.ratioTolerance).toBe(0.001);
  });
});

describe('CabinetStructure 解析', () => {
  it('黄金结构可解析并补齐默认值', () => {
    const input = wardrobeInput();
    delete (input as { options?: unknown }).options;
    const parsed = CabinetStructure.parse(input);
    expect(parsed.options).toEqual({ showBackPanel: true, skirtingCm: 0 });
    const doors = input.doors as Record<string, unknown>;
    delete doors.handle;
    expect(CabinetStructure.parse(input).doors.handle).toBe('edge');
  });

  it('基础形状 schema 保留 .shape 供域 DTO 复用', () => {
    expect(CabinetStructureShape.shape.template).toBeDefined();
    expect(CabinetDoors.parse({ type: 'none', count: 1 }).handle).toBe('edge');
  });

  it('未知字段被剥离（结构 JSONB 允许扩展字段）', () => {
    const parsed = CabinetStructure.parse({ ...wardrobeInput(), futureField: true });
    expect(parsed).not.toHaveProperty('futureField');
  });

  it('尺寸必须最多 1 位小数', () => {
    const oneDecimal = wardrobeInput();
    const dims = oneDecimal.dimsCm as { w: number; h: number; d: number };
    dims.w = 180.5;
    expect(CabinetStructure.safeParse(oneDecimal).success).toBe(true);

    const twoDecimals = wardrobeInput();
    const badDims = twoDecimals.dimsCm as { w: number; h: number; d: number };
    badDims.w = 180.55;
    expect(CabinetStructure.safeParse(twoDecimals).success).toBe(false);
  });

  it('validateStructure 返回字段级错误（可映射 422 STRUCTURE_INVALID）', () => {
    const input = wardrobeInput();
    (input.sections as { widthRatio: number }[])[0]!.widthRatio = 0.4;
    const result = validateStructure(input);
    expect(result.ok).toBe(false);
    expect(result.errors[0]?.path).toBe('sections');
    expect(result.stats.sections).toBe(1);
  });
});
