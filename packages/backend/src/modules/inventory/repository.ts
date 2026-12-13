import { randomUUID } from 'node:crypto';

import type {
  InventoryRow,
  LotRow,
  Queryable,
  StockLogRow,
} from './types.js';

/**
 * 库存与批次仓储（item_inventory / item_lots / stock_logs / audit_logs）。
 *
 * 职责：行锁、计数汇总、流水追加与游标列表；所有时间由调用方传入，事务边界由 service 的 UoW 决定。
 *
 * 边界：不读写 items 表（由 {@link import('./types.js').InventoryItemPort} 负责）；流水只追加。
 *
 * 权威文档：`data-and-api.md` §7.7；`inventory-and-catalog.md` §4–§5.5。
 */

/** 读取库存行。 */
export async function findInventory(
  db: Queryable,
  familyId: string,
  itemId: string,
): Promise<InventoryRow | null> {
  const result = await db.query<InventoryRow>(
    'SELECT * FROM item_inventory WHERE family_id = $1 AND item_id = $2',
    [familyId, itemId],
  );
  return result.rows[0] ?? null;
}

/** 锁定库存行（FOR UPDATE）。 */
export async function lockInventory(
  db: Queryable,
  familyId: string,
  itemId: string,
): Promise<InventoryRow | null> {
  const result = await db.query<InventoryRow>(
    'SELECT * FROM item_inventory WHERE family_id = $1 AND item_id = $2 FOR UPDATE',
    [familyId, itemId],
  );
  return result.rows[0] ?? null;
}

/** 新建库存行（首次库存操作时初始化；`lowThreshold` 缺省为派生阈值）。 */
export async function insertInventory(
  db: Queryable,
  input: {
    id: string;
    familyId: string;
    itemId: string;
    total: number;
    remaining: number;
    unit: string;
    lowThreshold?: number | null | undefined;
    now: Date;
  },
): Promise<InventoryRow> {
  const result = await db.query<InventoryRow>(
    `INSERT INTO item_inventory
       (id, family_id, item_id, total, remaining, unit, low_threshold, version, created_at, updated_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,1,$8,$8)
     RETURNING *`,
    [
      input.id,
      input.familyId,
      input.itemId,
      input.total,
      input.remaining,
      input.unit,
      input.lowThreshold ?? null,
      input.now,
    ],
  );
  return result.rows[0]!;
}

/** 更新库存数量（total/remaining 同时写；版本递增）。 */
export async function updateInventoryAmounts(
  db: Queryable,
  input: { inventoryId: string; total: number; remaining: number; now: Date },
): Promise<InventoryRow> {
  const result = await db.query<InventoryRow>(
    `UPDATE item_inventory
        SET total = $2, remaining = $3, version = version + 1, updated_at = $4
      WHERE id = $1
      RETURNING *`,
    [input.inventoryId, input.total, input.remaining, input.now],
  );
  return result.rows[0]!;
}

/** 更新低库存阈值（null 表示回到派生值；版本递增）。 */
export async function updateInventoryThreshold(
  db: Queryable,
  input: { inventoryId: string; lowThreshold: number | null; now: Date },
): Promise<InventoryRow> {
  const result = await db.query<InventoryRow>(
    `UPDATE item_inventory
        SET low_threshold = $2, version = version + 1, updated_at = $3
      WHERE id = $1
      RETURNING *`,
    [input.inventoryId, input.lowThreshold, input.now],
  );
  return result.rows[0]!;
}

/** 列出物品批次（到期日 NULLS LAST + 创建时间；`expires_at` 以自然日文本返回）。 */
export async function listLots(db: Queryable, familyId: string, itemId: string): Promise<LotRow[]> {
  const result = await db.query<LotRow>(
    `SELECT id, family_id, item_id, batch_no, expires_at::text, quantity, note, version, created_at, updated_at
       FROM item_lots
      WHERE family_id = $1 AND item_id = $2
      ORDER BY expires_at ASC NULLS LAST, created_at ASC, id ASC`,
    [familyId, itemId],
  );
  return result.rows;
}

/** 锁定物品全部批次（FOR UPDATE；`expires_at` 以自然日文本返回）。 */
export async function lockLots(db: Queryable, familyId: string, itemId: string): Promise<LotRow[]> {
  const result = await db.query<LotRow>(
    `SELECT id, family_id, item_id, batch_no, expires_at::text, quantity, note, version, created_at, updated_at
       FROM item_lots
      WHERE family_id = $1 AND item_id = $2
      ORDER BY expires_at ASC NULLS LAST, created_at ASC, id ASC
      FOR UPDATE`,
    [familyId, itemId],
  );
  return result.rows;
}

/** 锁定单个批次。 */
export async function lockLot(
  db: Queryable,
  familyId: string,
  itemId: string,
  lotId: string,
): Promise<LotRow | null> {
  const result = await db.query<LotRow>(
    `SELECT id, family_id, item_id, batch_no, expires_at::text, quantity, note, version, created_at, updated_at
       FROM item_lots WHERE id = $1 AND family_id = $2 AND item_id = $3 FOR UPDATE`,
    [lotId, familyId, itemId],
  );
  return result.rows[0] ?? null;
}

/** 批次数量汇总。 */
export function sumLotsQuantity(lots: readonly LotRow[]): number {
  return lots.reduce((sum, lot) => sum + Number(lot.quantity), 0);
}

/** 插入批次。 */
export async function insertLot(
  db: Queryable,
  input: {
    id: string;
    familyId: string;
    itemId: string;
    batchNo: string | null;
    expiresAt: string | null;
    quantity: number;
    note: string | null;
    now: Date;
  },
): Promise<LotRow> {
  const result = await db.query<LotRow>(
    `INSERT INTO item_lots (id, family_id, item_id, batch_no, expires_at, quantity, note, version, created_at, updated_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,1,$8,$8)
     RETURNING *`,
    [input.id, input.familyId, input.itemId, input.batchNo, input.expiresAt, input.quantity, input.note, input.now],
  );
  return result.rows[0]!;
}

/** 更新批次（数量/批次号/有效期/备注；版本递增）。 */
export async function updateLot(
  db: Queryable,
  input: {
    lotId: string;
    batchNo?: string | null | undefined;
    expiresAt?: string | null | undefined;
    quantity?: number | undefined;
    note?: string | null | undefined;
    now: Date;
  },
): Promise<LotRow> {
  const result = await db.query<LotRow>(
    `UPDATE item_lots
        SET batch_no = COALESCE($2, batch_no),
            expires_at = $3,
            quantity = COALESCE($4, quantity),
            note = COALESCE($5, note),
            version = version + 1,
            updated_at = $6
      WHERE id = $1
      RETURNING *`,
    [input.lotId, input.batchNo ?? null, input.expiresAt ?? null, input.quantity ?? null, input.note ?? null, input.now],
  );
  return result.rows[0]!;
}

/** 删除批次。 */
export async function deleteLot(db: Queryable, lotId: string): Promise<void> {
  await db.query('DELETE FROM item_lots WHERE id = $1', [lotId]);
}

/** 追加库存流水。 */
export async function insertStockLog(
  db: Queryable,
  input: {
    familyId: string;
    itemId: string;
    inventoryId: string;
    action: 'in' | 'out' | 'adjust';
    amount: number;
    note: string | null;
    requestId: string;
    byMemberId: string | null;
    now: Date;
  },
): Promise<StockLogRow> {
  const result = await db.query<StockLogRow>(
    `INSERT INTO stock_logs
       (id, family_id, item_id, inventory_id, action, amount, note, request_id, by_member_id, created_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
     RETURNING *`,
    [
      randomUUID(), input.familyId, input.itemId, input.inventoryId, input.action,
      input.amount, input.note, input.requestId, input.byMemberId, input.now,
    ],
  );
  return { ...result.rows[0]!, display_name: null };
}

/** 分页读取流水（时间倒序；offset 游标）。 */
export async function listStockLogs(
  db: Queryable,
  familyId: string,
  itemId: string,
  limit: number,
  offset: number,
): Promise<StockLogRow[]> {
  const result = await db.query<StockLogRow>(
    `SELECT s.*, u.display_name
       FROM stock_logs s LEFT JOIN users u ON u.id = s.by_member_id
      WHERE s.family_id = $1 AND s.item_id = $2
      ORDER BY s.created_at DESC, s.id DESC
      LIMIT $3 OFFSET $4`,
    [familyId, itemId, limit, offset],
  );
  return result.rows;
}

/** 统计流水条数。 */
export async function countStockLogs(db: Queryable, familyId: string, itemId: string): Promise<number> {
  const result = await db.query<{ count: string }>(
    'SELECT count(*)::text AS count FROM stock_logs WHERE family_id = $1 AND item_id = $2',
    [familyId, itemId],
  );
  return Number(result.rows[0]?.count ?? '0');
}

/** 写审计（库存操作与流水同事务）。 */
export async function insertInventoryAudit(
  db: Queryable,
  input: {
    familyId: string;
    actorUserId: string;
    action: string;
    entityId: string;
    summary: Record<string, unknown>;
    requestId: string;
    ip?: string | undefined;
    userAgent?: string | undefined;
    now: Date;
  },
): Promise<void> {
  await db.query(
    `INSERT INTO audit_logs
       (id, family_id, actor_user_id, action, entity_type, entity_id, result, summary, request_id, ip, user_agent, created_at)
     VALUES ($1,$2,$3,$4,'item',$5,'success',$6::jsonb,$7,$8::inet,$9,$10)`,
    [
      randomUUID(), input.familyId, input.actorUserId, input.action, input.entityId,
      JSON.stringify(input.summary), input.requestId, input.ip ?? null, input.userAgent ?? null, input.now,
    ],
  );
}
