import { allocateFefo, DEFAULT_LOW_RATIO, effectiveLowThreshold } from '@guiwei/shared';

import { createFamilyScope } from '../../db/scope.js';
import type { UnitOfWork } from '../../db/uow.js';
import type { InventorySettingsReader } from './risk-reader.js';

import {
  countStockLogs,
  deleteLot,
  findInventory,
  insertInventory,
  insertInventoryAudit,
  insertLot,
  insertStockLog,
  listLots,
  listStockLogs,
  lockInventory,
  lockLots,
  updateInventoryAmounts,
  updateInventoryThreshold,
  updateLot,
} from './repository.js';
import {
  inventoryDto,
  inventoryNotEnabled,
  lotDto,
  inventoryNotFound,
  InventoryDomainError,
  lotStateInvalid,
  stockConflict,
  stockInsufficient,
  stockLogDto,
  unitChainInvalid,
  type InventoryItemSnapshot,
  type InventoryMeta,
  type InventoryRow,
  type InventoryScope,
  type InventoryItemPort,
  type LotRow,
  type Queryable,
} from './types.js';
/**
 * 库存服务（原子操作：取用/补货/盘点/阈值；流水只追加）。
 *
 * 职责：行锁库存行 + 版本校验 + 同事务写 `stock_logs`/审计；超量取用 409 `STOCK_INSUFFICIENT`
 * 不截断；有批次时按共享 `allocateFefo` 扣减并保持 `remaining = Σ lots`；数量同步 items.quantity。
 *
 * 边界：不直读写 items 表（经 {@link InventoryItemPort}）；批次不可变，数量/有效期变更走
 * {@link LotService} 并写 adjust 流水；库存写入只能经本服务原子处理器。
 *
 * 权威文档：`data-and-api.md` §7.7；`inventory-and-catalog.md` §4–§5.5。
 */

/** 库存服务选项。 */
export interface InventoryServiceOptions {
  readonly uow: UnitOfWork;
  /** items 模块端口（行锁/数量同步/ItemDTO 描述）。 */
  readonly items: InventoryItemPort;
  readonly clock?: () => Date;
  /** 低库存比例（默认共享 25%）。 */
  readonly lowRatio?: number;
  /** 临期窗口天数（默认共享 30 天）。 */
  readonly expiringWarnDays?: number;
  /** 家庭库存设置端口（读取 lowRatio/expiringWarnDays；省略用共享默认）。 */
  readonly settings?: InventorySettingsReader;
}

/** StockMutation 结果。 */
export interface StockMutationResult {
  readonly item: Record<string, unknown>;
  readonly inventory: Record<string, unknown>;
  readonly log: Record<string, unknown>;
  readonly lowStock: boolean;
  readonly version: number;
}

/** 同事务内确保库存行存在（不存在则以物品当前数量初始化）。 */
export async function ensureInventoryRow(
  tx: Queryable,
  _items: InventoryItemPort,
  familyId: string,
  item: InventoryItemSnapshot,
  now: Date,
): Promise<InventoryRow> {
  const existing = await lockInventory(tx, familyId, item.id);
  if (existing !== null) return existing;
  return insertInventory(tx, {
    id: crypto.randomUUID(),
    familyId,
    itemId: item.id,
    total: item.quantity,
    remaining: item.quantity,
    unit: item.unit,
    now,
  });
}

/** 库存服务。 */
export class InventoryService {
  private readonly uow: UnitOfWork;
  private readonly items: InventoryItemPort;
  private readonly clock: () => Date;
  private readonly lowRatio: number;
  private readonly settings: InventorySettingsReader | undefined;

  /**
   * @param options UoW、items 端口与可注入时钟/阈值。
   */
  constructor(options: InventoryServiceOptions) {
    this.uow = options.uow;
    this.items = options.items;
    this.clock = options.clock ?? (() => new Date());
    this.lowRatio = options.lowRatio ?? DEFAULT_LOW_RATIO;
    this.settings = options.settings;
  }

  /** 家庭作用域。 */
  private scope(scope: InventoryScope) {
    return createFamilyScope({
      familyId: scope.familyId,
      userId: scope.userId,
      memberId: scope.memberId,
      role: scope.role,
    });
  }

  /** 家庭 lowRatio（settings 优先，缺省构造参数/共享默认）。 */
  private async resolveLowRatio(familyId: string): Promise<number> {
    if (this.settings === undefined) return this.lowRatio;
    const settings = await this.settings.getSettings(familyId);
    return settings.lowRatio;
  }

  /** 有效阈值。 */
  private threshold(row: InventoryRow, lowRatio: number = this.lowRatio): number {
    return effectiveLowThreshold(
      Number(row.total),
      row.low_threshold === null ? null : Number(row.low_threshold),
      lowRatio,
    );
  }

  /** 读取库存（不存在库存能力 → 422 INVENTORY_NOT_ENABLED）。 */
  async getInventory(scope: InventoryScope, itemId: string): Promise<Record<string, unknown>> {
    await this.items.describe(scope, itemId);
    const lowRatio = await this.resolveLowRatio(scope.familyId);
    const row = await this.uow.run(this.scope(scope), { requestId: 'inventory:get' }, async (tx) => {
      return lockInventory(tx, scope.familyId, itemId);
    });
    if (row === null) throw inventoryNotEnabled();
    return { inventory: inventoryDto(row, this.threshold(row, lowRatio)) };
  }

  /**
   * 读取物品库存与批次（items DTO 回填用；无库存能力时返回 null/[]，不抛错）。
   *
   * @param familyId 家庭作用域。
   * @param itemId 物品 id。
   * @param db 可选事务执行器（物品创建事务内回填读自己的未提交写入）；缺省用连接池。
   * @returns { inventory: InventoryDTO|null, lots: LotDTO[] }。
   */
  async readForItem(
    familyId: string,
    itemId: string,
    db?: Queryable,
  ): Promise<{ inventory: Record<string, unknown> | null; lots: Array<Record<string, unknown>> }> {
    const executor = db ?? (this.uow.pool as unknown as Queryable);
    const row = await findInventory(executor, familyId, itemId);
    // 批次对所有物品开放（ADR-140）：非库存型物品也要回填信息性批次。
    const lots = await listLots(executor, familyId, itemId);
    if (row === null) return { inventory: null, lots: lots.map(lotDto) };
    const lowRatio = await this.resolveLowRatio(familyId);
    return {
      inventory: inventoryDto(row, this.threshold(row, lowRatio)),
      lots: lots.map(lotDto),
    };
  }
  /** 流水列表（offset 游标）。 */
  async listLogs(
    scope: InventoryScope,
    itemId: string,
    cursor: string | undefined,
    limit: number,
  ): Promise<Record<string, unknown>> {
    await this.items.describe(scope, itemId);
    let offset = 0;
    if (cursor !== undefined) {
      try {
        const parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as { o?: unknown };
        if (typeof parsed.o === 'number' && parsed.o >= 0) offset = parsed.o;
      } catch {
        offset = 0;
      }
    }
    const pool = this.uow.pool as unknown as Queryable;
    const rows = await listStockLogs(pool, scope.familyId, itemId, limit + 1, offset);
    const total = await countStockLogs(pool, scope.familyId, itemId);
    const hasMore = rows.length > limit;
    const nextOffset = offset + limit;
    return {
      items: rows.slice(0, limit).map(stockLogDto),
      nextCursor:
        nextOffset < total
          ? Buffer.from(JSON.stringify({ o: nextOffset }), 'utf8').toString('base64url')
          : null,
      hasMore: hasMore || nextOffset < total,
    };
  }

  /** 取用（FEFO 扣减，不能超卖）。 */
  async take(
    scope: InventoryScope,
    itemId: string,
    input: { amount: number; note?: string | null | undefined },
    expectedVersion: number,
    meta: InventoryMeta,
  ): Promise<StockMutationResult> {
    const now = this.clock();
    const result = await this.uow.run(this.scope(scope), { requestId: meta.requestId }, async (tx) => {
      const item = await this.items.lock(tx, scope.familyId, itemId);
      if (item === null || item.deletedAt !== null) throw inventoryNotFound('物品不存在');
      const inventory = await ensureInventoryRow(tx, this.items, scope.familyId, item, now);
      if (inventory.version !== expectedVersion) {
        throw stockConflict(inventory.version, Number(inventory.remaining));
      }
      const amount = input.amount;
      if (Number(inventory.remaining) < amount) {
        throw stockInsufficient(Number(inventory.remaining), amount);
      }
      const lots = await lockLots(tx, scope.familyId, itemId);
      let remaining: number;
      if (lots.length > 0) {
        const allocation = allocateFefo(
          lots.map((lot) => ({
            id: lot.id,
            quantity: Number(lot.quantity),
            expiresAt: lot.expires_at,
            createdAt: lot.created_at.toISOString(),
          })),
          amount,
        );
        if (!allocation.ok) throw stockInsufficient(Number(inventory.remaining), amount);
        for (const entry of allocation.allocations) {
          const lot = lots.find((row) => row.id === entry.lotId)!;
          const nextQuantity = Number(lot.quantity) - entry.amount;
          if (nextQuantity === 0) {
            await deleteLot(tx, lot.id);
          } else {
            await updateLot(tx, { lotId: lot.id, quantity: nextQuantity, now });
          }
        }
        const refreshed = await lockLots(tx, scope.familyId, itemId);
        remaining = refreshed.reduce((sum, lot) => sum + Number(lot.quantity), 0);
      } else {
        remaining = Number(inventory.remaining) - amount;
      }
      const updated = await updateInventoryAmounts(tx, {
        inventoryId: inventory.id,
        total: Math.max(Number(inventory.total), remaining),
        remaining,
        now,
      });
      await this.items.syncQuantity(tx, scope.familyId, itemId, remaining, now);
      const log = await insertStockLog(tx, {
        familyId: scope.familyId,
        itemId,
        inventoryId: inventory.id,
        action: 'out',
        amount: -amount,
        note: input.note ?? null,
        requestId: meta.requestId,
        byMemberId: scope.memberId,
        now,
      });
      await insertInventoryAudit(tx, {
        familyId: scope.familyId,
        actorUserId: scope.userId,
        action: 'inventory.take',
        entityId: itemId,
        summary: { amount, remaining, version: updated.version },
        requestId: meta.requestId,
        ip: meta.ip,
        userAgent: meta.userAgent,
        now,
      });
      return { updated, log };
    });
    const inventory = result.updated;
    const threshold = this.threshold(inventory, await this.resolveLowRatio(scope.familyId));
    return {
      item: await this.items.describe(scope, itemId),
      inventory: inventoryDto(inventory, threshold),
      log: stockLogDto(result.log),
      lowStock: Number(inventory.remaining) <= threshold,
      version: inventory.version,
    };
  }

  /** 补货（total 与 remaining 同增；可指定批次）。 */
  async restock(
    scope: InventoryScope,
    itemId: string,
    input: { amount: number; batchNo?: string | null | undefined; expiresAt?: string | null | undefined; note?: string | null | undefined },
    expectedVersion: number,
    meta: InventoryMeta,
  ): Promise<StockMutationResult> {
    const now = this.clock();
    const result = await this.uow.run(this.scope(scope), { requestId: meta.requestId }, async (tx) => {
      const item = await this.items.lock(tx, scope.familyId, itemId);
      if (item === null || item.deletedAt !== null) throw inventoryNotFound('物品不存在');
      const inventory = await ensureInventoryRow(tx, this.items, scope.familyId, item, now);
      if (inventory.version !== expectedVersion) {
        throw stockConflict(inventory.version, Number(inventory.remaining));
      }
      const existingLots = await lockLots(tx, scope.familyId, itemId);
      let remaining = Number(inventory.remaining) + input.amount;
      const hasBatchInput = input.batchNo !== undefined || input.expiresAt !== undefined;
      if (existingLots.length > 0 || hasBatchInput) {
        if (existingLots.length === 0 && Number(inventory.remaining) > 0) {
          await insertLot(tx, {
            id: crypto.randomUUID(),
            familyId: scope.familyId,
            itemId,
            batchNo: null,
            expiresAt: null,
            quantity: Number(inventory.remaining),
            note: 'initial',
            now,
          });
        }
        await insertLot(tx, {
          id: crypto.randomUUID(),
          familyId: scope.familyId,
          itemId,
          batchNo: input.batchNo ?? null,
          expiresAt: input.expiresAt ?? null,
          quantity: input.amount,
          note: input.note ?? null,
          now,
        });
        const refreshed = await lockLots(tx, scope.familyId, itemId);
        remaining = refreshed.reduce((sum, lot) => sum + Number(lot.quantity), 0);
      }
      const updated = await updateInventoryAmounts(tx, {
        inventoryId: inventory.id,
        total: Number(inventory.total) + input.amount,
        remaining,
        now,
      });
      await this.items.syncQuantity(tx, scope.familyId, itemId, remaining, now);
      const log = await insertStockLog(tx, {
        familyId: scope.familyId,
        itemId,
        inventoryId: inventory.id,
        action: 'in',
        amount: input.amount,
        note: input.note ?? null,
        requestId: meta.requestId,
        byMemberId: scope.memberId,
        now,
      });
      await insertInventoryAudit(tx, {
        familyId: scope.familyId,
        actorUserId: scope.userId,
        action: 'inventory.restock',
        entityId: itemId,
        summary: { amount: input.amount, remaining, version: updated.version },
        requestId: meta.requestId,
        ip: meta.ip,
        userAgent: meta.userAgent,
        now,
      });
      return { updated, log };
    });
    const inventory = result.updated;
    const threshold = this.threshold(inventory, await this.resolveLowRatio(scope.familyId));
    return {
      item: await this.items.describe(scope, itemId),
      inventory: inventoryDto(inventory, threshold),
      log: stockLogDto(result.log),
      lowStock: Number(inventory.remaining) <= threshold,
      version: inventory.version,
    };
  }

  /** 盘点调整（差额写 adjust 流水）。 */
  async adjust(
    scope: InventoryScope,
    itemId: string,
    input: { remaining: number; note: string; lotCounts?: Array<{ lotId: string; quantity: number }> },
    expectedVersion: number,
    meta: InventoryMeta,
  ): Promise<StockMutationResult> {
    const now = this.clock();
    const result = await this.uow.run(this.scope(scope), { requestId: meta.requestId }, async (tx) => {
      const item = await this.items.lock(tx, scope.familyId, itemId);
      if (item === null || item.deletedAt !== null) throw inventoryNotFound('物品不存在');
      const inventory = await ensureInventoryRow(tx, this.items, scope.familyId, item, now);
      if (inventory.version !== expectedVersion) {
        throw stockConflict(inventory.version, Number(inventory.remaining));
      }
      const lots = await lockLots(tx, scope.familyId, itemId);
      let remaining: number;
      if (lots.length > 0) {
        if (input.lotCounts === undefined) {
          throw lotStateInvalid('有批次时必须提供 lotCounts 明细');
        }
        for (const entry of input.lotCounts) {
          const lot = lots.find((row) => row.id === entry.lotId);
          if (lot === undefined) throw inventoryNotFound('批次不存在');
          if (entry.quantity === 0) {
            await deleteLot(tx, lot.id);
          } else {
            await updateLot(tx, { lotId: lot.id, quantity: entry.quantity, now });
          }
        }
        const refreshed = await lockLots(tx, scope.familyId, itemId);
        remaining = refreshed.reduce((sum, lot) => sum + Number(lot.quantity), 0);
        if (remaining !== input.remaining) {
          throw lotStateInvalid('lotCounts 汇总与 remaining 不一致');
        }
      } else {
        remaining = input.remaining;
      }
      const delta = remaining - Number(inventory.remaining);
      if (delta === 0) throw new InventoryDomainError('VALIDATION_FAILED', '盘点数量未变化', 422);
      const updated = await updateInventoryAmounts(tx, {
        inventoryId: inventory.id,
        total: Math.max(Number(inventory.total), remaining),
        remaining,
        now,
      });
      await this.items.syncQuantity(tx, scope.familyId, itemId, remaining, now);
      const log = await insertStockLog(tx, {
        familyId: scope.familyId,
        itemId,
        inventoryId: inventory.id,
        action: 'adjust',
        amount: delta,
        note: input.note,
        requestId: meta.requestId,
        byMemberId: scope.memberId,
        now,
      });
      await insertInventoryAudit(tx, {
        familyId: scope.familyId,
        actorUserId: scope.userId,
        action: 'inventory.adjust',
        entityId: itemId,
        summary: { delta, remaining, version: updated.version },
        requestId: meta.requestId,
        ip: meta.ip,
        userAgent: meta.userAgent,
        now,
      });
      return { updated, log };
    });
    const inventory = result.updated;
    const threshold = this.threshold(inventory, await this.resolveLowRatio(scope.familyId));
    return {
      item: await this.items.describe(scope, itemId),
      inventory: inventoryDto(inventory, threshold),
      log: stockLogDto(result.log),
      lowStock: Number(inventory.remaining) <= threshold,
      version: inventory.version,
    };
  }

  /** 修改低库存阈值（If-Match 库存版本）。 */
  async patchThreshold(
    scope: InventoryScope,
    itemId: string,
    lowThreshold: number | null,
    expectedVersion: number,
    meta: InventoryMeta,
  ): Promise<Record<string, unknown>> {
    await this.items.describe(scope, itemId);
    const now = this.clock();
    const row = await this.uow.run(this.scope(scope), { requestId: meta.requestId }, async (tx) => {
      const inventory = await lockInventory(tx, scope.familyId, itemId);
      if (inventory === null) throw inventoryNotEnabled();
      if (inventory.version !== expectedVersion) {
        throw stockConflict(inventory.version, Number(inventory.remaining));
      }
      return updateInventoryThreshold(tx, { inventoryId: inventory.id, lowThreshold, now });
    });
    return {
      inventory: inventoryDto(row, this.threshold(row, await this.resolveLowRatio(scope.familyId))),
    };
  }

  /** 拆零（P1 边界：端点保留，首版未启用计量链拆零）。 */
  async repack(
    scope: InventoryScope,
    itemId: string,
    input: { from: 'outer' | 'inner' | 'base'; to: 'outer' | 'inner' | 'base'; count: number },
    meta: InventoryMeta,
  ): Promise<StockMutationResult> {
    void scope;
    void itemId;
    void input;
    void meta;
    throw unitChainInvalid('拆零（P1 边界）首版未启用');
  }
}

/** 批次数量汇总（供 LotService 复用）。 */
export function lotsRemaining(lots: readonly LotRow[]): number {
  return lots.reduce((sum, lot) => sum + Number(lot.quantity), 0);
}

