import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createUnitOfWork, type UnitOfWork } from '../../src/db/uow';
import { ItemService, type ItemScope } from '../../src/modules/items/service';
import type { PlacementPort, SearchIndexPort } from '../../src/modules/items/service';
import {
  closeTestPool,
  createFamilyFixture,
  prepareMigratedDatabase,
} from '../support/database-fixture';

/**
 * 物品扩展信息（厂家/型号）真实数据库集成测试。
 *
 * 覆盖：创建写入 manufacturer/model_name、详情回读、PATCH 更新与清空、拆分继承、
 * 旧数据（迁移前插入、未写新列）返回 null、列表摘要按契约不携带扩展字段。
 * 校验长度 422 属于 HTTP 路由层，由 API 端点测试覆盖。
 */

let pool: Pool;
let uow: UnitOfWork;
let items: ItemService;
let scope: ItemScope;

/** 待归位位置端口：本文件只创建 inbox 物品。 */
const placement: PlacementPort = {
  async resolve() {
    return { cabinetId: null, cellId: null, containerId: null, cellKey: null };
  },
};

/** 索引入队端口：集成测试不启动 Worker，仅记录调用。 */
let enqueued: string[] = [];
const searchIndex: SearchIndexPort = {
  async enqueue(_tx, itemId) {
    enqueued.push(itemId);
  },
};

beforeAll(async () => {
  pool = await prepareMigratedDatabase();
  uow = createUnitOfWork({ pool });
  items = new ItemService({ uow, placement, searchIndex });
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

/** 读取详情 item 字段（服务返回 Record，测试集中断言所需键）。 */
async function getItem(itemId: string): Promise<Record<string, unknown>> {
  const body = (await items.get(scope, itemId)) as { item: Record<string, unknown> };
  return body.item;
}

describe('物品扩展信息（厂家/型号）', () => {
  it('创建写入厂家/型号并回读详情', async () => {
    const created = (await items.create(
      scope,
      {
        name: '抽纸',
        manufacturer: '清风',
        modelName: '3 层 100 抽',
        brand: '清风',
        barcode: '6901234567890',
        purchasePriceCents: 2990,
        currency: 'CNY',
        placement: { inbox: true },
      } as never,
      { requestId: 'item-info-create' },
    )) as { item: Record<string, unknown> };

    expect(created.item.manufacturer).toBe('清风');
    expect(created.item.modelName).toBe('3 层 100 抽');

    const detail = await getItem(String(created.item.id));
    expect(detail.manufacturer).toBe('清风');
    expect(detail.modelName).toBe('3 层 100 抽');
  });

  it('PATCH 更新厂家/型号，传 null 可清空', async () => {
    const created = (await items.create(
      scope,
      { name: '洗衣液', manufacturer: '蓝月亮', modelName: '亮白', placement: { inbox: true } } as never,
      { requestId: 'item-info-patch-create' },
    )) as { item: { id: string; version: number } };

    const patched = (await items.patch(
      scope,
      created.item.id,
      { manufacturer: '立白', modelName: '大师香氛' } as never,
      created.item.version,
      { requestId: 'item-info-patch' },
    )) as { item: { manufacturer: string | null; modelName: string | null; version: number } };

    expect(patched.item.manufacturer).toBe('立白');
    expect(patched.item.modelName).toBe('大师香氛');

    const cleared = (await items.patch(
      scope,
      created.item.id,
      { manufacturer: null, modelName: null } as never,
      patched.item.version,
      { requestId: 'item-info-patch-clear' },
    )) as { item: { manufacturer: string | null; modelName: string | null } };

    expect(cleared.item.manufacturer).toBeNull();
    expect(cleared.item.modelName).toBeNull();
  });

  it('旧数据（未写新列）详情返回 null', async () => {
    const legacyId = randomUUID();
    await pool.query(
      `INSERT INTO items (id, family_id, name) VALUES ($1, $2, '迁移前物品')`,
      [legacyId, scope.familyId],
    );

    const detail = await getItem(legacyId);
    expect(detail.manufacturer).toBeNull();
    expect(detail.modelName).toBeNull();
  });

  it('拆分继承厂家/型号；列表摘要不携带扩展字段', async () => {
    enqueued = [];
    const created = (await items.create(
      scope,
      {
        name: '文件夹',
        quantity: 3,
        unit: '件',
        manufacturer: '得力',
        modelName: 'A4 双夹',
        placement: { inbox: true },
      } as never,
      { requestId: 'item-info-split-create' },
    )) as { item: { id: string; version: number } };

    const split = (await items.split(
      scope,
      created.item.id,
      { splitCount: 1 } as never,
      created.item.version,
      { requestId: 'item-info-split' },
    )) as { newItems: Array<Record<string, unknown>> };

    expect(split.newItems[0]?.manufacturer).toBe('得力');
    expect(split.newItems[0]?.modelName).toBe('A4 双夹');

    const list = (await items.list(scope, { inbox: true, sort: 'updatedAt' }, undefined, 50)) as {
      items: Array<Record<string, unknown>>;
    };
    expect(list.items.length).toBeGreaterThan(0);
    expect(list.items[0]).not.toHaveProperty('manufacturer');
    expect(list.items[0]).not.toHaveProperty('modelName');
    expect(enqueued).toContain(created.item.id);
  });
});
