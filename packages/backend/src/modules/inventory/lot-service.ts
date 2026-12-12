import { allocateFefo } from '@guiwei/shared';

import { createFamilyScope } from '../../db/scope.js';
import type { UnitOfWork } from '../../db/uow.js';

import { ensureInventoryRow, lotsRemaining } from './inventory-service.js';
import {
  insertInventoryAudit,
  insertLot,
  insertStockLog,
  listLots,
  lockInventory,
  lockLot,
  lockLots,
  updateInventoryAmounts,
  updateLot,
} from './repository.js';
import {
  inventoryNotEnabled,
  inventoryNotFound,
  lotDto,
  lotStateInvalid,
  stockConflict,
  type InventoryItemPort,
  type InventoryMeta,
  type InventoryScope,
  type Queryable,
} from './types.js';

/**
 * 批次服务（批次 CRUD + FEFO 建议）。
 *
 * 职责：批次对所有物品开放（ADR-140，仅库存型参与低库存派生）；创建/调整批次后同步
 * `item_inventory.remaining = Σ lots` 与 `items.quantity`，写 adjust/in 流水与审计；
 * `quantity=0` 语义为删除批次并写 adjust 流水；首次创建批次时把当前剩余转为初始批次。
 *
 * 边界：不直读写 items 表（经 {@link InventoryItemPort}）；数量变更必须经本服务原子处理器。
 *
 * 权威文档：`data-and-api.md` §7.7；`inventory-and-catalog.md` §5.5（FEFO）。
 */

/** 批次服务选项。 */
export interface LotServiceOptions {
  readonly uow: UnitOfWork;
  readonly items: InventoryItemPort;
  readonly clock?: () => Date;
}

/** 批次列表响应。 */
export interface LotListResult {
  readonly lots: Array<Record<string, unknown>>;
}

/** 批次服务。 */
export class LotService {
  private readonly uow: UnitOfWork;
  private readonly items: InventoryItemPort;
  private readonly clock: () => Date;

  /**
   * @param options UoW、items 端口与可注入时钟。
   */
  constructor(options: LotServiceOptions) {
    this.uow = options.uow;
    this.items = options.items;
    this.clock = options.clock ?? (() => new Date());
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

  /** 列出批次（按到期日 NULLS LAST）。 */
  async listLots(scope: InventoryScope, itemId: string): Promise<LotListResult> {
    await this.items.describe(scope, itemId);
    const rows = await listLots(this.uow.pool as unknown as Queryable, scope.familyId, itemId);
    return { lots: rows.map(lotDto) };
  }

  /** 创建批次（首次批次把当前 remaining 转为初始批次）。 */
  async createLot(
    scope: InventoryScope,
    itemId: string,
    input: { batchNo?: string | null | undefined; expiresAt?: string | null | undefined; quantity: number; note?: string | null | undefined },
    meta: InventoryMeta,
  ): Promise<LotListResult> {
    const now = this.clock();
    const rows = await this.uow.run(this.scope(scope), { requestId: meta.requestId }, async (tx) => {
      const item = await this.items.lock(tx, scope.familyId, itemId);
      if (item === null || item.deletedAt !== null) throw inventoryNotFound('物品不存在');
      const inventory = await ensureInventoryRow(tx, this.items, scope.familyId, item, now);
      const existing = await lockLots(tx, scope.familyId, itemId);
      if (existing.length === 0 && Number(inventory.remaining) > 0) {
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
        quantity: input.quantity,
        note: input.note ?? null,
        now,
      });
      const refreshed = await lockLots(tx, scope.familyId, itemId);
      const remaining = lotsRemaining(refreshed);
      await updateInventoryAmounts(tx, {
        inventoryId: inventory.id,
        total: Number(inventory.total) + input.quantity,
        remaining,
        now,
      });
      await this.items.syncQuantity(tx, scope.familyId, itemId, remaining, now);
      await insertStockLog(tx, {
        familyId: scope.familyId,
        itemId,
        inventoryId: inventory.id,
        action: 'in',
        amount: input.quantity,
        note: input.note ?? null,
        requestId: meta.requestId,
        byMemberId: scope.memberId,
        now,
      });
      await insertInventoryAudit(tx, {
        familyId: scope.familyId,
        actorUserId: scope.userId,
        action: 'inventory.lot.create',
        entityId: itemId,
        summary: { quantity: input.quantity, remaining },
        requestId: meta.requestId,
        ip: meta.ip,
        userAgent: meta.userAgent,
        now,
      });
      return listLots(tx, scope.familyId, itemId);
    });
    return { lots: rows.map(lotDto) };
  }

  /** 修改批次（quantity=0 = 删除并写 adjust 流水）。 */
  async patchLot(
    scope: InventoryScope,
    itemId: string,
    lotId: string,
    input: {
      batchNo?: string | null | undefined;
      expiresAt?: string | null | undefined;
      quantity?: number | undefined;
      note?: string | null | undefined;
    },
    expectedVersion: number,
    meta: InventoryMeta,
  ): Promise<LotListResult> {
    const now = this.clock();
    const rows = await this.uow.run(this.scope(scope), { requestId: meta.requestId }, async (tx) => {
      const item = await this.items.lock(tx, scope.familyId, itemId);
      if (item === null || item.deletedAt !== null) throw inventoryNotFound('物品不存在');
      const inventory = await lockInventory(tx, scope.familyId, itemId);
      if (inventory === null) throw inventoryNotEnabled();
      const lot = await lockLot(tx, scope.familyId, itemId, lotId);
      if (lot === null) throw inventoryNotFound('批次不存在');
      if (lot.version !== expectedVersion) throw stockConflict(lot.version, Number(inventory.remaining));
      const oldQuantity = Number(lot.quantity);
      const targetQuantity = input.quantity ?? oldQuantity;
      if (targetQuantity === 0) {
        await tx.query('DELETE FROM item_lots WHERE id = $1', [lot.id]);
      } else {
        await updateLot(tx, {
          lotId: lot.id,
          batchNo: input.batchNo,
          expiresAt: input.expiresAt,
          quantity: input.quantity,
          note: input.note,
          now,
        });
      }
      const refreshed = await lockLots(tx, scope.familyId, itemId);
      const remaining = lotsRemaining(refreshed);
      const total = Math.max(Number(inventory.total) + (targetQuantity - oldQuantity), remaining);
      await updateInventoryAmounts(tx, { inventoryId: inventory.id, total, remaining, now });
      await this.items.syncQuantity(tx, scope.familyId, itemId, remaining, now);
      // 只改批次号/到期日/备注时不产生数量变化：stock_logs.amount CHECK 禁止 0 值流水，
      // 因此仅数量变化时记 adjust 流水（纯元数据编辑不写流水）。
      if (targetQuantity !== oldQuantity) {
        await insertStockLog(tx, {
          familyId: scope.familyId,
          itemId,
          inventoryId: inventory.id,
          action: 'adjust',
          amount: targetQuantity - oldQuantity,
          note: input.note ?? 'batch_adjust',
          requestId: meta.requestId,
          byMemberId: scope.memberId,
          now,
        });
      }
      await insertInventoryAudit(tx, {
        familyId: scope.familyId,
        actorUserId: scope.userId,
        action: 'inventory.lot.update',
        entityId: itemId,
        summary: { lotId, from: oldQuantity, to: targetQuantity, remaining },
        requestId: meta.requestId,
        ip: meta.ip,
        userAgent: meta.userAgent,
        now,
      });
      return refreshed;
    });
    return { lots: rows.map(lotDto) };
  }

  /** 删除批次（等价 quantity=0，写 adjust 流水）。 */
  async deleteLot(
    scope: InventoryScope,
    itemId: string,
    lotId: string,
    expectedVersion: number,
    meta: InventoryMeta,
  ): Promise<LotListResult> {
    return this.patchLot(scope, itemId, lotId, { quantity: 0 }, expectedVersion, meta);
  }

  /** FEFO 建议（只读，不修改批次/不产生流水）。 */
  async fefoSuggestion(scope: InventoryScope, itemId: string, amount: number): Promise<Record<string, unknown>> {
    await this.items.describe(scope, itemId);
    const lots = await listLots(this.uow.pool as unknown as Queryable, scope.familyId, itemId);
    const allocation = allocateFefo(
      lots.map((lot) => ({
        id: lot.id,
        quantity: Number(lot.quantity),
        expiresAt: lot.expires_at,
        createdAt: lot.created_at.toISOString(),
      })),
      amount,
    );
    const byId = new Map(lots.map((lot) => [lot.id, lot]));
    return {
      suggestions: allocation.allocations.map((entry) => {
        const lot = byId.get(entry.lotId)!;
        return {
          lotId: entry.lotId,
          batchNo: lot.batch_no,
          expiresAt: lot.expires_at,
          quantity: Number(lot.quantity),
          amount: entry.amount,
        };
      }),
    };
  }
}

/** 避免未使用导入（批次零数量校验语义等后续扩展占位）。 */
export function assertLotQuantity(quantity: number): void {
  if (!Number.isInteger(quantity) || quantity < 0) throw lotStateInvalid('批次数量必须为整数');
}
