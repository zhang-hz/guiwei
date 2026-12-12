import { randomUUID } from 'node:crypto';

import type { UnitChain } from '@guiwei/shared';

import { insertInventory, insertInventoryAudit, insertLot, insertStockLog } from './repository.js';
import {
  initialStockInvalid,
  lotConflict,
  lotStateInvalid,
  quantityManagedByInventory,
  unitChainInvalid,
  type Queryable,
} from './types.js';

/**
 * 创建物品时的初始库存与批次（items 创建事务内调用）。
 *
 * 职责：把 `CreateItemRequest.inventory` / `lots` 落为 `item_inventory` / `item_lots`，
 * 并按既有库存语义写一条 `in` 流水（note=`initial`）与 `inventory.initial` 审计；
 * `inventory` 非空时校验 `items.quantity = inventory.total`（INV-STOCK-6）与
 * `Σ lots.quantity = inventory.total`（INV-STOCK-1），`lots` 仅用于非库存型信息记录（ADR-140）。
 *
 * 边界：调用方已插入 items 行并在同一 UoW 内调用；本函数只做校验与库存域写入，
 * 不更新 items（quantity 由创建流程按契约写入），失败抛出可映射 Problem 的领域错误并整体回滚。
 *
 * 权威文档：`docs/architecture/backend/inventory-and-catalog.md` §3.4、§4、§5.3；
 * `docs/architecture/implementation/data-and-api.md` §7.6–§7.7；ADR-140。
 */

/** 初始库存入参（`CreateItemRequest.inventory` 的规范化形状）。 */
export interface InitialStockInventoryInput {
  /** 累计入账量（非负整数）。 */
  readonly total: number;
  /** 库存计量单位。 */
  readonly unit: string;
  /** 物品级低库存阈值覆盖（可空，缺省派生）。 */
  readonly lowThreshold?: number | null | undefined;
}

/** 初始批次入参（`CreateItemRequest.lots` 的规范化形状）。 */
export interface InitialStockLotInput {
  /** 批次号（可空）。 */
  readonly batchNo?: string | null | undefined;
  /** 到期自然日 `YYYY-MM-DD`（可空）。 */
  readonly expiresAt?: string | null | undefined;
  /** 批次数量（正整数）。 */
  readonly quantity: number;
  /** 备注（可空）。 */
  readonly note?: string | null | undefined;
}

/** 初始库存/批次写入入参。 */
export interface InitialStockInput {
  /** 家庭作用域。 */
  readonly familyId: string;
  /** 已插入的物品 id。 */
  readonly itemId: string;
  /** 物品 `quantity`（库存型必须等于 inventory.total）。 */
  readonly itemQuantity: number;
  /** 初始库存（null 表示非库存型，只记录批次信息）。 */
  readonly inventory: InitialStockInventoryInput | null;
  /** 初始批次（≤50）。 */
  readonly lots: readonly InitialStockLotInput[];
  /** 计量链；提供时校验 inventory.unit 等于 level 所指层的标签（INV-STOCK-7）。 */
  readonly packaging?: UnitChain | null | undefined;
  /** 请求标识（流水与审计）。 */
  readonly requestId: string;
  /** 操作者用户 id（审计 actor）。 */
  readonly actorUserId: string;
  /** 操作者成员 id（流水 byMember）。 */
  readonly actorMemberId: string;
  /** 客户端 IP（审计）。 */
  readonly ip?: string | undefined;
  /** 客户端 User-Agent（审计）。 */
  readonly userAgent?: string | undefined;
  /** 事务内统一时间（与物品创建同时间戳）。 */
  readonly now: Date;
}

/** 批次号长度上限（与 `CreateLotRequest` 一致）。 */
const MAX_BATCH_NO_LENGTH = 80;

/** 批次备注长度上限（与 `CreateLotRequest` 一致）。 */
const MAX_LOT_NOTE_LENGTH = 500;

/** 单批次数量上限（与 `CreateLotRequest` 一致）。 */
const MAX_LOT_QUANTITY = 999_999;

/** 初始批次数量上限（与 `CreateItemRequest.lots` 契约一致）。 */
const MAX_INITIAL_LOTS = 50;

/** 自然日格式（只接受 `YYYY-MM-DD`）。 */
const DATE_ONLY_PATTERN = /^\d{4}-\d{2}-\d{2}$/u;

/** 规范化后的批次（写入形状）。 */
interface NormalizedLot {
  readonly batchNo: string | null;
  readonly expiresAt: string | null;
  readonly quantity: number;
  readonly note: string | null;
}

/**
 * 写入初始库存与批次（调用方事务内）。
 *
 * @param tx 事务执行器。
 * @param input 家庭/物品/初始库存与批次。
 * @throws InventoryDomainError 422 `QUANTITY_MANAGED_BY_INVENTORY`/`VALIDATION_FAILED`/
 * `LOT_STATE_INVALID`/`UNIT_CHAIN_INVALID`，或 409 `CONFLICT`（批次号 + 到期日重复）。
 * @remarks 先完成全部校验再写入；批次重复在写库前拦截，避免触发唯一约束后事务进入 aborted 状态。
 */
export async function applyInitialStock(tx: Queryable, input: InitialStockInput): Promise<void> {
  if (input.lots.length > MAX_INITIAL_LOTS) {
    throw initialStockInvalid(`初始批次最多 ${MAX_INITIAL_LOTS} 条`);
  }
  const lots = input.lots.map((lot, index) => normalizeLot(lot, index));
  const inventory = input.inventory;
  if (inventory === null && lots.length === 0) return;

  assertDistinctLots(lots);
  if (inventory === null) {
    // ADR-140：非库存型物品的批次只记录批号/到期/数量信息，不建库存聚合、不写库存流水。
    for (const lot of lots) {
      await insertLot(tx, {
        id: randomUUID(),
        familyId: input.familyId,
        itemId: input.itemId,
        batchNo: lot.batchNo,
        expiresAt: lot.expiresAt,
        quantity: lot.quantity,
        note: lot.note,
        now: input.now,
      });
    }
    return;
  }

  const total = normalizeInventoryTotal(inventory.total);
  assertQuantityManagedByInventory(input.itemQuantity, total);
  const lotTotal = lots.reduce((sum, lot) => sum + lot.quantity, 0);
  // INV-STOCK-1：有批次行时 remaining = Σ lots，且创建时两者都必须等于累计入账量。
  if (lots.length > 0 && lotTotal !== total) {
    throw initialStockInvalid(`批次合计 ${lotTotal} 与库存总量 ${total} 不一致`);
  }
  const remaining = lots.length > 0 ? lotTotal : total;
  assertInventoryUnit(inventory.unit, input.packaging ?? null);
  const lowThreshold = normalizeLowThreshold(inventory.lowThreshold);

  const inventoryRow = await insertInventory(tx, {
    id: randomUUID(),
    familyId: input.familyId,
    itemId: input.itemId,
    total,
    remaining,
    unit: inventory.unit,
    lowThreshold,
    now: input.now,
  });
  for (const lot of lots) {
    await insertLot(tx, {
      id: randomUUID(),
      familyId: input.familyId,
      itemId: input.itemId,
      batchNo: lot.batchNo,
      expiresAt: lot.expiresAt,
      quantity: lot.quantity,
      note: lot.note,
      now: input.now,
    });
  }
  // 既有库存语义：数量变化写一条不可变流水；创建时的整笔入账用 `in` + note=`initial`。
  await insertStockLog(tx, {
    familyId: input.familyId,
    itemId: input.itemId,
    inventoryId: inventoryRow.id,
    action: 'in',
    amount: total,
    note: INITIAL_STOCK_LOG_NOTE,
    requestId: input.requestId,
    byMemberId: input.actorMemberId,
    now: input.now,
  });
  await insertInventoryAudit(tx, {
    familyId: input.familyId,
    actorUserId: input.actorUserId,
    action: INITIAL_STOCK_AUDIT_ACTION,
    entityId: input.itemId,
    summary: { total, remaining, unit: inventory.unit, lots: lots.length, source: 'item_create' },
    requestId: input.requestId,
    ip: input.ip,
    userAgent: input.userAgent,
    now: input.now,
  });
}

/** 创建初始库存流水的备注（与既有批次初始化用语一致）。 */
export const INITIAL_STOCK_LOG_NOTE = 'initial';

/** 创建初始库存的审计动作（与 `inventory.*` 既有命名一致）。 */
export const INITIAL_STOCK_AUDIT_ACTION = 'inventory.initial';

/**
 * 校验并规范化单个批次。
 *
 * @param lot 输入批次。
 * @param index 批次下标（错误信息定位用）。
 * @returns 写入形状（可空字段归一为 null）。
 * @throws InventoryDomainError 422 `LOT_STATE_INVALID`（数量/日期/长度非法）。
 */
function normalizeLot(lot: InitialStockLotInput, index: number): NormalizedLot {
  const position = index + 1;
  if (!Number.isInteger(lot.quantity) || lot.quantity < 1 || lot.quantity > MAX_LOT_QUANTITY) {
    throw lotStateInvalid(`第 ${position} 个批次的数量必须是 1–${MAX_LOT_QUANTITY} 的整数`);
  }
  const batchNo = typeof lot.batchNo === 'string' ? lot.batchNo.trim() : '';
  if (batchNo.length > MAX_BATCH_NO_LENGTH) {
    throw lotStateInvalid(`第 ${position} 个批次的批次号最多 ${MAX_BATCH_NO_LENGTH} 个字符`);
  }
  const note = typeof lot.note === 'string' ? lot.note : null;
  if (note !== null && note.length > MAX_LOT_NOTE_LENGTH) {
    throw lotStateInvalid(`第 ${position} 个批次的备注最多 ${MAX_LOT_NOTE_LENGTH} 个字符`);
  }
  return {
    batchNo: batchNo === '' ? null : batchNo,
    expiresAt: normalizeExpiresAt(lot.expiresAt, position),
    quantity: lot.quantity,
    note,
  };
}

/**
 * 校验批次到期日（自然日，拒绝 `2026-02-30` 这类日历非法值）。
 *
 * @param value 原始字符串（可空）。
 * @param position 批次序号（从 1 开始）。
 * @returns `YYYY-MM-DD` 或 null。
 * @throws InventoryDomainError 422 `LOT_STATE_INVALID`。
 */
function normalizeExpiresAt(value: string | null | undefined, position: number): string | null {
  if (value === null || value === undefined) return null;
  const trimmed = value.trim();
  if (trimmed === '') return null;
  if (!DATE_ONLY_PATTERN.test(trimmed)) {
    throw lotStateInvalid(`第 ${position} 个批次的到期日「${value}」格式非法，应为 YYYY-MM-DD`);
  }
  const [yearText, monthText, dayText] = trimmed.split('-');
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    throw lotStateInvalid(`第 ${position} 个批次的到期日「${value}」不是合法自然日`);
  }
  return trimmed;
}

/**
 * 校验同一请求内的批次号 + 到期日唯一（对应 `item_lots` 唯一约束）。
 *
 * @param lots 规范化后的批次。
 * @throws InventoryDomainError 409 `CONFLICT`。
 * @remarks `batch_no` 与 `expires_at` 均可空；数据库使用 `UNIQUE NULLS NOT DISTINCT`，
 * 因此两个「无批次号 + 无到期日」的批次同样视为重复。
 */
function assertDistinctLots(lots: readonly NormalizedLot[]): void {
  const seen = new Set<string>();
  for (const lot of lots) {
    const key = `${lot.batchNo ?? ''}\u0000${lot.expiresAt ?? ''}`;
    if (seen.has(key)) {
      throw lotConflict(
        `同一批次号与到期日的批次重复：${lot.batchNo ?? '（无批次号）'} / ${lot.expiresAt ?? '（无到期日）'}`,
      );
    }
    seen.add(key);
  }
}

/**
 * 校验库存总量为非负整数。
 *
 * @param total 输入总量。
 * @returns 规范化总量。
 * @throws InventoryDomainError 422 `VALIDATION_FAILED`。
 */
function normalizeInventoryTotal(total: number): number {
  if (!Number.isInteger(total) || total < 0) {
    throw initialStockInvalid('库存总量必须是非负整数');
  }
  return total;
}

/**
 * 校验库存型物品的 `quantity` 与库存总量一致（INV-STOCK-6）。
 *
 * @param itemQuantity 物品数量（契约字段）。
 * @param total 库存累计入账量。
 * @throws InventoryDomainError 422 `QUANTITY_MANAGED_BY_INVENTORY`。
 */
function assertQuantityManagedByInventory(itemQuantity: number, total: number): void {
  if (itemQuantity !== total) {
    throw quantityManagedByInventory(
      `库存型物品的 quantity 由库存派生，必须等于 inventory.total（quantity=${itemQuantity}，inventory.total=${total}）`,
    );
  }
}

/**
 * 校验库存单位（提供计量链时必须是 level 所指层的标签，INV-STOCK-7）。
 *
 * @param unit 库存计量单位。
 * @param packaging 计量链（可空）。
 * @throws InventoryDomainError 422 `UNIT_CHAIN_INVALID`。
 */
function assertInventoryUnit(unit: string, packaging: UnitChain | null): void {
  if (packaging === null) return;
  const levelLabel = packaging[packaging.level];
  if (unit !== levelLabel) {
    throw unitChainInvalid(
      `库存单位「${unit}」必须是计量链 ${packaging.level} 层的「${levelLabel}」`,
    );
  }
}

/**
 * 校验低库存阈值（非负整数或空）。
 *
 * @param lowThreshold 输入阈值。
 * @returns 规范化阈值。
 * @throws InventoryDomainError 422 `VALIDATION_FAILED`。
 */
function normalizeLowThreshold(lowThreshold: number | null | undefined): number | null {
  if (lowThreshold === null || lowThreshold === undefined) return null;
  if (!Number.isInteger(lowThreshold) || lowThreshold < 0) {
    throw initialStockInvalid('低库存阈值必须是非负整数');
  }
  return lowThreshold;
}
