/**
 * 叠放布局测试：坐标清洗、硬约束校验、归一化与预设生成。
 *
 * 覆盖：PT-LAYOUT-01（层宽度归一、中心点单调）、PT-LAYOUT-02（归一化幂等）、预设数量不足/超出警告。
 * 权威：placement-and-capacity §5；不变量 INV-CONT-2。
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import {
  buildStackPreset,
  layoutContainerStack,
  resolveStackPlacement,
  STACK_LAYOUT_LIMITS,
  validateStackPlacement,
  type StackContainerInput,
} from './layout.js';
import { arbitraryStackContainers } from './__fixtures__/generators.js';

/** 构造带 placement 的容器输入。 */
function container(
  id: string,
  layer: number,
  column: number,
  units: number,
  extra: Partial<StackContainerInput> = {},
): StackContainerInput {
  return { id, placement: { layer, column, units }, ...extra };
}

describe('resolveStackPlacement', () => {
  it('清洗非法数值并保留 preset', () => {
    expect(
      resolveStackPlacement({
        id: 'a',
        placement: { layer: -3, column: 2.9, units: 9, preset: 'two_by_two' },
      }),
    ).toEqual({ layer: 0, column: 2, units: 4, preset: 'two_by_two' });
  });

  it('旧 stackIndex 映射为单列叠加', () => {
    expect(resolveStackPlacement({ id: 'legacy', stackIndex: 3 })).toEqual({
      layer: 3,
      column: 0,
      units: 1,
    });
    expect(resolveStackPlacement({ id: 'empty' })).toEqual({ layer: 0, column: 0, units: 1 });
    expect(resolveStackPlacement({ id: 'invalid', stackIndex: Number.NaN })).toEqual({
      layer: 0,
      column: 0,
      units: 1,
    });
  });
});

describe('validateStackPlacement', () => {
  it('合法层结构通过', () => {
    const result = validateStackPlacement([
      container('a', 0, 0, 1),
      container('b', 0, 1, 1),
      container('c', 1, 0, 2),
    ]);
    expect(result).toEqual({ ok: true, errors: [] });
  });

  it('层号有空洞被拒绝', () => {
    const result = validateStackPlacement([container('a', 0, 0, 1), container('b', 2, 0, 1)]);
    expect(result.ok).toBe(false);
    expect(result.errors[0]).toMatchObject({ code: 'PLACEMENT_INVALID', path: 'containers' });
  });

  it('units 越界与非整数被拒绝', () => {
    const result = validateStackPlacement([
      container('a', 0, 0, 0),
      { id: 'b', placement: { layer: 0, column: 1, units: 1.5 } },
      container('c', 0, 2, 5),
    ]);
    expect(result.ok).toBe(false);
    expect(result.errors.some((error) => error.path === 'containers[0].placement.units')).toBe(true);
    expect(result.errors.some((error) => error.path === 'containers[1].placement.units')).toBe(true);
    expect(result.errors.some((error) => error.path === 'containers[2].placement.units')).toBe(true);
  });

  it('同层列序重复被拒绝', () => {
    const result = validateStackPlacement([container('a', 0, 0, 1), container('b', 0, 0, 1)]);
    expect(result.ok).toBe(false);
    expect(result.errors.some((error) => error.message.includes('重复'))).toBe(true);
  });

  it('单层超过 8 个容器被拒绝', () => {
    const containers = Array.from({ length: 9 }, (_value, index) =>
      container(`c${index}`, 0, index, 1),
    );
    const result = validateStackPlacement(containers);
    expect(result.ok).toBe(false);
    expect(result.errors.some((error) => error.message.includes('超过上限'))).toBe(true);
  });
});

describe('layoutContainerStack', () => {
  it('空集合返回空布局', () => {
    expect(layoutContainerStack([])).toEqual({ slots: [], layerCount: 0 });
  });

  it('归一化坐标快照', () => {
    const layout = layoutContainerStack([
      container('b', 0, 1, 1),
      container('a', 0, 0, 1),
      container('c', 1, 0, 2),
    ]);
    expect(layout).toMatchSnapshot();
  });

  it('缺失 placement 的迁移数据按单列叠加处理', () => {
    const layout = layoutContainerStack([
      { id: 'a', stackIndex: 0 },
      { id: 'b', stackIndex: 1 },
    ]);
    expect(layout.layerCount).toBe(2);
    expect(layout.slots.map((slot) => slot.containerId)).toEqual(['a', 'b']);
    expect(layout.slots.every((slot) => slot.units === 1 && slot.widthRatio === 1)).toBe(true);
  });

  it('层高比例 = 0.86 / 层数', () => {
    const layout = layoutContainerStack([
      container('a', 0, 0, 1),
      container('b', 1, 0, 1),
      container('c', 2, 0, 1),
    ]);
    const expected = STACK_LAYOUT_LIMITS.usableHeightRatio / 3;
    expect(layout.slots.every((slot) => Math.abs(slot.layerHeightRatio - expected) < 1e-12)).toBe(
      true,
    );
  });

  it('PT-LAYOUT-01：每层宽度比例和为 1、中心点递增且落在 (0,1)', () => {
    fc.assert(
      fc.property(arbitraryStackContainers(), (containers) => {
        const layout = layoutContainerStack(containers);
        expect(layout.slots).toHaveLength(containers.length);

        const grouped = new Map<number, typeof layout.slots>();
        for (const slot of layout.slots) {
          const group = grouped.get(slot.layer) ?? [];
          grouped.set(slot.layer, [...group, slot]);
        }
        for (const slots of grouped.values()) {
          const widthSum = slots.reduce((sum, slot) => sum + slot.widthRatio, 0);
          expect(Math.abs(widthSum - 1)).toBeLessThan(1e-9);
          for (const slot of slots) {
            expect(slot.xRatio).toBeGreaterThan(0);
            expect(slot.xRatio).toBeLessThan(1);
          }
          for (let index = 1; index < slots.length; index += 1) {
            expect(slots[index]!.xRatio).toBeGreaterThan(slots[index - 1]!.xRatio);
          }
        }
      }),
      { numRuns: 30 },
    );
  });

  it('PT-LAYOUT-02：归一化幂等（再次归一化不改变结果）', () => {
    fc.assert(
      fc.property(arbitraryStackContainers(), (containers) => {
        const layout = layoutContainerStack(containers);
        const reprojected: StackContainerInput[] = layout.slots.map((slot) => ({
          id: slot.containerId,
          placement: { layer: slot.layer, column: slot.column, units: slot.units },
        }));
        const second = layoutContainerStack(reprojected);
        expect(second).toEqual(layout);
        expect(validateStackPlacement(reprojected).ok).toBe(true);
      }),
      { numRuns: 30 },
    );
  });
});

describe('buildStackPreset', () => {
  const containers = (count: number): StackContainerInput[] =>
    Array.from({ length: count }, (_value, index) => ({ id: `c${index}`, createdAt: null }));

  it('五种预设的生成结果快照', () => {
    expect(buildStackPreset(containers(3), 'side_by_side')).toMatchSnapshot();
    expect(buildStackPreset(containers(3), 'one_over_two')).toMatchSnapshot();
    expect(buildStackPreset(containers(3), 'two_over_one')).toMatchSnapshot();
    expect(buildStackPreset(containers(5), 'one_over_four')).toMatchSnapshot();
    expect(buildStackPreset(containers(4), 'two_by_two')).toMatchSnapshot();
  });

  it('预设结果通过叠放硬约束校验', () => {
    for (const preset of ['side_by_side', 'one_over_two', 'two_over_one', 'one_over_four', 'two_by_two'] as const) {
      const result = buildStackPreset(containers(4), preset);
      const placed = result.placements.map((entry) => ({
        id: entry.containerId,
        placement: entry.placement,
      }));
      expect(validateStackPlacement(placed).ok).toBe(true);
    }
  });

  it('数量不足时按现有数量生成并返回警告', () => {
    const result = buildStackPreset(containers(2), 'one_over_two');
    expect(result.placements).toHaveLength(2);
    expect(result.warnings[0]?.code).toBe('STACK_STABILITY');
    expect(result.warnings[0]?.message).toContain('不足以');
  });

  it('数量超出时多余容器并排放置并返回警告', () => {
    const result = buildStackPreset(containers(5), 'two_by_two');
    expect(result.placements).toHaveLength(5);
    expect(result.placements[4]?.placement).toMatchObject({ layer: 0, units: 1 });
    expect(result.warnings[0]?.message).toContain('超出预设');
  });

  it('空容器集合返回空结果', () => {
    expect(buildStackPreset([], 'two_by_two')).toEqual({ placements: [], warnings: [] });
  });
});
