/**
 * 库存派生与不变量（纯函数）。
 *
 * 职责：低库存阈值、临期/过期状态、FEFO 分配建议、计量链换算与库存不变量校验的唯一共享实现；
 * 首页、列表、详情、管理台、提醒扫描与测试必须同源（INV-STOCK-4）。
 *
 * 权威文档：`docs/architecture/backend/inventory-and-catalog.md` §3.2–§3.5、§4（不变量）、§5.5（FEFO）、
 * §6（有效期与临期口径）；`docs/architecture/implementation/data-and-api.md` §7.7（库存与批次端点）。
 *
 * 约束：
 * - 数量为整数、单位以 `inventory.unit` 计；`0 ≤ remaining ≤ total`；有批次行时 `remaining = Σ lot.quantity`；
 * - 日期型 `expiresAt` 是家庭时区自然日 `YYYY-MM-DD`，比较前不得转成 UTC 零点（东八区会产生 8 小时偏差）；
 * - 「今天」由调用方以家庭时区传入，纯函数不读系统时钟；
 * - 库存写入只能经服务端原子处理器；本模块只做派生与校验，不修改任何状态。
 */
import type { FieldError, UnitChain } from '../schemas/common.js';

/** 低库存派生比例默认值：低于总量的 25% 视为低库存（家庭设置可覆盖）。 */
export const DEFAULT_LOW_RATIO = 0.25;

/** 临期提醒窗口默认值（天）：到期日落在 30 天内视为临期（家庭设置可覆盖）。 */
export const DEFAULT_EXPIRING_WARN_DAYS = 30;

/** 一天对应的毫秒数；仅用于自然日差值计算。 */
const DAY_MS = 86_400_000;

/** 批次（剩余量口径）：只关心数量与到期日。 */
export interface InventoryLot {
  /** 批次 id。 */
  readonly id: string;
  /** 批次剩余数量（正整数，以库存计量单位计）；归零即删除批次行。 */
  readonly quantity: number;
  /** 到期日（`YYYY-MM-DD`，家庭时区自然日）；可空。 */
  readonly expiresAt?: string | null;
  /** 创建时间（ISO-8601 UTC）；FEFO 同到期日的次序键，可空。 */
  readonly createdAt?: string | null;
}

/** 库存记录的最小形状；`unit` 必须是计量链中的一层。 */
export interface InventoryLike {
  /** 累计入账量（整数，历史基准，不用于扣减判断）。 */
  readonly total: number;
  /** 当前剩余量（整数，唯一可扣减口径）。 */
  readonly remaining: number;
  /** 库存计量单位名称。 */
  readonly unit: string;
  /** 物品级低库存阈值覆盖；缺省按比例派生。 */
  readonly lowThreshold?: number | null;
}

/** 到期派生状态；严重度 `expired > expiring > ok > no_expiry`。 */
export type ExpiryState = 'ok' | 'expiring' | 'expired' | 'no_expiry';

/** 到期派生结果。 */
export interface ExpiryDerivation {
  /** 最严重状态。 */
  readonly state: ExpiryState;
  /** 参与判定的最近到期日（`YYYY-MM-DD`）；无有效期时为 `null`。 */
  readonly expiresAt: string | null;
  /** 距「今天」的自然日天数：负数为已过期天数；无有效期时为 `null`。 */
  readonly daysUntilExpiry: number | null;
  /** 判定来源：批次、物品级有效期或都没有。 */
  readonly source: 'lots' | 'item' | 'none';
}

/** 库存派生状态；供提醒扫描、首页聚合与物品卡片消费。 */
export interface StockState {
  /** 是否低库存；无库存记录时恒为 `false`。 */
  readonly low: boolean;
  /** 生效的低库存阈值；无库存记录时为 `null`。 */
  readonly threshold: number | null;
  /** 当前剩余量；无库存记录时为 `null`。 */
  readonly remaining: number | null;
  /** 到期状态（最严重项）。 */
  readonly expiry: ExpiryState;
  /** 是否已过期（`expiry === 'expired'` 的便捷字段）。 */
  readonly expired: boolean;
  /** 是否临期（`expiry === 'expiring'` 的便捷字段）。 */
  readonly expiring: boolean;
  /** 最近到期日；无有效期时为 `null`。 */
  readonly expiresAt: string | null;
  /** 距今天的自然日天数（负数表示已过期）；无有效期时为 `null`。 */
  readonly daysUntilExpiry: number | null;
  /** 到期判定来源。 */
  readonly expirySource: 'lots' | 'item' | 'none';
}

/** 单批次 FEFO 分配结果。 */
export interface FefoAllocation {
  /** 批次 id。 */
  readonly lotId: string;
  /** 从该批次分配的数量（正整数）。 */
  readonly amount: number;
  /** 该批次到期日（可空）。 */
  readonly expiresAt: string | null;
}

/** FEFO 分配结果；`unallocated > 0` 表示库存不足（服务端映射 409 `STOCK_INSUFFICIENT`）。 */
export interface FefoAllocationResult {
  /** 是否完全满足请求量。 */
  readonly ok: boolean;
  /** 按 FEFO 顺序的批次分配明细。 */
  readonly allocations: readonly FefoAllocation[];
  /** 未能分配的数量（0 表示库存充足）。 */
  readonly unallocated: number;
}

/** 计量链校验结果；`errors` 为字段级问题（路径 + 中文说明）。 */
export interface UnitChainValidation {
  /** 计量链是否合法。 */
  readonly ok: boolean;
  /** 字段级错误；合法时为空数组。 */
  readonly errors: readonly FieldError[];
}

/** 计量链换算失败结果。 */
export interface UnitConversionFailure {
  /** 固定为 `false`。 */
  readonly ok: false;
  /** 稳定错误码；换算问题固定为 `UNIT_CHAIN_INVALID`。 */
  readonly code: 'UNIT_CHAIN_INVALID';
  /** 中文说明。 */
  readonly message: string;
}

/** 计量链换算成功结果。 */
export interface UnitConversionSuccess {
  /** 固定为 `true`。 */
  readonly ok: true;
  /** 换算后的数量（整数）。 */
  readonly quantity: number;
}

/** 计量链换算结果。 */
export type UnitConversion = UnitConversionSuccess | UnitConversionFailure;

/** 库存不变量违规项；服务端映射 409/422。 */
export interface InventoryViolation {
  /** 稳定错误码：金额/数量冲突用 `STOCK_CONFLICT`，批次非法用 `LOT_STATE_INVALID`，单位链问题用 `UNIT_CHAIN_INVALID`。 */
  readonly code: 'STOCK_CONFLICT' | 'LOT_STATE_INVALID' | 'UNIT_CHAIN_INVALID';
  /** 中文说明。 */
  readonly message: string;
}

/** 库存不变量校验结果。 */
export interface InventoryStateValidation {
  /** 全部不变量是否成立。 */
  readonly ok: boolean;
  /** 违规项；成立时为空数组。 */
  readonly violations: readonly InventoryViolation[];
}

/** 解析 `YYYY-MM-DD` 为 UTC 毫秒；非法格式返回 `null`（调用方按无有效期处理）。 */
function parseDateOnly(value: string): number | null {
  const matched = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!matched) {
    return null;
  }
  const year = Number.parseInt(matched[1] as string, 10);
  const month = Number.parseInt(matched[2] as string, 10);
  const day = Number.parseInt(matched[3] as string, 10);
  const millis = Date.UTC(year, month - 1, day);
  const date = new Date(millis);
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null;
  }
  return millis;
}

/**
 * 计算两个自然日之间的天数差（`to - from`）。
 *
 * @param fromDate 起始自然日（`YYYY-MM-DD`）。
 * @param toDate 目标自然日（`YYYY-MM-DD`）。
 * @returns 天数差；任一日期格式非法时返回 `null`。
 */
export function daysBetweenDateOnly(fromDate: string, toDate: string): number | null {
  const from = parseDateOnly(fromDate);
  const to = parseDateOnly(toDate);
  if (from === null || to === null) {
    return null;
  }
  return Math.round((to - from) / DAY_MS);
}

/**
 * 计算低库存生效阈值。
 *
 * @param total 累计入账量（整数）。
 * @param lowThreshold 物品级阈值覆盖；非空时优先。
 * @param lowRatio 家庭低库存比例（0–1），缺省 {@link DEFAULT_LOW_RATIO}。
 * @returns `lowThreshold ?? max(1, round(total × lowRatio))`。
 */
export function effectiveLowThreshold(
  total: number,
  lowThreshold?: number | null,
  lowRatio: number = DEFAULT_LOW_RATIO,
): number {
  if (lowThreshold !== null && lowThreshold !== undefined) {
    return lowThreshold;
  }
  const ratio = Math.min(1, Math.max(0, lowRatio));
  return Math.max(1, Math.round(total * ratio));
}

/**
 * 派生单个有效期的状态。
 *
 * @param input 到期日（`YYYY-MM-DD`）、家庭时区「今天」与临期窗口天数。
 * @returns `expired`（到期日早于今天）、`expiring`（今天 ≤ 到期日 < 今天 + 窗口）、
 * `ok`（窗口外）或 `no_expiry`（无有效期/日期非法）。
 */
export function deriveExpiryState(input: {
  readonly expiresAt?: string | null;
  readonly today: string;
  readonly warnDays?: number;
}): ExpiryState {
  if (!input.expiresAt) {
    return 'no_expiry';
  }
  const days = daysBetweenDateOnly(input.today, input.expiresAt);
  if (days === null) {
    return 'no_expiry';
  }
  const rawWarnDays = input.warnDays ?? DEFAULT_EXPIRING_WARN_DAYS;
  const warnDays = Number.isFinite(rawWarnDays)
    ? Math.max(0, Math.trunc(rawWarnDays))
    : DEFAULT_EXPIRING_WARN_DAYS;
  if (days < 0) {
    return 'expired';
  }
  // 窗口 0 = 不启用临期提醒：未来到期一律 ok，已过期的 expired 判定不受影响。
  if (warnDays === 0) {
    return 'ok';
  }
  if (days < warnDays) {
    return 'expiring';
  }
  return 'ok';
}

/**
 * 派生物品级到期状态：有批次行时只看批次，否则看物品级有效期。
 *
 * @param input 批次列表、物品级到期日、家庭时区「今天」与临期窗口天数。
 * @returns 最严重的批次/物品到期状态与最近到期日；批次存在但无有效期时返回 `no_expiry`。
 * @remarks 判定优先级：`expired > expiring > ok > no_expiry`；过期不自动扣减、不自动删除。
 */
export function deriveItemExpiry(input: {
  readonly lots: readonly InventoryLot[];
  readonly itemExpiresAt?: string | null;
  readonly today: string;
  readonly warnDays?: number;
}): ExpiryDerivation {
  const activeLots = input.lots.filter((lot) => lot.quantity > 0);
  const lotDates = activeLots
    .map((lot) => lot.expiresAt ?? null)
    .filter((expiresAt): expiresAt is string => expiresAt !== null && parseDateOnly(expiresAt) !== null);

  if (lotDates.length > 0) {
    const nearest = [...lotDates].sort()[0] as string;
    const state = deriveExpiryState({
      expiresAt: nearest,
      today: input.today,
      warnDays: input.warnDays,
    });
    return {
      state,
      expiresAt: nearest,
      daysUntilExpiry: daysBetweenDateOnly(input.today, nearest),
      source: 'lots',
    };
  }

  if (activeLots.length > 0) {
    return { state: 'no_expiry', expiresAt: null, daysUntilExpiry: null, source: 'lots' };
  }

  if (input.itemExpiresAt && parseDateOnly(input.itemExpiresAt) !== null) {
    return {
      state: deriveExpiryState({
        expiresAt: input.itemExpiresAt,
        today: input.today,
        warnDays: input.warnDays,
      }),
      expiresAt: input.itemExpiresAt,
      daysUntilExpiry: daysBetweenDateOnly(input.today, input.itemExpiresAt),
      source: 'item',
    };
  }

  return { state: 'no_expiry', expiresAt: null, daysUntilExpiry: null, source: 'none' };
}

/**
 * 组合派生库存状态（低库存 + 到期）。
 *
 * @param input 库存记录、批次、物品级到期日、家庭时区「今天」、临期窗口与低库存比例。
 * @returns `StockState`；无库存记录时低库存为 `false`，到期状态仍按批次/物品有效期派生。
 * @remarks 全端口径唯一实现：首页、列表、详情、管理台与提醒扫描只消费本函数结果。
 */
export function stockState(input: {
  readonly inventory: InventoryLike | null;
  readonly lots: readonly InventoryLot[];
  readonly itemExpiresAt?: string | null;
  readonly today: string;
  readonly warnDays?: number;
  readonly lowRatio?: number;
}): StockState {
  const expiry = deriveItemExpiry({
    lots: input.lots,
    itemExpiresAt: input.itemExpiresAt,
    today: input.today,
    warnDays: input.warnDays,
  });

  if (input.inventory === null) {
    return {
      low: false,
      threshold: null,
      remaining: null,
      expiry: expiry.state,
      expired: expiry.state === 'expired',
      expiring: expiry.state === 'expiring',
      expiresAt: expiry.expiresAt,
      daysUntilExpiry: expiry.daysUntilExpiry,
      expirySource: expiry.source,
    };
  }

  const threshold = effectiveLowThreshold(
    input.inventory.total,
    input.inventory.lowThreshold,
    input.lowRatio,
  );
  return {
    low: input.inventory.remaining <= threshold,
    threshold,
    remaining: input.inventory.remaining,
    expiry: expiry.state,
    expired: expiry.state === 'expired',
    expiring: expiry.state === 'expiring',
    expiresAt: expiry.expiresAt,
    daysUntilExpiry: expiry.daysUntilExpiry,
    expirySource: expiry.source,
  };
}

/**
 * 按 FEFO（先到期先出）排序批次。
 *
 * @param lots 批次列表（不修改入参）。
 * @returns 排序后的新数组：`expires_at NULLS LAST, created_at ASC, id ASC`；无有效期批次最后消耗。
 */
export function sortLotsFefo(lots: readonly InventoryLot[]): InventoryLot[] {
  return [...lots].sort((left, right) => {
    const leftExpiry = left.expiresAt ?? null;
    const rightExpiry = right.expiresAt ?? null;
    if (leftExpiry !== rightExpiry) {
      if (leftExpiry === null) {
        return 1;
      }
      if (rightExpiry === null) {
        return -1;
      }
      return leftExpiry < rightExpiry ? -1 : 1;
    }
    const leftCreatedAt = left.createdAt ?? '';
    const rightCreatedAt = right.createdAt ?? '';
    if (leftCreatedAt !== rightCreatedAt) {
      return leftCreatedAt < rightCreatedAt ? -1 : 1;
    }
    return left.id < right.id ? -1 : left.id > right.id ? 1 : 0;
  });
}

/**
 * 计算一次取用的 FEFO 分配建议。
 *
 * @param lots 当前批次列表（只使用 `quantity > 0` 的批次）。
 * @param amount 请求取用的数量（非负整数）。
 * @returns 每批次的扣减量与未满足数量；仅建议，最终以服务端事务结果为准。
 * @remarks 过期批次默认仍参与扣减（可消耗临期品），`expiredLotPolicy=block` 由服务端拦截；
 * 本函数不修改批次，也不产生流水。
 */
export function allocateFefo(
  lots: readonly InventoryLot[],
  amount: number,
): FefoAllocationResult {
  const requested = Number.isFinite(amount) ? Math.max(0, Math.trunc(amount)) : 0;
  let remainingToAllocate = requested;
  const allocations: FefoAllocation[] = [];

  for (const lot of sortLotsFefo(lots)) {
    if (remainingToAllocate === 0) {
      break;
    }
    const available = Number.isFinite(lot.quantity) ? Math.max(0, Math.trunc(lot.quantity)) : 0;
    if (available === 0) {
      continue;
    }
    const take = Math.min(available, remainingToAllocate);
    allocations.push({ lotId: lot.id, amount: take, expiresAt: lot.expiresAt ?? null });
    remainingToAllocate -= take;
  }

  return {
    ok: remainingToAllocate === 0,
    allocations,
    unallocated: remainingToAllocate,
  };
}

/**
 * 校验计量链结构。
 *
 * @param chain 计量链。
 * @returns `ok` 与字段级错误：三层名称非空、换算因子为正整数、`level` 合法。
 */
export function validateUnitChain(chain: UnitChain): UnitChainValidation {
  const errors: FieldError[] = [];
  if (!Number.isInteger(chain.perOuter) || chain.perOuter < 1) {
    errors.push({ path: 'perOuter', message: '1 外包装对应的内包装数量必须为正整数' });
  }
  if (!Number.isInteger(chain.perInner) || chain.perInner < 1) {
    errors.push({ path: 'perInner', message: '1 内包装对应的最小单位数量必须为正整数' });
  }
  for (const level of ['outer', 'inner', 'base'] as const) {
    if (chain[level].trim().length === 0) {
      errors.push({ path: level, message: '计量层名称不能为空' });
    }
  }
  return { ok: errors.length === 0, errors };
}

/**
 * 计算某计量层折算到最小单位的因子。
 *
 * @param chain 计量链。
 * @param level 计量层（`outer` / `inner` / `base`）。
 * @returns 折算到 `base` 的整数因子；`outer → perOuter × perInner`、`inner → perInner`、`base → 1`。
 */
export function unitFactor(chain: UnitChain, level: 'outer' | 'inner' | 'base'): number {
  if (level === 'outer') {
    return chain.perOuter * chain.perInner;
  }
  if (level === 'inner') {
    return chain.perInner;
  }
  return 1;
}

/**
 * 沿计量链做整数换算。
 *
 * @param input 计量链、数量与源/目标层。
 * @returns 换算后的整数数量；计量链非法或结果非整数时返回 `UNIT_CHAIN_INVALID`，不静默四舍五入。
 */
export function convertUnits(input: {
  readonly chain: UnitChain;
  readonly quantity: number;
  readonly from: 'outer' | 'inner' | 'base';
  readonly to: 'outer' | 'inner' | 'base';
}): UnitConversion {
  const chainValidation = validateUnitChain(input.chain);
  if (!chainValidation.ok) {
    return {
      ok: false,
      code: 'UNIT_CHAIN_INVALID',
      message: chainValidation.errors[0]?.message ?? '计量链非法',
    };
  }
  if (!Number.isInteger(input.quantity) || input.quantity < 0) {
    return {
      ok: false,
      code: 'UNIT_CHAIN_INVALID',
      message: '换算数量必须是非负整数',
    };
  }
  const fromFactor = unitFactor(input.chain, input.from);
  const toFactor = unitFactor(input.chain, input.to);
  const baseQuantity = input.quantity * fromFactor;
  if (baseQuantity % toFactor !== 0) {
    return {
      ok: false,
      code: 'UNIT_CHAIN_INVALID',
      message: '换算结果不是整数：目标计量层无法整除',
    };
  }
  return { ok: true, quantity: baseQuantity / toFactor };
}

/**
 * 校验库存不变量。
 *
 * @param input 库存记录、批次列表与可选计量链。
 * @returns `ok` 与违规项；服务端在事务提交前调用，失败整体回滚。
 * @remarks 校验项：`0 ≤ remaining ≤ total` 且均为整数；批次数量为正整数；
 * 存在批次行时 `remaining = Σ lot.quantity`；`inventory.unit` 必须是计量链中的一层。
 */
export function validateInventoryState(input: {
  readonly inventory: InventoryLike;
  readonly lots: readonly InventoryLot[];
  readonly unitChain?: UnitChain | null;
}): InventoryStateValidation {
  const violations: InventoryViolation[] = [];
  const { inventory } = input;

  if (!Number.isInteger(inventory.total) || inventory.total < 0) {
    violations.push({ code: 'STOCK_CONFLICT', message: '累计入账量必须是非负整数' });
  }
  if (!Number.isInteger(inventory.remaining) || inventory.remaining < 0) {
    violations.push({ code: 'STOCK_CONFLICT', message: '当前剩余量必须是非负整数' });
  }
  if (inventory.remaining > inventory.total) {
    violations.push({ code: 'STOCK_CONFLICT', message: '当前剩余量不得超过累计入账量' });
  }

  for (const lot of input.lots) {
    if (!Number.isInteger(lot.quantity) || lot.quantity <= 0) {
      violations.push({
        code: 'LOT_STATE_INVALID',
        message: `批次「${lot.id}」数量必须为正整数；归零即删除批次行`,
      });
    }
  }

  if (input.lots.length > 0) {
    const sum = input.lots.reduce((total, lot) => total + lot.quantity, 0);
    if (sum !== inventory.remaining) {
      violations.push({
        code: 'STOCK_CONFLICT',
        message: `批次剩余量之和 ${sum} 必须等于剩余量 ${inventory.remaining}`,
      });
    }
  }

  if (input.unitChain) {
    const labels = [input.unitChain.outer, input.unitChain.inner, input.unitChain.base];
    if (!labels.includes(inventory.unit)) {
      violations.push({
        code: 'UNIT_CHAIN_INVALID',
        message: '库存计量单位必须是计量链中的一层',
      });
    }
  }

  return { ok: violations.length === 0, violations };
}
