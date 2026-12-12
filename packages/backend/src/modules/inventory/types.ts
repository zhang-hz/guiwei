import type { QueryFn } from '../../db/query.js';

/**
 * 库存与批次域类型、错误与端口。
 *
 * 职责：`item_inventory`/`item_lots`/`stock_logs` 的行类型、DTO 映射、领域错误与物品端口；
 * 库存写入只经 InventoryService/LotService 的原子处理器（行锁 + 版本 + 同事务流水）。
 *
 * 边界：本模块不直读/写 `items` 表；物品行锁、数量同步与 ItemDTO 描述经 {@link InventoryItemPort}
 * 由 items 模块实现（BIM-4）。批次不可变（数量/有效期变更走 PATCH 并写 adjust 流水）。
 *
 * 权威文档：`docs/architecture/implementation/data-and-api.md` §7.7、§3.2；
 * `docs/architecture/backend/inventory-and-catalog.md` §4–§5.5。
 */

/** 可执行查询的最小接口。 */
export type Queryable = { query: QueryFn };

/** 库存作用域（成员）。 */
export interface InventoryScope {
  readonly familyId: string;
  readonly userId: string;
  readonly memberId: string;
  readonly role: 'owner' | 'admin' | 'editor' | 'viewer' | 'child';
}

/** 请求元信息。 */
export interface InventoryMeta {
  readonly requestId: string;
  readonly ip?: string | undefined;
  readonly userAgent?: string | undefined;
}

/** 库存行。 */
export interface InventoryRow {
  id: string;
  family_id: string;
  item_id: string;
  total: string;
  remaining: string;
  unit: string;
  low_threshold: string | null;
  version: number;
  created_at: Date;
  updated_at: Date;
}

/** 批次行。 */
export interface LotRow {
  id: string;
  family_id: string;
  item_id: string;
  batch_no: string | null;
  expires_at: string | null;
  quantity: string;
  note: string | null;
  version: number;
  created_at: Date;
  updated_at: Date;
}

/** 库存流水行（join 成员展示名）。 */
export interface StockLogRow {
  id: string;
  family_id: string;
  item_id: string;
  inventory_id: string;
  action: 'in' | 'out' | 'adjust';
  amount: string;
  note: string | null;
  request_id: string;
  by_member_id: string | null;
  created_at: Date;
  display_name: string | null;
}

/** 物品库存快照（items 模块提供；只读 + 原子数量同步）。 */
export interface InventoryItemSnapshot {
  readonly id: string;
  readonly version: number;
  readonly quantity: number;
  readonly unit: string;
  readonly status: string;
  readonly expiresAt: string | null;
  readonly deletedAt: string | null;
}

/** 物品端口（items 模块实现）：库存模块不直读写 items 表。 */
export interface InventoryItemPort {
  /** 家庭作用域内按 id 锁定物品行（FOR UPDATE），不存在/软删返回 null。 */
  lock(tx: Queryable, familyId: string, itemId: string): Promise<InventoryItemSnapshot | null>;
  /** 同步 items.quantity=remaining 并递增版本；返回更新后快照。 */
  syncQuantity(
    tx: Queryable,
    familyId: string,
    itemId: string,
    quantity: number,
    now: Date,
  ): Promise<InventoryItemSnapshot>;
  /** 读取完整 ItemDTO（StockMutationResponse.item，事务内或事务后均可）。 */
  describe(scope: InventoryScope, itemId: string): Promise<Record<string, unknown>>;
  /** 家庭低库存比例与临期窗口（来自家庭设置；缺省用共享默认值）。 */
  inventorySettings?(familyId: string): Promise<{ lowRatio: number; expiringWarnDays: number }>;
}

/** 库存域错误（可映射为 Problem+JSON）。 */
export class InventoryDomainError extends Error {
  /** 稳定错误码。 */
  readonly code: string;
  /** HTTP 状态码。 */
  readonly statusCode: number;
  /** 可读详情。 */
  readonly detail: string;
  /** Problem 扩展字段（remaining/requested/currentVersion）。 */
  readonly extension: Record<string, unknown>;

  /**
   * @param code 共享错误码。
   * @param detail 详情。
   * @param statusCode HTTP 状态码（由 catalog 决定，可覆盖）。
   * @param extension Problem 扩展字段。
   */
  constructor(code: string, detail: string, statusCode: number, extension: Record<string, unknown> = {}) {
    super(`${code}: ${detail}`);
    this.name = 'InventoryDomainError';
    this.code = code;
    this.statusCode = statusCode;
    this.detail = detail;
    this.extension = extension;
  }
}

/** 库存能力不存在（非库存型物品调用库存操作）。 */
export function inventoryNotEnabled(detail = '物品没有库存能力'): InventoryDomainError {
  return new InventoryDomainError('INVENTORY_NOT_ENABLED', detail, 422);
}

/** 超量取用（不截断；携带 remaining/requested）。 */
export function stockInsufficient(remaining: number, requested: number): InventoryDomainError {
  return new InventoryDomainError('STOCK_INSUFFICIENT', '库存不足，不能截断扣减', 409, {
    remaining,
    requested,
  });
}

/** 库存并发/版本冲突（携带当前版本）。 */
export function stockConflict(currentVersion: number, remaining?: number): InventoryDomainError {
  return new InventoryDomainError('STOCK_CONFLICT', '库存版本已变化，请刷新后重试', 409, {
    currentVersion,
    ...(remaining === undefined ? {} : { current: { version: currentVersion, remaining } }),
  });
}

/** 批次非法（数量/有效期/归零删除）。 */
export function lotStateInvalid(detail: string): InventoryDomainError {
  return new InventoryDomainError('LOT_STATE_INVALID', detail, 422);
}

/** 库存型物品的 quantity 由库存派生（创建时与 inventory.total 不一致；INV-STOCK-6）。 */
export function quantityManagedByInventory(detail: string): InventoryDomainError {
  return new InventoryDomainError('QUANTITY_MANAGED_BY_INVENTORY', detail, 422);
}

/** 初始库存/批次入参非法（合计、阈值等可读校验失败）。 */
export function initialStockInvalid(detail: string): InventoryDomainError {
  return new InventoryDomainError('VALIDATION_FAILED', detail, 422);
}

/** 初始批次唯一冲突（同一物品的批次号 + 到期日重复）。 */
export function lotConflict(detail: string): InventoryDomainError {
  return new InventoryDomainError('CONFLICT', detail, 409);
}

/** 计量链非法（拆零）。 */
export function unitChainInvalid(detail: string): InventoryDomainError {
  return new InventoryDomainError('UNIT_CHAIN_INVALID', detail, 422);
}

/** 资源不存在（物品/批次；跨家庭统一 404）。 */
export function inventoryNotFound(detail = '资源不存在'): InventoryDomainError {
  return new InventoryDomainError('NOT_FOUND', detail, 404);
}

/** 库存 DTO（`InventoryDTO`）。 */
export function inventoryDto(row: InventoryRow, threshold: number): Record<string, unknown> {
  return {
    itemId: row.item_id,
    total: Number(row.total),
    remaining: Number(row.remaining),
    unit: row.unit,
    lowThreshold: row.low_threshold === null ? null : Number(row.low_threshold),
    effectiveThreshold: threshold,
    low: Number(row.remaining) <= threshold,
    version: row.version,
    updatedAt: row.updated_at.toISOString(),
  };
}

/** 批次 DTO（`LotDTO`）。 */
export function lotDto(row: LotRow): Record<string, unknown> {
  return {
    id: row.id,
    batchNo: row.batch_no,
    expiresAt: row.expires_at,
    quantity: Number(row.quantity),
    note: row.note,
    version: row.version,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

/** 流水 DTO（`StockLog`）。 */
export function stockLogDto(row: StockLogRow): Record<string, unknown> {
  return {
    id: row.id,
    action: row.action,
    amount: Number(row.amount),
    note: row.note,
    requestId: row.request_id,
    byMember:
      row.by_member_id === null
        ? null
        : { id: row.by_member_id, displayName: row.display_name ?? '成员' },
    at: row.created_at.toISOString(),
  };
}
