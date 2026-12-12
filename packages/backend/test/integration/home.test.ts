import { tmpdir } from 'node:os';

import type { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { loadConfig } from '../../src/config.js';
import type { Config } from '../../src/config.js';
import { createUnitOfWork, type UnitOfWork } from '../../src/db/uow.js';
import { HomeService, type HomeScope } from '../../src/modules/home/home-service.js';
import { ContainerService } from '../../src/modules/spaces/container-service.js';
import { createItemLocationReader } from '../../src/modules/spaces/location-reader.js';
import { SpaceService, type SpaceScope } from '../../src/modules/spaces/space-service.js';
import { ItemService } from '../../src/modules/items/service.js';
import {
  closeTestPool,
  createFamilyFixture,
  prepareMigratedDatabase,
} from '../support/database-fixture.js';

/**
 * 首页聚合 L2 集成测试（真实数据库，独立 schema）。
 *
 * 覆盖：空家庭全零、建房/柜/物品后 counts 与 recentItems 变化、inbox 派生计数、
 * 最近物品位置路径（服务端组装）、跨家庭隔离、viewer 可读与 AI disabled 语义。
 */

let pool: Pool;
let uow: UnitOfWork;
let config: Config;
let spaces: SpaceService;
let containers: ContainerService;
let items: ItemService;
let home: HomeService;
let scope: HomeScope;
let spaceScope: SpaceScope;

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
  spaces = new SpaceService({ uow });
  containers = new ContainerService({ uow });
  items = new ItemService({
    uow,
    placement: { resolve: (familyId, target) => containers.resolveItemPlacement({ familyId }, target) },
    location: createItemLocationReader({ uow }),
  });
  home = new HomeService({ uow, config, spaces, containers, items });
  const family = await createFamilyFixture(pool);
  scope = {
    familyId: family.familyId,
    userId: family.userId,
    memberId: family.memberId,
    role: 'owner',
  };
  spaceScope = scope;
});

afterAll(async () => {
  await closeTestPool(pool);
});

/** 创建房间+柜体并返回格位 key。 */
async function createRoomCabinetCell(): Promise<{ roomId: string; cabinetId: string; cellKey: string }> {
  const { room } = (await spaces.createRoom(spaceScope, { name: '首页房间' }, { requestId: 'home-room' })) as {
    room: { id: string };
  };
  const { cabinet } = (await spaces.createCabinet(
    spaceScope,
    { roomId: room.id, name: '首页柜', template: 'custom' } as never,
    { requestId: 'home-cabinet' },
  )) as { cabinet: { id: string } };
  const cells = await pool.query<{ cell_key: string }>(
    'SELECT cell_key FROM cells WHERE cabinet_id = $1 AND deleted_at IS NULL ORDER BY cell_key LIMIT 1',
    [cabinet.id],
  );
  return { roomId: room.id, cabinetId: cabinet.id, cellKey: cells.rows[0]!.cell_key };
}

describe('首页聚合', () => {
  it('空家庭：counts 全零、recentItems 空、notify/inventory 占位为空、AI disabled', async () => {
    const summary = await home.summary(scope);
    expect(summary.counts).toEqual({
      rooms: 0,
      cabinets: 0,
      items: 0,
      inboxItems: 0,
      inboxContainers: 0,
      lowStock: 0,
      expiring: 0,
    });
    expect(summary.recentItems).toEqual([]);
    expect(summary.reminders).toEqual([]);
    expect(summary.notifications).toEqual({ unreadCount: 0 });
    expect(summary.ai).toEqual({
      enabled: false,
      memberAvailable: false,
      usedThisMonth: 0,
      quota: 0,
    });
  });

  it('建房/柜/物品后 counts 与 recentItems 正确；位置路径服务端组装；viewer 可读', async () => {
    const { cabinetId, cellKey } = await createRoomCabinetCell();
    const inboxItem = (await items.create(
      scope,
      { name: '首页待归位', placement: { inbox: true } } as never,
      { requestId: 'home-item-inbox' },
    )) as { item: { id: string } };
    const placedItem = (await items.create(
      scope,
      { name: '首页格位物品', placement: { cellKey } } as never,
      { requestId: 'home-item-cell' },
    )) as { item: { id: string } };

    const summary = await home.summary(scope);
    expect(summary.counts).toMatchObject({
      rooms: 1,
      cabinets: 1,
      items: 2,
      inboxItems: 1,
      inboxContainers: 0,
      lowStock: 0,
      expiring: 0,
    });
    expect(summary.recentItems).toHaveLength(2);
    const names = summary.recentItems.map((item) => item.name);
    expect(names).toEqual(expect.arrayContaining(['首页待归位', '首页格位物品']));
    const placed = summary.recentItems.find((item) => item.name === '首页格位物品')!;
    expect(placed.locationText).toContain('首页房间');
    expect(placed.locationText).toContain('首页柜');
    expect(placed.id).toBe(placedItem.item.id);
    const inboxRow = summary.recentItems.find((item) => item.name === '首页待归位')!;
    expect(inboxRow.locationText).toBe('待归位');
    expect(inboxRow.id).toBe(inboxItem.item.id);
    expect(cabinetId).toBeTruthy();

    // viewer 角色可读（无额外权限差异）。
    const viewerSummary = await home.summary({ ...scope, role: 'viewer' });
    expect(viewerSummary.counts.items).toBe(2);
  });

  it('跨家庭隔离：他家庭的数据不计入本家庭 counts', async () => {
    const other = await createFamilyFixture(pool);
    const otherScope: SpaceScope = {
      familyId: other.familyId,
      userId: other.userId,
      memberId: other.memberId,
      role: 'owner',
    };
    await spaces.createRoom(otherScope, { name: '他家庭房间' }, { requestId: 'home-other-room' });
    const summary = await home.summary(scope);
    expect(summary.counts.rooms).toBe(1);
    expect(summary.counts.items).toBe(2);
  });
});
