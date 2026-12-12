/**
 * 容量估算测试：默认容量、物品/容器占用、引用组成与「只展示」语义。
 *
 * 覆盖：PT-CAP-01 纯函数部分（used ≥ 0、over = max(0, used - capacity)、displayOnly 恒真）。
 * 权威：placement-and-capacity §6；ADR-131；不变量 INV-CAP-1/2。
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import {
  capacityOf,
  cellCapacity,
  containerCapacity,
  containerUnits,
  CONTAINER_CAPACITY_DEFAULTS,
  CONTAINER_OCCUPANCY_UNITS,
  itemUnits,
  ITEM_UNIT_CAP,
  usedUnitsOf,
} from './capacity.js';
import { arbitraryContainerKind } from './__fixtures__/generators.js';

describe('itemUnits', () => {
  it('按每 3 件折算 1 件位、向上取整、封顶 4', () => {
    expect(itemUnits({ quantity: 1 })).toBe(1);
    expect(itemUnits({ quantity: 3 })).toBe(1);
    expect(itemUnits({ quantity: 4 })).toBe(2);
    expect(itemUnits({ quantity: 6 })).toBe(2);
    expect(itemUnits({ quantity: 7 })).toBe(3);
    expect(itemUnits({ quantity: 12 })).toBe(4);
    expect(itemUnits({ quantity: 999 })).toBe(ITEM_UNIT_CAP);
  });
});

describe('containerUnits / 默认容量', () => {
  it('顶层容器占位按类型固定', () => {
    expect(containerUnits({ kind: 'divider' })).toBe(1);
    expect(containerUnits({ kind: 'basket' })).toBe(1.5);
    expect(containerUnits({ kind: 'box' })).toBe(2);
    expect(containerUnits({ kind: 'stack' })).toBe(2);
    expect(CONTAINER_OCCUPANCY_UNITS).toEqual({ divider: 1, basket: 1.5, box: 2, stack: 2 });
  });

  it('容器默认容量与覆盖值', () => {
    expect(containerCapacity('divider')).toBe(4);
    expect(containerCapacity('basket')).toBe(6);
    expect(containerCapacity('box')).toBe(8);
    expect(containerCapacity('stack')).toBe(10);
    expect(containerCapacity('box', 12)).toBe(12);
    expect(containerCapacity('box', 0)).toBe(CONTAINER_CAPACITY_DEFAULTS.box);
    expect(containerCapacity('box', null)).toBe(CONTAINER_CAPACITY_DEFAULTS.box);
  });

  it('格位默认容量与覆盖值', () => {
    expect(cellCapacity('shelf')).toBe(6);
    expect(cellCapacity('drawer')).toBe(8);
    expect(cellCapacity('hanging')).toBe(4);
    expect(cellCapacity('shelf', 10)).toBe(10);
    expect(cellCapacity('shelf', 0)).toBe(6);
  });
});

describe('usedUnitsOf / capacityOf', () => {
  it('格位占用 = 直接物品 + 顶层容器', () => {
    const used = usedUnitsOf({
      target: { kind: 'cell', cellKind: 'shelf' },
      directItems: [{ quantity: 1 }, { quantity: 4 }],
      childContainers: [{ kind: 'box' }, { kind: 'divider' }],
    });
    expect(used).toBe(1 + 2 + 2 + 1);
  });

  it('容器占用 = 直接物品 + 子容器', () => {
    const used = usedUnitsOf({
      target: { kind: 'container', containerKind: 'box' },
      directItems: [{ quantity: 6 }],
      childContainers: [{ kind: 'basket' }],
    });
    expect(used).toBe(2 + 1.5);
  });

  it('超出容量只表达 over，不抛错也不拒绝', () => {
    const capacity = capacityOf({
      target: { kind: 'cell', cellKind: 'shelf', capacityOverride: 4 },
      directItems: [{ quantity: 12 }],
      childContainers: [{ kind: 'box' }],
    });
    expect(capacity).toEqual({ usedPoints: 6, capacityPoints: 4, over: 2, displayOnly: true });
  });

  it('未超出时 over 归零', () => {
    const capacity = capacityOf({
      target: { kind: 'container', containerKind: 'stack' },
      directItems: [{ quantity: 3 }],
      childContainers: [],
    });
    expect(capacity.over).toBe(0);
  });

  it('件位最多 1 位小数', () => {
    const capacity = capacityOf({
      target: { kind: 'cell', cellKind: 'shelf' },
      directItems: [],
      childContainers: [{ kind: 'basket' }, { kind: 'basket' }, { kind: 'basket' }],
    });
    expect(capacity.usedPoints).toBe(4.5);
  });

  it('PT-CAP-01：used ≥ 0；over = max(0, used - capacity)；displayOnly 恒真', () => {
    fc.assert(
      fc.property(
        fc.array(fc.integer({ min: 1, max: 999 }), { maxLength: 10 }),
        fc.array(arbitraryContainerKind, { maxLength: 6 }),
        fc.integer({ min: 0, max: 20 }),
        (quantities, kinds, override) => {
          const capacity = capacityOf({
            target: { kind: 'cell', cellKind: 'shelf', capacityOverride: override },
            directItems: quantities.map((quantity) => ({ quantity })),
            childContainers: kinds.map((kind) => ({ kind })),
          });
          expect(capacity.usedPoints).toBeGreaterThanOrEqual(0);
          expect(capacity.displayOnly).toBe(true);
          expect(capacity.over).toBe(
            Math.max(
              0,
              Math.round((capacity.usedPoints - capacity.capacityPoints) * 10) / 10,
            ),
          );
          expect(capacity.capacityPoints).toBeGreaterThan(0);
        },
      ),
      { numRuns: 40 },
    );
  });
});
