import type { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createUnitOfWork, type UnitOfWork } from '../../src/db/uow.js';
import { InventoryService } from '../../src/modules/inventory/inventory-service.js';
import {
  INITIAL_STOCK_AUDIT_ACTION,
  INITIAL_STOCK_LOG_NOTE,
} from '../../src/modules/inventory/initial-stock.js';
import { LotService } from '../../src/modules/inventory/lot-service.js';
import type { InventoryItemPort, InventoryScope } from '../../src/modules/inventory/types.js';
import { ItemService } from '../../src/modules/items/service.js';
import { createFamilyFixture, prepareMigratedDatabase, closeTestPool } from '../support/database-fixture.js';

/**
 * 创建物品时的初始库存与批次（task-148 / REQ-0352 后端链路）。
 *
 * 覆盖：库存型创建（inventory + 多条批次，同事务、初始流水与审计、items.version 不变）、
 * 非库存型仅批次（ADR-140，不建库存聚合）、校验失败（422）与唯一冲突（409）整体回滚、
 * 计量链单位校验、GET 详情/库存/流水回填。
 */

let pool: Pool;
let uow: UnitOfWork;
let items: ItemService;
let inventory: InventoryService;
let lots: LotService;
let scope: InventoryScope;

beforeAll(async () => {
  pool = await prepareMigratedDatabase();
  uow = createUnitOfWork({ pool });
  let inventoryRef: InventoryService | undefined;
  items = new ItemService({
    uow,
    placement: {
      async resolve() {
        return { cabinetId: null, cellId: null, containerId: null, cellKey: null };
      },
    },
    inventory: {
      read: (familyId, itemId, tx) => inventoryRef!.readForItem(familyId, itemId, tx),
    },
  });
  const itemPort: InventoryItemPort = {
    lock: (tx, familyId, itemId) => items.lockInventoryItem(tx, familyId, itemId),
    syncQuantity: (tx, familyId, itemId, quantity, now) =>
      items.syncInventoryQuantity(tx, familyId, itemId, quantity, now),
    describe: (itemScope, itemId) => items.describeItem(itemScope as never, itemId),
  };
  inventory = new InventoryService({ uow, items: itemPort });
  inventoryRef = inventory;
  lots = new LotService({ uow, items: itemPort });
  const family = await createFamilyFixture(pool);
  scope = {
    familyId: family.familyId,
    userId: family.userId,
    memberId: family.memberId,
    role: 'owner',
  };
});

afterAll(async () => {
  await closeTestPool(pool);
});

/** 创建物品并返回 DTO（强类型仅取用到的字段）。 */
async function createItem(input: Record<string, unknown>, requestId: string): Promise<{
  id: string;
  version: number;
  quantity: number;
  unit: string;
  inventory: Record<string, unknown> | null;
  lots: Array<Record<string, unknown>>;
}> {
  const result = (await items.create(scope, input as never, { requestId })) as {
    item: {
      id: string;
      version: number;
      quantity: number;
      unit: string;
      inventory: Record<string, unknown> | null;
      lots: Array<Record<string, unknown>>;
    };
  };
  return result.item;
}

/** 按名称统计 items 行（校验失败回滚断言）。 */
async function countItemsByName(name: string): Promise<number> {
  const result = await pool.query<{ count: string }>(
    'SELECT count(*)::text AS count FROM items WHERE family_id = $1 AND name = $2',
    [scope.familyId, name],
  );
  return Number(result.rows[0]?.count ?? '0');
}

/** 读取物品库存流水条目。 */
async function stockLogs(itemId: string): Promise<Array<Record<string, unknown>>> {
  const result = await inventory.listLogs(scope, itemId, undefined, 20);
  return result.items as Array<Record<string, unknown>>;
}

describe('创建物品的初始库存与批次（task-148）', () => {
  it('库存型：inventory + 多条批次同事务落库，写初始流水/审计且 version=1', async () => {
    const created = await createItem(
      {
        name: '初始库存洗衣液',
        quantity: 10,
        unit: '件',
        placement: { inbox: true },
        inventory: { total: 10, unit: '件' },
        lots: [
          { batchNo: 'B-早', expiresAt: '2027-06-30', quantity: 4, note: '先到' },
          { batchNo: 'B-晚', expiresAt: null, quantity: 6 },
        ],
      },
      'initial-stock-create-1',
    );

    expect(created.version).toBe(1);
    expect(created.quantity).toBe(10);
    expect(created.inventory).toMatchObject({
      total: 10,
      remaining: 10,
      unit: '件',
      lowThreshold: null,
      version: 1,
    });
    expect(created.lots).toHaveLength(2);
    expect(created.lots.reduce((sum, lot) => sum + Number(lot['quantity']), 0)).toBe(10);

    // 详情（事务外读取）与创建响应一致。
    const detail = (await items.get(scope, created.id)) as {
      item: { quantity: number; inventory: Record<string, unknown> | null; lots: Array<Record<string, unknown>> };
    };
    expect(detail.item.quantity).toBe(10);
    expect(detail.item.inventory).toMatchObject({ total: 10, remaining: 10, unit: '件' });
    expect(detail.item.lots).toHaveLength(2);

    // 库存接口与流水：创建时的整笔入账 = 一条 `in` + note=initial。
    const stock = (await inventory.getInventory(scope, created.id)) as {
      inventory: { total: number; remaining: number; version: number };
    };
    expect(stock.inventory).toMatchObject({ total: 10, remaining: 10, version: 1 });
    const logs = await stockLogs(created.id);
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({
      action: 'in',
      amount: 10,
      note: INITIAL_STOCK_LOG_NOTE,
      requestId: 'initial-stock-create-1',
    });

    // 批次接口按到期日排序（NULLS LAST）。
    const listed = (await lots.listLots(scope, created.id)) as {
      lots: Array<{ batchNo: string | null; expiresAt: string | null; quantity: number }>;
    };
    expect(listed.lots.map((lot) => [lot.batchNo, lot.expiresAt, lot.quantity])).toEqual([
      ['B-早', '2027-06-30', 4],
      ['B-晚', null, 6],
    ]);

    // 审计与库存不变量（remaining = Σ lots；quantity = remaining）。
    const audit = await pool.query<{ count: string }>(
      'SELECT count(*)::text AS count FROM audit_logs WHERE family_id = $1 AND action = $2 AND entity_id = $3',
      [scope.familyId, INITIAL_STOCK_AUDIT_ACTION, created.id],
    );
    expect(Number(audit.rows[0]?.count ?? '0')).toBe(1);
    const invariant = await pool.query<{ total: string; remaining: string; lot_sum: string }>(
      `SELECT i.total::text, i.remaining::text,
              (SELECT COALESCE(sum(quantity), 0)::text FROM item_lots l WHERE l.item_id = i.item_id) AS lot_sum
         FROM item_inventory i WHERE i.item_id = $1`,
      [created.id],
    );
    expect(invariant.rows[0]).toBeDefined();
    expect(Number(invariant.rows[0]!.total)).toBe(10);
    expect(Number(invariant.rows[0]!.remaining)).toBe(10);
    expect(Number(invariant.rows[0]!.lot_sum)).toBe(10);
  });

  it('仅批次（无 inventory）：非库存型物品，不建库存聚合但批次可读（ADR-140）', async () => {
    const created = await createItem(
      {
        name: '仅记批次的茶叶',
        quantity: 5,
        unit: '件',
        placement: { inbox: true },
        lots: [
          { batchNo: '春茶', expiresAt: '2027-04-01', quantity: 2, note: '信息记录' },
          { batchNo: null, expiresAt: null, quantity: 3 },
        ],
      },
      'initial-stock-lots-only',
    );

    expect(created.version).toBe(1);
    expect(created.quantity).toBe(5);
    expect(created.inventory).toBeNull();
    expect(created.lots).toHaveLength(2);

    const aggregate = await pool.query('SELECT 1 FROM item_inventory WHERE item_id = $1', [created.id]);
    expect(aggregate.rowCount).toBe(0);
    await expect(inventory.getInventory(scope, created.id)).rejects.toMatchObject({
      code: 'INVENTORY_NOT_ENABLED',
      statusCode: 422,
    });
    expect(await stockLogs(created.id)).toHaveLength(0);
    const listed = (await lots.listLots(scope, created.id)) as { lots: Array<Record<string, unknown>> };
    expect(listed.lots).toHaveLength(2);
  });

  it('校验失败整体回滚：合计/quantity 不一致 422，日期/数量非法 422，重复批次 409', async () => {
    const cases: Array<{
      name: string;
      input: Record<string, unknown>;
      code: string;
      status: number;
    }> = [
      {
        name: '库存总量与 quantity 不一致',
        input: {
          quantity: 10,
          inventory: { total: 8, unit: '件' },
          lots: [{ quantity: 8 }],
        },
        code: 'QUANTITY_MANAGED_BY_INVENTORY',
        status: 422,
      },
      {
        name: '批次合计与库存总量不一致',
        input: {
          quantity: 10,
          inventory: { total: 10, unit: '件' },
          lots: [{ batchNo: 'A', quantity: 8 }],
        },
        code: 'VALIDATION_FAILED',
        status: 422,
      },
      {
        name: '到期日不是合法自然日',
        input: {
          quantity: 2,
          inventory: { total: 2, unit: '件' },
          lots: [{ batchNo: 'A', expiresAt: '2027-02-30', quantity: 2 }],
        },
        code: 'LOT_STATE_INVALID',
        status: 422,
      },
      {
        name: '到期日格式非法',
        input: { quantity: 1, lots: [{ batchNo: 'A', expiresAt: '2027/02/01', quantity: 1 }] },
        code: 'LOT_STATE_INVALID',
        status: 422,
      },
      {
        name: '批次数量为 0',
        input: { quantity: 1, lots: [{ batchNo: 'A', quantity: 0 }] },
        code: 'LOT_STATE_INVALID',
        status: 422,
      },
      {
        name: '批次数量非整数',
        input: { quantity: 1, lots: [{ batchNo: 'A', quantity: 1.5 }] },
        code: 'LOT_STATE_INVALID',
        status: 422,
      },
      {
        name: '批次号 + 到期日重复',
        input: {
          quantity: 2,
          lots: [
            { batchNo: 'DUP', expiresAt: '2027-01-01', quantity: 1 },
            { batchNo: 'DUP', expiresAt: '2027-01-01', quantity: 1 },
          ],
        },
        code: 'CONFLICT',
        status: 409,
      },
      {
        name: '两个无批次号无到期日的批次重复',
        input: { quantity: 2, lots: [{ quantity: 1 }, { quantity: 1 }] },
        code: 'CONFLICT',
        status: 409,
      },
    ];

    for (const [index, entry] of cases.entries()) {
      await expect(
        items.create(
          scope,
          { name: entry.name, unit: '件', placement: { inbox: true }, ...entry.input } as never,
          { requestId: `initial-stock-invalid-${index}` },
        ),
      ).rejects.toMatchObject({ code: entry.code, statusCode: entry.status });
      expect(await countItemsByName(entry.name)).toBe(0);
    }
  });

  it('计量链：inventory.unit 必须等于 level 层标签，否则 422 UNIT_CHAIN_INVALID', async () => {
    await expect(
      items.create(
        scope,
        {
          name: '计量链非法物品',
          quantity: 10,
          unit: '件',
          placement: { inbox: true },
          packaging: { outer: '箱', inner: '件', base: '个', perOuter: 10, perInner: 2, level: 'inner' },
          inventory: { total: 10, unit: '箱' },
        } as never,
        { requestId: 'initial-stock-unit-invalid' },
      ),
    ).rejects.toMatchObject({ code: 'UNIT_CHAIN_INVALID', statusCode: 422 });
    expect(await countItemsByName('计量链非法物品')).toBe(0);

    const valid = await createItem(
      {
        name: '计量链合法物品',
        quantity: 10,
        unit: '件',
        placement: { inbox: true },
        packaging: { outer: '箱', inner: '件', base: '个', perOuter: 10, perInner: 2, level: 'inner' },
        inventory: { total: 10, unit: '件', lowThreshold: 3 },
      },
      'initial-stock-unit-valid',
    );
    expect(valid.inventory).toMatchObject({ total: 10, remaining: 10, unit: '件', lowThreshold: 3 });
  });
});
