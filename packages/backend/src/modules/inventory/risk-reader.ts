import { stockState, type InventoryLike, type InventoryLot } from '@guiwei/shared';

import type { Queryable } from './types.js';

/**
 * 库存风险只读读模型（home counts / notify scan / admin stats 共用，BIM-4）。
 *
 * 职责：按家庭作用域批量派生 lowStock/expiring/expired（共享 `stockState` 唯一口径），
 * 提供家庭风险计数、风险物品 id 列表与单/批量物品风险快照；只读、不修改库存/批次。
 *
 * 边界：
 * - 只读 `item_inventory`/`item_lots`（本模块表）；物品级 `expires_at` 与家庭设置经注入端口读取
 *   （items 模块提供 `createItemExpiryReader`/`createFamilyInventorySettingsReader`）。
 * - 「今天」按家庭时区：settings 端口返回 `timezone` 时用 `Intl` 计算家庭本地日期；
 *   测试可注入 `today` 覆盖。
 * - expiring 计数包含 expiring 与 expired（需处理的临期/过期总量）；expired 单独用于提醒扫描。
 *
 * 权威文档：`data-and-api.md` §7.15/§7.16；`inventory-and-catalog.md` §4、§6。
 */

/** 物品级到期日批量端口（items 模块提供）。 */
export interface ItemExpiryReader {
  /** 批量读取物品级到期日（`YYYY-MM-DD`；无到期日/无该物品返回 null/缺省）。 */
  getExpiries(familyId: string, itemIds: readonly string[]): Promise<Map<string, string | null>>;
}

/** 家庭库存设置端口（items 模块提供）。 */
export interface InventorySettingsReader {
  /** 读取家庭库存设置（缺省应返回共享默认 25%/30 天）。 */
  getSettings(familyId: string): Promise<{
    lowRatio: number;
    expiringWarnDays: number;
    timezone?: string | null;
  }>;
}

/** 物品风险快照。 */
export interface InventoryItemRiskState {
  readonly itemId: string;
  readonly low: boolean;
  readonly expiring: boolean;
  readonly expired: boolean;
  /** 到期派生状态（expired/expiring/ok/no_expiry）。 */
  readonly expiryState: string;
  /** 当前剩余量。 */
  readonly remaining: number;
  /** 生效低库存阈值。 */
  readonly threshold: number;
  /** 最近到期日（`YYYY-MM-DD`，可空）。 */
  readonly expiresAt: string | null;
  /** 距家庭本地「今天」的自然日数（可空）。 */
  readonly daysUntilExpiry: number | null;
}

/** 家庭风险计数（home counts / notify scan / admin stats）。 */
export interface InventoryRiskCounts {
  /** 低库存物品数。 */
  readonly lowStock: number;
  /** 临期（含已过期）物品数。 */
  readonly expiring: number;
  /** 已过期物品数。 */
  readonly expired: number;
}

/** 风险物品 id 列表（admin Top20 用；admin 侧再取 ItemSummaryDTO）。 */
export interface InventoryRiskItemIds {
  readonly itemIds: string[];
  readonly total: number;
}

/** 风险类别（列表过滤）：low=低库存，expiring=临期（含过期）。 */
export type InventoryRiskKind = 'low' | 'expiring';

/** 风险列表选项。 */
export interface InventoryRiskListOptions {
  readonly limit?: number;
  readonly offset?: number;
}

/** 库存风险读模型。 */
export interface InventoryRiskReader {
  /** 家庭风险计数。 */
  getFamilyRiskCounts(familyId: string): Promise<InventoryRiskCounts>;
  /** 风险物品 id 列表（low 按 remaining 升序；expiring 按到期日升序）。 */
  listRiskItemIds(
    familyId: string,
    kind: InventoryRiskKind,
    options?: InventoryRiskListOptions,
  ): Promise<InventoryRiskItemIds>;
  /** 单物品风险快照；无库存记录返回 null。 */
  getItemState(familyId: string, itemId: string): Promise<InventoryItemRiskState | null>;
  /** 批量物品风险快照（缺失项不在 Map 中）。 */
  getItemStates(
    familyId: string,
    itemIds: readonly string[],
  ): Promise<Map<string, InventoryItemRiskState>>;
}

/** 风险读模型选项。 */
export interface InventoryRiskReaderOptions {
  /** 数据库/UoW（只读；item_inventory/item_lots）。 */
  readonly db: Queryable;
  /** 物品级到期日端口（items 模块提供）。 */
  readonly items: ItemExpiryReader;
  /** 家庭设置端口（items 模块提供）；省略时用共享默认 25%/30 天 + UTC 日期。 */
  readonly settings?: InventorySettingsReader;
  /** 「今天」覆盖（测试用）；缺省按家庭时区计算。 */
  readonly today?: (familyId: string, settings: { lowRatio: number; expiringWarnDays: number; timezone?: string | null }) => string;
}

/** 库存行（风险读模型内部）。 */
interface InventoryRiskRow {
  item_id: string;
  total: string;
  remaining: string;
  unit: string;
  low_threshold: string | null;
}

/** 批次行（风险读模型内部）。 */
interface LotRiskRow {
  item_id: string;
  quantity: string;
  expires_at: string | null;
  created_at: Date;
}

/** 家庭本地今天（`YYYY-MM-DD`）。 */
function localToday(timezone: string | null | undefined): string {
  if (timezone === null || timezone === undefined) {
    return new Date().toISOString().slice(0, 10);
  }
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: timezone }).format(new Date());
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

/** 由库存行/批次/物品到期日派生风险状态。 */
function deriveRiskState(
  row: InventoryRiskRow,
  lots: InventoryLot[],
  itemExpiresAt: string | null,
  today: string,
  warnDays: number,
  lowRatio: number,
): InventoryItemRiskState {
  const inventory: InventoryLike = {
    total: Number(row.total),
    remaining: Number(row.remaining),
    unit: row.unit,
    lowThreshold: row.low_threshold === null ? null : Number(row.low_threshold),
  };
  const state = stockState({
    inventory,
    lots,
    itemExpiresAt,
    today,
    warnDays,
    lowRatio,
  });
  return {
    itemId: row.item_id,
    low: state.low,
    expiring: state.expiring,
    expired: state.expired,
    expiryState: state.expiry,
    remaining: Number(row.remaining),
    threshold: state.threshold ?? 0,
    expiresAt: state.expiresAt,
    daysUntilExpiry: state.daysUntilExpiry,
  };
}

/**
 * 创建库存风险读模型（home/notify/admin 组合根注入；只读）。
 *
 * @param options 数据库、物品到期日/家庭设置端口与可选「今天」覆盖。
 * @returns 风险读模型。
 */
export function createInventoryRiskReader(options: InventoryRiskReaderOptions): InventoryRiskReader {
  const db = options.db;
  const items = options.items;
  const settingsReader = options.settings;

  /** 读取家庭设置与「今天」。 */
  async function resolveContext(familyId: string): Promise<{
    lowRatio: number;
    expiringWarnDays: number;
    timezone?: string | null;
    today: string;
  }> {
    const settings =
      settingsReader === undefined
        ? { lowRatio: 0.25, expiringWarnDays: 30 }
        : await settingsReader.getSettings(familyId);
    const today =
      options.today !== undefined
        ? options.today(familyId, settings)
        : localToday(settings.timezone);
    return { ...settings, today };
  }

  /** 读取指定物品的库存行与批次（批量）。 */
  async function readRiskRows(
    familyId: string,
    itemIds?: readonly string[],
  ): Promise<{ inventories: InventoryRiskRow[]; lots: Map<string, InventoryLot[]> }> {
    const inventoryResult = await db.query<InventoryRiskRow>(
      itemIds === undefined
        ? `SELECT item_id, total::text, remaining::text, unit, low_threshold::text
             FROM item_inventory WHERE family_id = $1`
        : `SELECT item_id, total::text, remaining::text, unit, low_threshold::text
             FROM item_inventory WHERE family_id = $1 AND item_id = ANY($2::uuid[])`,
      itemIds === undefined ? [familyId] : [familyId, [...new Set(itemIds)]],
    );
    const ids = itemIds === undefined ? inventoryResult.rows.map((row) => row.item_id) : [...new Set(itemIds)];
    const lotResult = await db.query<LotRiskRow>(
      `SELECT item_id, quantity::text, expires_at::text, created_at
         FROM item_lots WHERE family_id = $1 AND item_id = ANY($2::uuid[])`,
      [familyId, ids],
    );
    const lots = new Map<string, InventoryLot[]>();
    for (const lot of lotResult.rows) {
      const list = lots.get(lot.item_id) ?? [];
      list.push({
        id: `${lot.item_id}:${String(lot.created_at.getTime())}:${String(list.length)}`,
        quantity: Number(lot.quantity),
        expiresAt: lot.expires_at,
        createdAt: lot.created_at.toISOString(),
      });
      lots.set(lot.item_id, list);
    }
    return { inventories: inventoryResult.rows, lots };
  }

  /** 批量派生（公共路径）。 */
  async function deriveAll(
    familyId: string,
    itemIds?: readonly string[],
  ): Promise<Map<string, InventoryItemRiskState>> {
    const context = await resolveContext(familyId);
    const { inventories, lots } = await readRiskRows(familyId, itemIds);
    const expiries = await items.getExpiries(
      familyId,
      inventories.map((row) => row.item_id),
    );
    const result = new Map<string, InventoryItemRiskState>();
    for (const row of inventories) {
      result.set(
        row.item_id,
        deriveRiskState(
          row,
          lots.get(row.item_id) ?? [],
          expiries.get(row.item_id) ?? null,
          context.today,
          context.expiringWarnDays,
          context.lowRatio,
        ),
      );
    }
    return result;
  }

  return {
    async getFamilyRiskCounts(familyId) {
      const states = await deriveAll(familyId);
      let lowStock = 0;
      let expiring = 0;
      let expired = 0;
      for (const state of states.values()) {
        if (state.low) lowStock += 1;
        if (state.expiring || state.expired) expiring += 1;
        if (state.expired) expired += 1;
      }
      return { lowStock, expiring, expired };
    },

    async listRiskItemIds(familyId, kind, listOptions = {}) {
      const states = [...(await deriveAll(familyId)).values()];
      const filtered = states.filter((state) => (kind === 'low' ? state.low : state.expiring || state.expired));
      filtered.sort((left, right) => {
        if (kind === 'low') {
          return left.remaining - right.remaining || left.itemId.localeCompare(right.itemId);
        }
        const leftExpiry = left.expiresAt ?? '9999-12-31';
        const rightExpiry = right.expiresAt ?? '9999-12-31';
        return leftExpiry.localeCompare(rightExpiry) || left.itemId.localeCompare(right.itemId);
      });
      const offset = Math.max(0, listOptions.offset ?? 0);
      const limit = Math.max(1, listOptions.limit ?? 20);
      return {
        itemIds: filtered.slice(offset, offset + limit).map((state) => state.itemId),
        total: filtered.length,
      };
    },

    async getItemState(familyId, itemId) {
      const states = await deriveAll(familyId, [itemId]);
      return states.get(itemId) ?? null;
    },

    async getItemStates(familyId, itemIds) {
      if (itemIds.length === 0) return new Map();
      return deriveAll(familyId, itemIds);
    },
  };
}
