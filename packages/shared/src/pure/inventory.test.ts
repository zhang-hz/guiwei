/**
 * 库存派生与不变量测试。
 *
 * 覆盖：低库存阈值、临期/过期派生（PT-INV 纯函数部分）、FEFO 排序与分配（PT-INV-03）、
 * 计量链换算与库存不变量校验（INV-STOCK-1/5/7）。
 * 权威：inventory-and-catalog §3.3–§3.5、§4、§5.5、§6；data-and-api §7.7。
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import type { UnitChain } from '../schemas/common.js';
import {
  allocateFefo,
  convertUnits,
  daysBetweenDateOnly,
  DEFAULT_EXPIRING_WARN_DAYS,
  DEFAULT_LOW_RATIO,
  deriveExpiryState,
  deriveItemExpiry,
  effectiveLowThreshold,
  sortLotsFefo,
  stockState,
  unitFactor,
  validateInventoryState,
  validateUnitChain,
  type InventoryLot,
} from './inventory.js';
import { arbitraryLots } from './__fixtures__/generators.js';

/** 标准三层计量链：1 箱 = 24 包 = 2400 抽。 */
const chain: UnitChain = {
  outer: '箱',
  inner: '包',
  base: '抽',
  perOuter: 24,
  perInner: 100,
  level: 'outer',
};

/** 今天（家庭时区自然日），用于到期派生用例。 */
const TODAY = '2026-11-09';

describe('effectiveLowThreshold', () => {
  it('默认按 25% 派生且至少为 1', () => {
    expect(DEFAULT_LOW_RATIO).toBe(0.25);
    expect(effectiveLowThreshold(24)).toBe(6);
    expect(effectiveLowThreshold(2)).toBe(1);
    expect(effectiveLowThreshold(0)).toBe(1);
  });

  it('物品级阈值覆盖优先', () => {
    expect(effectiveLowThreshold(24, 3)).toBe(3);
    expect(effectiveLowThreshold(24, 0)).toBe(0);
  });

  it('家庭比例参数生效并夹在 0–1', () => {
    expect(effectiveLowThreshold(100, null, 0.3)).toBe(30);
    expect(effectiveLowThreshold(100, undefined, 2)).toBe(100);
    expect(effectiveLowThreshold(100, null, -1)).toBe(1);
  });
});

describe('日期与到期派生', () => {
  it('自然日差值跨闰年正确', () => {
    expect(daysBetweenDateOnly('2024-02-28', '2024-03-01')).toBe(2);
    expect(daysBetweenDateOnly('2026-11-09', '2026-11-09')).toBe(0);
    expect(daysBetweenDateOnly('2026-11-09', '2026-11-08')).toBe(-1);
    expect(daysBetweenDateOnly('bad', '2026-11-09')).toBeNull();
    expect(daysBetweenDateOnly('2026-02-30', '2026-03-01')).toBeNull();
  });

  it('deriveExpiryState 边界：今天 = expiring，窗口边界 = ok', () => {
    expect(DEFAULT_EXPIRING_WARN_DAYS).toBe(30);
    expect(deriveExpiryState({ expiresAt: null, today: TODAY })).toBe('no_expiry');
    expect(deriveExpiryState({ expiresAt: '2026-11-08', today: TODAY })).toBe('expired');
    expect(deriveExpiryState({ expiresAt: TODAY, today: TODAY })).toBe('expiring');
    expect(deriveExpiryState({ expiresAt: '2026-12-08', today: TODAY })).toBe('expiring');
    expect(deriveExpiryState({ expiresAt: '2026-12-09', today: TODAY })).toBe('ok');
    expect(
      deriveExpiryState({ expiresAt: '2026-11-20', today: TODAY, warnDays: 7 }),
    ).toBe('ok');
    // 窗口 0 = 不启用临期提醒：未来到期不进入 expiring，已过期仍按 expired。
    expect(deriveExpiryState({ expiresAt: TODAY, today: TODAY, warnDays: 0 })).toBe('ok');
    expect(deriveExpiryState({ expiresAt: '2026-12-08', today: TODAY, warnDays: 0 })).toBe('ok');
    expect(deriveExpiryState({ expiresAt: '2026-11-08', today: TODAY, warnDays: 0 })).toBe('expired');
  });
});

describe('deriveItemExpiry', () => {
  it('有批次有效期时只看批次（最严重项）', () => {
    const result = deriveItemExpiry({
      lots: [
        { id: 'a', quantity: 2, expiresAt: '2027-06-01' },
        { id: 'b', quantity: 1, expiresAt: '2026-11-15' },
      ],
      itemExpiresAt: '2026-01-01',
      today: TODAY,
    });
    expect(result).toEqual({ state: 'expiring', expiresAt: '2026-11-15', daysUntilExpiry: 6, source: 'lots' });
  });

  it('批次全部无有效期时不回退物品有效期', () => {
    expect(
      deriveItemExpiry({
        lots: [{ id: 'a', quantity: 1, expiresAt: null }],
        itemExpiresAt: '2026-11-10',
        today: TODAY,
      }),
    ).toEqual({ state: 'no_expiry', expiresAt: null, daysUntilExpiry: null, source: 'lots' });
  });

  it('无批次时回退物品有效期', () => {
    expect(
      deriveItemExpiry({ lots: [], itemExpiresAt: '2026-11-20', today: TODAY }),
    ).toEqual({ state: 'expiring', expiresAt: '2026-11-20', daysUntilExpiry: 11, source: 'item' });
  });

  it('无批次且无物品有效期时来源为 none', () => {
    expect(deriveItemExpiry({ lots: [], today: TODAY })).toEqual({
      state: 'no_expiry',
      expiresAt: null,
      daysUntilExpiry: null,
      source: 'none',
    });
  });

  it('数量为 0 的批次不参与派生', () => {
    expect(
      deriveItemExpiry({
        lots: [{ id: 'a', quantity: 0, expiresAt: '2026-11-08' }],
        today: TODAY,
      }),
    ).toEqual({ state: 'no_expiry', expiresAt: null, daysUntilExpiry: null, source: 'none' });
  });
});

describe('stockState', () => {
  it('低库存与到期组合派生', () => {
    const state = stockState({
      inventory: { total: 24, remaining: 5, unit: '包' },
      lots: [{ id: 'a', quantity: 5, expiresAt: '2026-11-15' }],
      today: TODAY,
    });
    expect(state.low).toBe(true);
    expect(state.threshold).toBe(6);
    expect(state.remaining).toBe(5);
    expect(state.expiry).toBe('expiring');
    expect(state.expiring).toBe(true);
    expect(state.expired).toBe(false);
    expect(state.expirySource).toBe('lots');
  });

  it('无库存记录时低库存恒为 false，但有效期仍派生', () => {
    const state = stockState({
      inventory: null,
      lots: [],
      itemExpiresAt: '2026-11-01',
      today: TODAY,
    });
    expect(state.low).toBe(false);
    expect(state.threshold).toBeNull();
    expect(state.remaining).toBeNull();
    expect(state.expired).toBe(true);
    expect(state.daysUntilExpiry).toBe(-8);
  });

  it('物品级阈值覆盖与家庭比例参数生效', () => {
    const state = stockState({
      inventory: { total: 10, remaining: 3, unit: '件', lowThreshold: 2 },
      lots: [],
      today: TODAY,
    });
    expect(state.low).toBe(false);
    expect(state.threshold).toBe(2);
  });
});

describe('FEFO', () => {
  const lots: InventoryLot[] = [
    { id: 'no-expiry', quantity: 5, expiresAt: null },
    { id: 'late', quantity: 3, expiresAt: '2027-01-01', createdAt: '2026-01-02T00:00:00Z' },
    { id: 'early', quantity: 4, expiresAt: '2026-12-01', createdAt: '2026-01-03T00:00:00Z' },
    { id: 'early-same', quantity: 2, expiresAt: '2026-12-01', createdAt: '2026-01-01T00:00:00Z' },
  ];

  it('排序：到期日升序、无到期最后、同到期按创建时间', () => {
    expect(sortLotsFefo(lots).map((lot) => lot.id)).toEqual([
      'early-same',
      'early',
      'late',
      'no-expiry',
    ]);
    expect(lots.map((lot) => lot.id)).toEqual(['no-expiry', 'late', 'early', 'early-same']);
  });

  it('分配按 FEFO 顺序扣减，跨批次不足时给出未分配量', () => {
    expect(allocateFefo(lots, 7)).toEqual({
      ok: true,
      allocations: [
        { lotId: 'early-same', amount: 2, expiresAt: '2026-12-01' },
        { lotId: 'early', amount: 4, expiresAt: '2026-12-01' },
        { lotId: 'late', amount: 1, expiresAt: '2027-01-01' },
      ],
      unallocated: 0,
    });
    expect(allocateFefo(lots, 30)).toEqual({
      ok: false,
      allocations: [
        { lotId: 'early-same', amount: 2, expiresAt: '2026-12-01' },
        { lotId: 'early', amount: 4, expiresAt: '2026-12-01' },
        { lotId: 'late', amount: 3, expiresAt: '2027-01-01' },
        { lotId: 'no-expiry', amount: 5, expiresAt: null },
      ],
      unallocated: 16,
    });
  });

  it('零/负数/非法数量安全处理', () => {
    expect(allocateFefo(lots, 0)).toEqual({ ok: true, allocations: [], unallocated: 0 });
    expect(allocateFefo(lots, -3)).toEqual({ ok: true, allocations: [], unallocated: 0 });
    expect(allocateFefo(lots, Number.NaN)).toEqual({ ok: true, allocations: [], unallocated: 0 });
  });

  it('PT-INV-03：分配总量守恒、ok 等价于完全满足、遵循到期顺序', () => {
    fc.assert(
      fc.property(arbitraryLots(), fc.integer({ min: 0, max: 300 }), (randomLots, amount) => {
        const result = allocateFefo(randomLots, amount);
        const allocated = result.allocations.reduce((sum, entry) => sum + entry.amount, 0);
        expect(allocated + result.unallocated).toBe(amount);
        expect(result.ok).toBe(result.unallocated === 0);
        expect(result.allocations.every((entry) => entry.amount > 0)).toBe(true);

        const order = sortLotsFefo(randomLots.filter((lot) => lot.quantity > 0));
        const orderIndex = new Map(order.map((lot, index) => [lot.id, index]));
        for (let index = 1; index < result.allocations.length; index += 1) {
          const previous = orderIndex.get(result.allocations[index - 1]!.lotId) as number;
          const current = orderIndex.get(result.allocations[index]!.lotId) as number;
          expect(current).toBeGreaterThan(previous);
        }
      }),
      { numRuns: 50 },
    );
  });
});

describe('计量链', () => {
  it('unitFactor 沿链折算到最小单位', () => {
    expect(unitFactor(chain, 'outer')).toBe(2400);
    expect(unitFactor(chain, 'inner')).toBe(100);
    expect(unitFactor(chain, 'base')).toBe(1);
  });

  it('整数换算成功', () => {
    expect(convertUnits({ chain, quantity: 2, from: 'outer', to: 'inner' })).toEqual({
      ok: true,
      quantity: 48,
    });
    expect(convertUnits({ chain, quantity: 3, from: 'inner', to: 'base' })).toEqual({
      ok: true,
      quantity: 300,
    });
    expect(convertUnits({ chain, quantity: 7, from: 'base', to: 'base' })).toEqual({
      ok: true,
      quantity: 7,
    });
  });

  it('非整数换算与非法输入被拒绝', () => {
    const upward = convertUnits({ chain, quantity: 1, from: 'base', to: 'outer' });
    expect(upward.ok).toBe(false);
    if (!upward.ok) {
      expect(upward.code).toBe('UNIT_CHAIN_INVALID');
    }
    expect(convertUnits({ chain, quantity: 1.5, from: 'inner', to: 'base' }).ok).toBe(false);
    expect(validateUnitChain({ ...chain, perOuter: 0 }).ok).toBe(false);
    expect(validateUnitChain({ ...chain, base: ' ' }).ok).toBe(false);
    expect(validateUnitChain(chain)).toEqual({ ok: true, errors: [] });
  });
});

describe('validateInventoryState', () => {
  it('合法库存与批次汇总通过', () => {
    const result = validateInventoryState({
      inventory: { total: 10, remaining: 6, unit: '包' },
      lots: [
        { id: 'a', quantity: 4, expiresAt: null },
        { id: 'b', quantity: 2, expiresAt: '2026-12-01' },
      ],
      unitChain: chain,
    });
    expect(result).toEqual({ ok: true, violations: [] });
  });

  it('无批次行时允许直接记账（不校验汇总）', () => {
    const result = validateInventoryState({
      inventory: { total: 10, remaining: 6, unit: '包' },
      lots: [],
    });
    expect(result.ok).toBe(true);
  });

  it('剩余量超过总量被拒绝', () => {
    const result = validateInventoryState({
      inventory: { total: 5, remaining: 6, unit: '包' },
      lots: [],
    });
    expect(result.ok).toBe(false);
    expect(result.violations.some((violation) => violation.code === 'STOCK_CONFLICT')).toBe(true);
  });

  it('批次数量非正/汇总不一致/单位不在链中被拒绝', () => {
    const result = validateInventoryState({
      inventory: { total: 10, remaining: 7, unit: '盒' },
      lots: [
        { id: 'a', quantity: 0, expiresAt: null },
        { id: 'b', quantity: 4, expiresAt: null },
      ],
      unitChain: chain,
    });
    expect(result.ok).toBe(false);
    expect(result.violations.some((violation) => violation.code === 'LOT_STATE_INVALID')).toBe(true);
    expect(result.violations.some((violation) => violation.code === 'STOCK_CONFLICT')).toBe(true);
    expect(result.violations.some((violation) => violation.code === 'UNIT_CHAIN_INVALID')).toBe(
      true,
    );
  });

  it('PT-INV-01（纯函数部分）：由批次汇总构造的状态恒合法，篡改后必被检出', () => {
    fc.assert(
      fc.property(arbitraryLots(), (randomLots) => {
        const remaining = randomLots.reduce((sum, lot) => sum + lot.quantity, 0);
        const valid = validateInventoryState({
          inventory: { total: remaining + 3, remaining, unit: '包' },
          lots: randomLots,
        });
        if (randomLots.length === 0) {
          expect(valid.ok).toBe(true);
        } else {
          expect(valid.ok).toBe(true);
          const corrupted = validateInventoryState({
            inventory: { total: remaining, remaining: remaining + 1, unit: '包' },
            lots: randomLots.filter((lot) => lot.quantity > 1),
          });
          expect(corrupted.ok).toBe(false);
        }
      }),
      { numRuns: 40 },
    );
  });
});
