import { tmpdir } from 'node:os';

import type { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { loadConfig } from '../../src/config.js';
import type { Config } from '../../src/config.js';
import { createUnitOfWork, type UnitOfWork } from '../../src/db/uow.js';
import { InventoryService } from '../../src/modules/inventory/inventory-service.js';
import { createInventoryRiskReader } from '../../src/modules/inventory/risk-reader.js';
import { LotService } from '../../src/modules/inventory/lot-service.js';
import type {
  InventoryItemPort,
  InventoryMeta,
  InventoryScope,
} from '../../src/modules/inventory/types.js';
import { ItemService } from '../../src/modules/items/service.js';
import { createFamilyInventorySettingsReader, createItemExpiryReader } from '../../src/modules/items/readers.js';
import {
  closeTestPool,
  createFamilyFixture,
  prepareMigratedDatabase,
} from '../support/database-fixture.js';

/**
 * 库存与批次 L2 集成测试（真实数据库，独立 schema）。
 *
 * 覆盖：首次库存初始化、补货/取用原子操作、超取 409（remaining/requested）、版本冲突、
 * 批次创建（初始批次转换）/FEFO 建议与扣减/盘点、阈值、流水、不变量
 * （0 ≤ remaining ≤ total；有批次时 remaining = Σ lots；items.quantity 同步）。
 */

let pool: Pool;
let uow: UnitOfWork;
let config: Config;
let items: ItemService;
let inventory: InventoryService;
let lots: LotService;
let scope: InventoryScope;
const meta: InventoryMeta = { requestId: 'inventory-l2' };

beforeAll(async () => {
  pool = await prepareMigratedDatabase();
  uow = createUnitOfWork({ pool });
  config = loadConfig(
    {
      NODE_ENV: 'test',
      DATABASE_URL: 'postgresql://placeholder@127.0.0.1:5432/guiwei_test',
      PUBLIC_ORIGIN: 'https://guiwei.test',
      AI_ENABLED: 'false',
      MEDIA_ROOT: tmpdir(),
    } as NodeJS.ProcessEnv,
    'api',
  );
  let inventoryReaderRef: InventoryService | undefined;
  items = new ItemService({
    uow,
    placement: {
      async resolve() {
        return { cabinetId: null, cellId: null, containerId: null, cellKey: null };
      },
    },
    inventory: { read: (familyId, itemId) => inventoryReaderRef!.readForItem(familyId, itemId) },
  });
  const port: InventoryItemPort = {
    lock: (tx, familyId, itemId) => items.lockInventoryItem(tx, familyId, itemId),
    syncQuantity: (tx, familyId, itemId, quantity, now) =>
      items.syncInventoryQuantity(tx, familyId, itemId, quantity, now),
    describe: (itemScope, itemId) => items.describeItem(itemScope as never, itemId),
  };
  void config;
  inventory = new InventoryService({
    uow,
    items: port,
    settings: createFamilyInventorySettingsReader({ db: pool }),
  });
  inventoryReaderRef = inventory;
  lots = new LotService({ uow, items: port });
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

/** 创建库存型物品（数量 10）。 */
async function createStockItem(name: string): Promise<{ id: string }> {
  const created = (await items.create(
    scope,
    { name, quantity: 10, unit: '件', placement: { inbox: true } } as never,
    { requestId: `inventory-item-${name}` },
  )) as { item: { id: string } };
  return created.item;
}

describe('库存与批次域 L2', () => {
  it('首次库存初始化 + 补货/取用原子操作 + items.quantity 同步', async () => {
    const item = await createStockItem('库存物品A');

    // 未初始化库存前读取 → 422 INVENTORY_NOT_ENABLED。
    await expect(inventory.getInventory(scope, item.id)).rejects.toMatchObject({
      code: 'INVENTORY_NOT_ENABLED',
    });

    // 首次补货：以当前 items.quantity=10 初始化库存（version=1），补 5 → total/remaining=15。
    const restocked = await inventory.restock(scope, item.id, { amount: 5 }, 1, meta);
    expect(restocked.inventory).toMatchObject({ total: 15, remaining: 15, unit: '件', version: 2 });
    expect(restocked.log).toMatchObject({ action: 'in', amount: 5 });
    expect(restocked.lowStock).toBe(false);
    expect(restocked.version).toBe(2);

    const taken = await inventory.take(scope, item.id, { amount: 4 }, 2, meta);
    expect(taken.inventory).toMatchObject({ total: 15, remaining: 11, version: 3 });
    expect(taken.log).toMatchObject({ action: 'out', amount: -4 });

    const itemBody = (await items.get(scope, item.id)) as { item: { quantity: number; version: number } };
    expect(itemBody.item.quantity).toBe(11);

    // 超取不截断：409 STOCK_INSUFFICIENT 携带 remaining/requested。
    await expect(inventory.take(scope, item.id, { amount: 999 }, 3, meta)).rejects.toMatchObject({
      code: 'STOCK_INSUFFICIENT',
      statusCode: 409,
      extension: { remaining: 11, requested: 999 },
    });
    // 版本冲突：409 STOCK_CONFLICT 携带 currentVersion。
    await expect(inventory.take(scope, item.id, { amount: 1 }, 2, meta)).rejects.toMatchObject({
      code: 'STOCK_CONFLICT',
      extension: { currentVersion: 3 },
    });

    const read = await inventory.getInventory(scope, item.id);
    expect(read.inventory).toMatchObject({ remaining: 11, version: 3 });

    // 阈值修改（版本继续递增）。
    const patched = await inventory.patchThreshold(scope, item.id, 5, 3, meta);
    expect(patched.inventory).toMatchObject({ lowThreshold: 5, effectiveThreshold: 5, low: false });

    const logs = await inventory.listLogs(scope, item.id, undefined, 10);
    expect((logs.items as Array<{ action: string }>).map((row) => row.action)).toEqual(
      expect.arrayContaining(['in', 'out']),
    );
    const firstPage = await inventory.listLogs(scope, item.id, undefined, 1);
    expect(firstPage.hasMore).toBe(true);
    const secondPage = await inventory.listLogs(scope, item.id, firstPage.nextCursor as string, 1);
    expect((secondPage.items as Array<{ id: string }>)[0]?.id).not.toBe(
      (firstPage.items as Array<{ id: string }>)[0]?.id,
    );
  });

  it('批次：首次创建转换初始批次、FEFO 建议与扣减、盘点、不变量', async () => {
    const item = await createStockItem('库存物品B');
    // 初始化 10 + 补 4 → remaining 14。
    await inventory.restock(scope, item.id, { amount: 4 }, 1, meta);
    const created = await lots.createLot(
      scope,
      item.id,
      { batchNo: 'B-晚', expiresAt: '2026-12-20', quantity: 3, note: '第二批' } as never,
      meta,
    );
    expect(created.lots).toHaveLength(2); // initial(14) + B-晚(3)
    const earlier = await lots.createLot(
      scope,
      item.id,
      { batchNo: 'B-早', expiresAt: '2026-11-20', quantity: 3 } as never,
      meta,
    );
    expect(earlier.lots).toHaveLength(3);

    // 不变量：remaining = Σ lots。
    const inv = (await inventory.getInventory(scope, item.id)) as {
      inventory: { remaining: number; total: number; version: number };
    };
    const lotRows = earlier.lots as Array<{ quantity: number }>;
    expect(inv.inventory.remaining).toBe(lotRows.reduce((sum, lot) => sum + lot.quantity, 0));
    expect(inv.inventory.remaining).toBe(20); // 14+3+3
    expect(inv.inventory.remaining).toBeLessThanOrEqual(inv.inventory.total);

    // FEFO 建议：先到期先出（B-早 3 + B-晚 2）。
    const suggestion = (await lots.fefoSuggestion(scope, item.id, 5)) as {
      suggestions: Array<{ lotId: string; batchNo: string | null; amount: number }>;
    };
    expect(suggestion.suggestions[0]).toMatchObject({ batchNo: 'B-早', amount: 3 });
    expect(suggestion.suggestions[1]).toMatchObject({ batchNo: 'B-晚', amount: 2 });

    // FEFO 扣减 5：B-早删除、B-晚余 1。
    const taken = await inventory.take(scope, item.id, { amount: 5 }, inv.inventory.version, meta);
    expect(taken.inventory).toMatchObject({ remaining: 15 });
    const afterLots = (await lots.listLots(scope, item.id)) as {
      lots: Array<{ batchNo: string | null; quantity: number }>;
    };
    expect(afterLots.lots.some((lot) => lot.batchNo === 'B-早')).toBe(false);
    expect(afterLots.lots.find((lot) => lot.batchNo === 'B-晚')?.quantity).toBe(1);
    expect(afterLots.lots.reduce((sum, lot) => sum + lot.quantity, 0)).toBe(15);

    // 盘点：需提供 lotCounts；把初始批次 14→12，remaining 15→13。
    const inventoryNow = (await inventory.getInventory(scope, item.id)) as {
      inventory: { version: number };
    };
    const ids = (await lots.listLots(scope, item.id)) as {
      lots: Array<{ id: string; batchNo: string | null; quantity: number }>;
    };
    const initialLotId = ids.lots.find((lot) => lot.batchNo === null)!.id;
    await expect(
      inventory.adjust(
        scope,
        item.id,
        { remaining: 13, note: '盘点' },
        inventoryNow.inventory.version,
        meta,
      ),
    ).rejects.toMatchObject({ code: 'LOT_STATE_INVALID' });
    const adjusted = await inventory.adjust(
      scope,
      item.id,
      {
        remaining: 13,
        note: '盘点',
        lotCounts: [{ lotId: initialLotId, quantity: 12 }],
      },
      inventoryNow.inventory.version,
      meta,
    );
    expect(adjusted.inventory).toMatchObject({ remaining: 13 });
    expect(adjusted.log).toMatchObject({ action: 'adjust' });

    // 批次 quantity=0 删除并写 adjust 流水。
    const beforeDelete = await lots.listLots(scope, item.id);
    const target = (beforeDelete.lots as Array<{ id: string; version: number }>)[0]!;
    const deleted = await lots.deleteLot(scope, item.id, target.id, target.version, meta);
    expect(deleted.lots.length).toBe(beforeDelete.lots.length - 1);
  });
});

describe('库存 Segment 2：DTO 回填、家庭设置、风险读模型、并发', () => {
  it('items DTO 回填 inventory/lots（详情与 StockMutationResponse）', async () => {
    const item = await createStockItem('库存回填物');
    const restocked = await inventory.restock(scope, item.id, { amount: 5 }, 1, meta);
    expect(restocked.item.inventory).toMatchObject({ itemId: item.id, remaining: 15, low: false });
    expect(restocked.item.lots).toEqual([]);

    const created = await lots.createLot(
      scope,
      item.id,
      { batchNo: '回填批次', expiresAt: '2026-12-01', quantity: 2 } as never,
      meta,
    );
    expect(created.lots.length).toBe(2);
    const detail = (await items.get(scope, item.id)) as {
      item: { inventory: { remaining: number } | null; lots: Array<{ batchNo: string | null }> };
    };
    expect(detail.item.inventory?.remaining).toBe(17);
    expect(detail.item.lots.length).toBe(2);

    const taken = await inventory.take(scope, item.id, { amount: 1 }, 3, meta);
    expect(taken.item.inventory).toMatchObject({ remaining: 16 });
    expect((taken.item.lots as unknown[]).length).toBe(2);
  });

  it('并发 take 同版本：一成一败（不超卖）', async () => {
    const item = await createStockItem('并发库存物');
    await inventory.restock(scope, item.id, { amount: 1 }, 1, meta); // version 2, remaining 11
    const results = await Promise.allSettled([
      inventory.take(scope, item.id, { amount: 5 }, 2, meta),
      inventory.take(scope, item.id, { amount: 5 }, 2, meta),
    ]);
    const fulfilled = results.filter((result) => result.status === 'fulfilled');
    const rejected = results.filter((result) => result.status === 'rejected');
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect((rejected[0] as PromiseRejectedResult).reason).toMatchObject({ code: 'STOCK_CONFLICT' });
    const read = (await inventory.getInventory(scope, item.id)) as {
      inventory: { remaining: number };
    };
    expect(read.inventory.remaining).toBe(6);
  });

  it('家庭设置 lowRatio/expiringWarnDays/timezone 接入 + 风险读模型（home/notify/admin 口径）', async () => {
    const item = await createStockItem('风险库存物');
    await inventory.take(scope, item.id, { amount: 6 }, 1, meta); // total10 remaining4
    await lots.createLot(
      scope,
      item.id,
      { batchNo: '临期批', expiresAt: '2026-11-12', quantity: 1 } as never,
      meta,
    );
    await lots.createLot(
      scope,
      item.id,
      { batchNo: '过期批', expiresAt: '2026-11-01', quantity: 1 } as never,
      meta,
    );

    // 家庭设置：lowRatio=0.5（阈值 5）、临期窗口 10 天、家庭时区 Asia/Shanghai。
    await pool.query('UPDATE families SET settings = $2::jsonb WHERE id = $1', [
      scope.familyId,
      JSON.stringify({
        timezone: 'Asia/Shanghai',
        inventory: { lowRatio: 0.5, expiringWarnDays: 10, expiredLotPolicy: 'warn', lotsEnabledByDefault: false },
      }),
    ]);

    const read = (await inventory.getInventory(scope, item.id)) as {
      inventory: { effectiveThreshold: number; lowThreshold: number | null; low: boolean; remaining: number };
    };
    // 两次创建批次后 total=12、remaining=6；家庭 lowRatio=0.5 → 阈值 6，remaining 6 为低库存（≤）。
    expect(read.inventory.effectiveThreshold).toBe(6);
    expect(read.inventory.remaining).toBe(6);
    expect(read.inventory.low).toBe(true);

    const risk = createInventoryRiskReader({
      db: pool,
      items: createItemExpiryReader({ db: pool }),
      settings: createFamilyInventorySettingsReader({ db: pool }),
      today: () => '2026-11-09',
    });
    const counts = await risk.getFamilyRiskCounts(scope.familyId);
    expect(counts.expiring).toBeGreaterThanOrEqual(1); // 临期/过期按物品计数（本物品最近批次已过期）
    expect(counts.expired).toBeGreaterThanOrEqual(1);
    const state = await risk.getItemState(scope.familyId, item.id);
    expect(state).not.toBeNull();
    expect(state!.expired).toBe(true);
    expect(state!.expiresAt).toBe('2026-11-01');

    const lowList = await risk.listRiskItemIds(scope.familyId, 'low', { limit: 20 });
    expect(lowList.total).toBeGreaterThanOrEqual(1);
    const states = await risk.getItemStates(scope.familyId, [item.id]);
    expect(states.get(item.id)?.itemId).toBe(item.id);
  });
});

describe('库存取最后一件 / 数量归零（task-162）', () => {
  /** 创建指定数量的库存型物品。 */
  async function createItemWithQuantity(name: string, quantity: number): Promise<{ id: string }> {
    const created = (await items.create(
      scope,
      { name, quantity, unit: '件', placement: { inbox: true } } as never,
      { requestId: `inventory-last-${name}` },
    )) as { item: { id: string } };
    return created.item;
  }

  it('取最后一件：remaining/items.quantity 归 0、流水/详情正确、再取 409、盘点归零不报约束', async () => {
    const item = await createItemWithQuantity('最后一件物品', 2);
    // 首次 take 以 items.quantity=2 初始化库存（version=1），取 2 → remaining 0。
    const taken = await inventory.take(scope, item.id, { amount: 2 }, 1, meta);
    expect(taken.inventory).toMatchObject({ total: 2, remaining: 0, version: 2 });
    expect(taken.lowStock).toBe(true);
    expect(taken.log).toMatchObject({ action: 'out', amount: -2 });
    expect(taken.item.quantity).toBe(0);
    expect(taken.item.inventory).toMatchObject({ remaining: 0 });

    const detail = (await items.get(scope, item.id)) as {
      item: { quantity: number; inventory: { remaining: number } };
    };
    expect(detail.item.quantity).toBe(0);
    expect(detail.item.inventory.remaining).toBe(0);

    // 已用完后再取 → 409 STOCK_INSUFFICIENT（不 500、不截断）。
    await expect(inventory.take(scope, item.id, { amount: 1 }, 2, meta)).rejects.toMatchObject({
      code: 'STOCK_INSUFFICIENT',
      statusCode: 409,
      extension: { remaining: 0, requested: 1 },
    });

    // 盘点归零（adjust remaining=0）同样允许 items.quantity=0。
    const restocked = await inventory.restock(scope, item.id, { amount: 1 }, 2, meta);
    expect(restocked.inventory.remaining).toBe(1);
    const adjusted = await inventory.adjust(
      scope,
      item.id,
      { remaining: 0, note: '盘点归零' },
      restocked.version,
      meta,
    );
    expect(adjusted.inventory).toMatchObject({ total: 3, remaining: 0 });
    expect(adjusted.log).toMatchObject({ action: 'adjust', amount: -1 });
    expect(adjusted.item.quantity).toBe(0);
  });

  it('并行取最后一件：一成一败，不出现负库存/约束 500', async () => {
    const item = await createItemWithQuantity('并发最后一件物品', 1);
    const results = await Promise.allSettled([
      inventory.take(scope, item.id, { amount: 1 }, 1, meta),
      inventory.take(scope, item.id, { amount: 1 }, 1, meta),
    ]);
    const fulfilled = results.filter((result) => result.status === 'fulfilled');
    const rejected = results.filter((result) => result.status === 'rejected');
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect((rejected[0] as PromiseRejectedResult).reason).toMatchObject({
      code: 'STOCK_CONFLICT',
      statusCode: 409,
    });
    const read = await inventory.getInventory(scope, item.id);
    expect(read.inventory).toMatchObject({ total: 1, remaining: 0 });
    const detail = (await items.get(scope, item.id)) as { item: { quantity: number } };
    expect(detail.item.quantity).toBe(0);
  });
});