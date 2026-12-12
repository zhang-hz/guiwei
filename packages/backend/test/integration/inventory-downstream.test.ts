/**
 * 库存下游回填集成测试（真实 PostgreSQL；notify/admin/home 共用 inventory 只读读模型）。
 *
 * 覆盖：
 * - 无数据：三类库存提醒不产生、home lowStock/expiring 为 0、admin 筛选为空；
 * - 低库存：item_inventory.low_threshold/家庭 lowRatio 派生 → risk counts / admin 统计与 Top /
 *   admin filter=low / home counts / notify low_stock 提醒与同日去重；
 * - 临期/过期：批次 expires_at → expiring（含 expired）与 expired 计数；admin filter=expiring；
 *   notify expiring/expired 提醒；
 * - 家庭设置：`families.settings.inventory.lowRatio` 改变阈值口径（与共享 effectiveLowThreshold 一致）；
 * - 跨家庭隔离。
 */
import { randomUUID } from 'node:crypto';

import type { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { loadConfig, type Config } from '../../src/config.js';
import { createUnitOfWork, type UnitOfWork } from '../../src/db/uow.js';
import { AdminItemsService } from '../../src/modules/admin/admin-items-service.js';
import { createAdminInventorySummaryPort } from '../../src/modules/admin/inventory-risk.js';
import { AdminService } from '../../src/modules/admin/admin-service.js';
import { HomeService } from '../../src/modules/home/home-service.js';
import { createHomeInventoryPort } from '../../src/modules/home/inventory-port.js';
import { InventoryService } from '../../src/modules/inventory/inventory-service.js';
import { createInventoryRiskReader } from '../../src/modules/inventory/risk-reader.js';
import type { InventoryItemPort } from '../../src/modules/inventory/types.js';
import {
  createFamilyInventorySettingsReader,
  createItemExpiryReader,
} from '../../src/modules/items/readers.js';
import { ItemService } from '../../src/modules/items/service.js';
import { createNotifyInventoryPort, createNotifyServices } from '../../src/modules/notify/services.js';
import { ContainerService } from '../../src/modules/spaces/container-service.js';
import { createItemLocationReader } from '../../src/modules/spaces/location-reader.js';
import { SpaceService } from '../../src/modules/spaces/space-service.js';
import {
  closeTestPool,
  createFamilyFixture,
  prepareMigratedDatabase,
  type FamilyFixture,
} from '../support/database-fixture.js';

/** 固定「今天」（与读模型 today 注入一致；家庭时区为 Asia/Shanghai）。 */
const FIXED_TODAY = '2026-11-09';
const FIXED_NOW = new Date('2026-11-09T10:00:00+08:00');

let pool: Pool;
let uow: UnitOfWork;
let config: Config;
let spaces: SpaceService;
let containers: ContainerService;
let items: ItemService;
let inventory: InventoryService;
let family: FamilyFixture;
let otherFamily: FamilyFixture;

/** 家庭作用域。 */
function scopeOf(fixture: FamilyFixture): {
  familyId: string;
  userId: string;
  memberId: string;
  role: 'owner';
} {
  return { familyId: fixture.familyId, userId: fixture.userId, memberId: fixture.memberId, role: 'owner' };
}

/** 构建一次下游服务图（每次用例可独立取最新设置）。 */
function buildDownstream(): {
  readonly risk: ReturnType<typeof createInventoryRiskReader>;
  readonly admin: AdminService;
  readonly adminItems: AdminItemsService;
  readonly home: HomeService;
  readonly notify: ReturnType<typeof createNotifyServices>;
} {
  const risk = createInventoryRiskReader({
    db: uow.pool,
    items: createItemExpiryReader({ db: uow.pool }),
    settings: createFamilyInventorySettingsReader({ db: uow.pool }),
    today: () => FIXED_TODAY,
  });
  const quotaStub = {
    snapshot: async () => ({
      usedBytes: 0,
      reservedBytes: 0,
      quotaBytes: 1_000,
      remainingBytes: 1_000,
    }),
  };
  const storeStub = {
    health: async () => ({ totalBytes: 1_000, freeBytes: 1_000, usedRatio: 0 }),
  };
  const inventorySummary = createAdminInventorySummaryPort({ risk, items });
  const admin = new AdminService({
    uow,
    quota: quotaStub as never,
    store: storeStub as never,
    inventory: inventorySummary,
  });
  const adminItems = new AdminItemsService({
    uow,
    items,
    importFile: {
      async readCsv() {
        return { bytes: Buffer.from('名称,数量\n', 'utf8'), mime: 'text/csv' };
      },
    },
    inventory: inventorySummary,
  });
  const home = new HomeService({
    uow,
    config,
    spaces,
    containers,
    items,
    inventory: createHomeInventoryPort(risk),
  });
  const notify = createNotifyServices({
    uow,
    inbox: {
      async countInbox(familyId: string): Promise<number> {
        const result = await pool.query<{ count: number }>(
          `SELECT count(*)::int AS count FROM items
            WHERE family_id = $1 AND deleted_at IS NULL AND cell_id IS NULL AND container_id IS NULL`,
          [familyId],
        );
        return result.rows[0]?.count ?? 0;
      },
    },
    inventory: createNotifyInventoryPort(risk),
    clock: () => FIXED_NOW,
  });
  return { risk, admin, adminItems, home, notify };
}

/** 创建物品（inbox）并返回 id/version。 */
async function createItem(fixture: FamilyFixture, name: string): Promise<{ id: string; version: number }> {
  const created = (await items.create(
    scopeOf(fixture),
    { name, placement: { inbox: true } } as never,
    { requestId: `downstream-item-${randomUUID()}` },
  )) as { item: { id: string; version: number } };
  return { id: created.item.id, version: created.item.version };
}

/** 补货并返回库存版本。 */
async function restock(
  fixture: FamilyFixture,
  itemId: string,
  amount: number,
  options: { expiresAt?: string; batchNo?: string } = {},
): Promise<number> {
  const detail = (await items.get(scopeOf(fixture), itemId)) as { item: { version: number } };
  const result = await inventory.restock(
    scopeOf(fixture),
    itemId,
    { amount, ...options },
    detail.item.version,
    { requestId: `downstream-restock-${randomUUID()}` },
  );
  return Number((result.inventory as { version: number }).version);
}

/** 取用并返回库存版本。 */
async function take(fixture: FamilyFixture, itemId: string, amount: number, expectedVersion: number): Promise<number> {
  const result = await inventory.take(scopeOf(fixture), itemId, { amount }, expectedVersion, {
    requestId: `downstream-take-${randomUUID()}`,
  });
  return Number((result.inventory as { version: number }).version);
}

/** 设置家庭库存设置（lowRatio/expiringWarnDays）。 */
async function setInventorySettings(
  fixture: FamilyFixture,
  inventorySettings: { lowRatio?: number; expiringWarnDays?: number },
): Promise<void> {
  await pool.query(
    `UPDATE families
        SET settings = jsonb_set(
          jsonb_set(
            jsonb_set(settings, '{inventory}', COALESCE(settings->'inventory', '{}'::jsonb)),
            '{inventory,lowRatio}', to_jsonb($2::numeric), true
          ),
          '{inventory,expiringWarnDays}', to_jsonb($3::numeric), true
        )
      WHERE id = $1`,
    [fixture.familyId, inventorySettings.lowRatio ?? 0.25, inventorySettings.expiringWarnDays ?? 30],
  );
}

/** 读取指定家庭库存类通知（按 kind 计数）。 */
async function countInventoryNotifications(familyId: string): Promise<Record<string, number>> {
  const result = await pool.query<{ kind: string; count: number }>(
    `SELECT kind, count(*)::int AS count FROM notifications
      WHERE family_id = $1 AND kind IN ('low_stock', 'expiring', 'expired')
      GROUP BY kind`,
    [familyId],
  );
  const counts: Record<string, number> = {};
  for (const row of result.rows) counts[row.kind] = row.count;
  return counts;
}

beforeAll(async () => {
  pool = await prepareMigratedDatabase();
  uow = createUnitOfWork({ pool });
  config = loadConfig(
    {
      NODE_ENV: 'test',
      DATABASE_URL: 'postgresql://placeholder@127.0.0.1:5432/guiwei_test',
      PUBLIC_ORIGIN: 'https://guiwei.test',
      AI_ENABLED: 'false',
    } as NodeJS.ProcessEnv,
    'api',
  );
  spaces = new SpaceService({ uow });
  containers = new ContainerService({ uow });
  items = new ItemService({
    uow,
    placement: {
      resolve: (familyId, target) => containers.resolveItemPlacement({ familyId }, target),
    },
    location: createItemLocationReader({ uow }),
  });
  const inventoryItemPort: InventoryItemPort = {
    lock: (tx, familyId, itemId) => items.lockInventoryItem(tx, familyId, itemId),
    syncQuantity: (tx, familyId, itemId, quantity, now) =>
      items.syncInventoryQuantity(tx, familyId, itemId, quantity, now),
    describe: (scope, itemId) => items.describeItem(scope as never, itemId),
  };
  inventory = new InventoryService({
    uow,
    items: inventoryItemPort,
    settings: createFamilyInventorySettingsReader({ db: uow.pool }),
  });
  family = await createFamilyFixture(pool);
  otherFamily = await createFamilyFixture(pool);
});

afterAll(async () => {
  await closeTestPool(pool);
});

describe('库存下游回填', () => {
  it('无数据：三类提醒不产生、home 计数 0、admin 筛选空', async () => {
    const downstream = buildDownstream();
    const emptyFamily = await createFamilyFixture(pool);
    const counts = await downstream.risk.getFamilyRiskCounts(emptyFamily.familyId);
    expect(counts).toEqual({ lowStock: 0, expiring: 0, expired: 0 });

    const homeSummary = await downstream.home.summary(scopeOf(emptyFamily));
    expect(homeSummary.counts.lowStock).toBe(0);
    expect(homeSummary.counts.expiring).toBe(0);

    const stats = await downstream.admin.stats(scopeOf(emptyFamily));
    expect(stats.counts.lowStock).toBe(0);
    expect(stats.counts.expiring).toBe(0);
    expect(stats.lowStock).toEqual([]);
    expect(stats.expiring).toEqual([]);
    const page = await downstream.adminItems.list(scopeOf(emptyFamily), { filter: 'low', limit: 10 });
    expect(page.total).toBe(0);
    expect(page.items).toEqual([]);

    const scan = await downstream.notify.scan.scanFamily(
      { query: pool.query.bind(pool) } as never,
      emptyFamily.familyId,
      FIXED_NOW,
    );
    expect(scan.created).toBe(0);
    expect(await countInventoryNotifications(emptyFamily.familyId)).toEqual({});
  }, 90_000);

  it('低库存：阈值派生 → risk/admin/home 一致；filter=low 与 notify 提醒 + 同日去重', async () => {
    await setInventorySettings(family, { lowRatio: 0.25, expiringWarnDays: 30 });
    const item = await createItem(family, '低库存物品');
    const afterRestock = await restock(family, item.id, 10);
    const afterTake = await take(family, item.id, 7, afterRestock);
    await inventory.patchThreshold(scopeOf(family), item.id, 5, afterTake, {
      requestId: `downstream-threshold-${randomUUID()}`,
    });

    const downstream = buildDownstream();
    const counts = await downstream.risk.getFamilyRiskCounts(family.familyId);
    expect(counts.lowStock).toBe(1);

    const stats = await downstream.admin.stats(scopeOf(family));
    expect(stats.counts.lowStock).toBe(1);
    expect(stats.lowStock.map((row) => row.id)).toContain(item.id);
    expect((await downstream.risk.getItemState(family.familyId, item.id))?.remaining).toBe(4);

    const page = await downstream.adminItems.list(scopeOf(family), { filter: 'low', limit: 10 });
    expect(page.total).toBe(1);
    expect(page.items.map((row) => row.id)).toContain(item.id);
    const lowOnly = await downstream.adminItems.list(scopeOf(family), { lowOnly: true, limit: 10 });
    expect(lowOnly.total).toBe(1);

    const homeSummary = await downstream.home.summary(scopeOf(family));
    expect(homeSummary.counts.lowStock).toBe(1);

    const scan1 = await downstream.notify.scan.scanFamily(
      { query: pool.query.bind(pool) } as never,
      family.familyId,
      FIXED_NOW,
    );
    expect(scan1.created).toBeGreaterThanOrEqual(1);
    const notificationCounts = await countInventoryNotifications(family.familyId);
    expect(notificationCounts['low_stock']).toBe(1);

    // 同一本地日重复扫描：去重键 kind:family:localDay，不重复产生。
    const scan2 = await downstream.notify.scan.scanFamily(
      { query: pool.query.bind(pool) } as never,
      family.familyId,
      new Date(FIXED_NOW.getTime() + 60 * 60 * 1_000),
    );
    expect(scan2.created).toBe(0);
    expect((await countInventoryNotifications(family.familyId))['low_stock']).toBe(1);
  }, 120_000);

  it('临期/过期：批次到期派生 → admin filter=expiring、home expiring、notify expiring+expired', async () => {
    const expiringItem = await createItem(family, '临期物品');
    await restock(family, expiringItem.id, 2, { batchNo: 'LOT-FUTURE', expiresAt: '2026-11-14' });
    const expiredItem = await createItem(family, '已过期物品');
    await restock(family, expiredItem.id, 1, { batchNo: 'LOT-PAST', expiresAt: '2026-11-01' });

    const downstream = buildDownstream();
    const counts = await downstream.risk.getFamilyRiskCounts(family.familyId);
    expect(counts.expiring).toBe(2);
    expect(counts.expired).toBe(1);

    const homeSummary = await downstream.home.summary(scopeOf(family));
    expect(homeSummary.counts.expiring).toBe(2);

    const page = await downstream.adminItems.list(scopeOf(family), { filter: 'expiring', limit: 10 });
    expect(page.total).toBe(2);
    const ids = page.items.map((row) => row.id);
    expect(ids).toContain(expiringItem.id);
    expect(ids).toContain(expiredItem.id);

    const stats = await downstream.admin.stats(scopeOf(family));
    expect(stats.counts.expiring).toBe(2);
    expect(stats.expiring.map((row) => row.id)).toEqual(expect.arrayContaining([expiringItem.id, expiredItem.id]));

    // 过期通知另起家，避免与低库存同家庭去重键混叠。
    const scan = await downstream.notify.scan.scanFamily(
      { query: pool.query.bind(pool) } as never,
      family.familyId,
      FIXED_NOW,
    );
    expect(scan.created).toBeGreaterThanOrEqual(2);
    const notificationCounts = await countInventoryNotifications(family.familyId);
    expect(notificationCounts['expiring']).toBe(1);
    expect(notificationCounts['expired']).toBe(1);
  }, 120_000);

  it('家庭设置低库存比例改变口径；跨家庭隔离', async () => {
    await setInventorySettings(otherFamily, { lowRatio: 1, expiringWarnDays: 30 });
    const item = await createItem(otherFamily, '比例阈值物品');
    await restock(otherFamily, item.id, 10);

    const downstream = buildDownstream();
    const counts = await downstream.risk.getFamilyRiskCounts(otherFamily.familyId);
    expect(counts.lowStock).toBe(1);
    const page = await downstream.adminItems.list(scopeOf(otherFamily), { filter: 'low', limit: 10 });
    expect(page.total).toBe(1);
    expect(page.items[0]?.id).toBe(item.id);

    // 本家庭（不同设置）不受影响：此前仅有 1 件低库存物品。
    const familyCounts = await downstream.risk.getFamilyRiskCounts(family.familyId);
    expect(familyCounts.lowStock).toBe(1);
  }, 90_000);
});
