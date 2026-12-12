/**
 * 检索模块集成测试（真实 PostgreSQL 索引表 + 假 items 投影端口；无网络）。
 *
 * 覆盖：索引 upsert/删除/版本幂等、中文/模糊/过滤/排序/分页/建议词、命中经投影补水为 SearchHit、
 * 写后可见性、AI hybrid 端口映射；search 只写 item_search_index（BIM-4）。
 */
import { randomUUID } from 'node:crypto';

import type { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { closePool } from '../../src/db/pool';
import { createUnitOfWork, type UnitOfWork } from '../../src/db/uow';
import { applyMigrations } from '../../src/migrations/runner';
import { createFamilyFixture, type FamilyFixture } from '../support/database-fixture';
import {
  createTestPool,
  describeTestDatabaseTarget,
  resetPublicSchema,
  resolveTestDatabaseUrl,
} from '../support/test-database';
import type { ItemProjectionReader, ItemSearchProjection } from '../../src/modules/items/projection';
import { createIndexService, createSearchService, createSearchAiPort } from '../../src/modules/search/index';

interface SearchTestContext {
  readonly pool: Pool;
  readonly uow: UnitOfWork;
  readonly family: FamilyFixture;
  close(): Promise<void>;
}
let context: SearchTestContext;

/** 可变的假投影读取器（模拟 items 数据面）。 */
type TestProjection = ItemSearchProjection & { readonly favorite?: boolean };

class FakeProjectionReader implements ItemProjectionReader {
  public readonly items = new Map<string, TestProjection>();
  async get(_familyId: string, itemId: string): Promise<ItemSearchProjection | null> {
    return this.items.get(itemId) ?? null;
  }
  async getMany(_familyId: string, itemIds: readonly string[]): Promise<Array<ItemSearchProjection | null>> {
    return itemIds.map((itemId) => this.items.get(itemId) ?? null);
  }
}

/** 构造投影。 */
function projection(overrides: Partial<TestProjection> = {}): TestProjection {
  const itemId = overrides.itemId ?? randomUUID();
  return {
    itemId,
    name: '充电线',
    status: 'stored',
    categoryPath: '数码/配件',
    category: '数码/配件',
    tags: ['数码'],
    noteText: '黑色 Type-C',
    location: {
      roomId: 'room-1',
      roomName: '客厅',
      cabinetId: 'cab-1',
      cabinetName: '电视柜',
      cellKey: 'A1',
      containerId: null,
      pathText: '客厅 · 电视柜 · 第 2 层',
    },
    deepLink: `/items/${itemId}`,
    fileId: 'file-1',
    thumbUrl: '/api/v1/media/file-1/content',
    itemVersion: 1,
    deletedAt: null,
    favorite: false,
    ...overrides,
  };
}

/** 写入一组投影（item_search_index.item_id 有 items 外键，需先落最小 items 行）。 */
async function seedReader(
  reader: FakeProjectionReader,
  projections: readonly TestProjection[],
): Promise<void> {
  for (const item of projections) {
    await context.pool.query(
      `INSERT INTO items (id, family_id, name, status, description, version)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, version = GREATEST(items.version, EXCLUDED.version)`,
      [item.itemId, context.family.familyId, item.name, item.status, item.noteText, item.itemVersion],
    );
    reader.items.set(item.itemId, item);
  }
}

beforeAll(async () => {
  const connectionString = resolveTestDatabaseUrl();
  console.info(`[search.test] 测试库目标 ${JSON.stringify(describeTestDatabaseTarget(connectionString))}`);
  const pool = createTestPool(connectionString);
  await resetPublicSchema(pool);
  await applyMigrations(pool, { embeddingEnabled: false });
  const uow = createUnitOfWork({ pool });
  const family = await createFamilyFixture(pool);
  context = { pool, uow, family, async close() { await closePool(pool); } };
});

beforeEach(async () => {
  await context.pool.query('DELETE FROM item_search_index');
});

afterAll(async () => {
  await context.close();
});

/** 在家庭事务内执行索引器。 */
async function reindex(reader: FakeProjectionReader, itemId: string, expectedVersion?: number) {
  const index = createIndexService({ items: reader });
  return context.uow.run(context.family.scope, { requestId: 'search-index-it' }, async (tx) =>
    index.reindexItem(tx, context.family.familyId, itemId, expectedVersion),
  );
}

describe('索引管线', () => {
  it('upsert/版本幂等/软删移除/彻底删除移除', async () => {
    const reader = new FakeProjectionReader();
    const item = projection({ itemId: randomUUID(), itemVersion: 2 });
    await seedReader(reader, [item]);
    expect(await reindex(reader, item.itemId)).toBe('upserted');
    const idx = createIndexService({ items: reader });
    // 旧版本事件不回退新索引。
    expect(
      await context.uow.run(context.family.scope, { requestId: 'v1' }, async (tx) =>
        idx.reindexItem(tx, context.family.familyId, item.itemId, 1),
      ),
    ).toBe('skipped');
    // 软删 → 移出索引。
    reader.items.set(item.itemId, projection({ itemId: item.itemId, itemVersion: 3, deletedAt: new Date().toISOString() }));
    expect(await reindex(reader, item.itemId)).toBe('removed');
    const rows = await context.pool.query('SELECT count(*)::int AS c FROM item_search_index WHERE deleted_at IS NULL');
    expect(rows.rows[0]?.c).toBe(0);
    // 彻底删除 → 投影 null 且幂等 removed。
    expect(await reindex(reader, randomUUID())).toBe('removed');
  });
});

describe('检索查询', () => {
  it('中文/模糊/过滤/排序/分页/建议词与 SearchHit 补水', async () => {
    const reader = new FakeProjectionReader();
    await seedReader(reader, [
      projection({ itemId: randomUUID(), name: '黑色充电线', tags: ['数码'] }),
      projection({ itemId: randomUUID(), name: '充电器', tags: ['数码'], categoryPath: '数码/电源', location: { ...projection().location, pathText: '卧室 · 书桌' } }),
      projection({ itemId: randomUUID(), name: '电池', tags: ['耗材'] }),
    ]);
    for (const itemId of reader.items.keys()) {
      await reindex(reader, itemId);
    }
    const search = createSearchService({ uow: context.uow, projections: reader });
    const page1 = await search.search(context.family.scope, { q: '充电', limit: 1 });
    expect(page1.mode).toBe('keyword');
    expect(page1.items).toHaveLength(1);
    expect(page1.nextCursor).toBeTypeOf('string');
    const page2 = await search.search(context.family.scope, { q: '充电', limit: 1, cursor: page1.nextCursor as string });
    expect(page2.items).toHaveLength(1);
    expect(page2.items[0]?.itemId).not.toBe(page1.items[0]?.itemId);
    const all = await search.search(context.family.scope, { q: '充电', limit: 10 });
    expect(all.items.length).toBeGreaterThanOrEqual(2);
    const hit = all.items[0] as (typeof all.items)[number];
    expect(hit).toMatchObject({
      status: 'stored',
      deepLink: expect.stringContaining('/items/'),
      thumbUrl: '/api/v1/media/file-1/content',
    });
    expect(hit.location.pathText.length).toBeGreaterThan(0);
    expect(hit.matchReason).toBe('name');
    // 过滤：房间/标签/状态。
    const filtered = await search.search(context.family.scope, { q: '充电', limit: 10, roomId: 'room-1', tag: '数码' });
    expect(filtered.items.length).toBeGreaterThanOrEqual(1);
    const noMatch = await search.search(context.family.scope, { q: '完全不存在', limit: 10 });
    expect(noMatch).toMatchObject({ mode: 'empty', items: [] });
    const suggestions = await search.suggest(context.family.scope, '充电');
    expect(suggestions.length).toBeGreaterThanOrEqual(1);
  });

  it('写后可见性：投影更新后重新索引即生效', async () => {
    const reader = new FakeProjectionReader();
    const item = projection({ itemId: randomUUID(), name: '旧名称' });
    await seedReader(reader, [item]);
    await reindex(reader, item.itemId);
    const search = createSearchService({ uow: context.uow, projections: reader });
    expect((await search.search(context.family.scope, { q: '旧名称', limit: 5 })).items).toHaveLength(1);
    reader.items.set(item.itemId, projection({ itemId: item.itemId, name: '新名称', itemVersion: 2 }));
    await reindex(reader, item.itemId);
    expect((await search.search(context.family.scope, { q: '旧名称', limit: 5 })).items).toHaveLength(0);
    expect((await search.search(context.family.scope, { q: '新名称', limit: 5 })).items).toHaveLength(1);
  });

  it('AI hybrid 端口复用同一检索结果', async () => {
    const reader = new FakeProjectionReader();
    const item = projection({ itemId: randomUUID(), name: '充电线' });
    await seedReader(reader, [item]);
    await reindex(reader, item.itemId);
    const search = createSearchService({ uow: context.uow, projections: reader });
    const port = createSearchAiPort(search, context.family.scope);
    const result = await port.search({ familyId: context.family.familyId, q: '充电线', limit: 5 });
    expect(result.results).toHaveLength(1);
    expect(result.results[0]?.name).toBe('充电线');
  });
});

describe('P3g-FIX 契约缺陷回归（S1 favorite / S2 mode / S3 suggest）', () => {
  it('S1 favorite=1 仅保留成员收藏（按 items 投影 favorite 过滤）', async () => {
    const reader = new FakeProjectionReader();
    await seedReader(reader, [
      projection({ itemId: randomUUID(), name: '露营灯', favorite: true }),
      projection({ itemId: randomUUID(), name: '露营椅', favorite: false }),
    ]);
    for (const itemId of reader.items.keys()) {
      await reindex(reader, itemId);
    }
    const favorites = {
      async getFavoritedItemIds(_familyId: string, _memberId: string, itemIds: readonly string[]) {
        return new Set(itemIds.filter((itemId) => reader.items.get(itemId)?.name === '露营灯'));
      },
    };
    const search = createSearchService({ uow: context.uow, projections: reader, favorites });
    const all = await search.search(context.family.scope, { q: '露营', limit: 10 });
    expect(all.items.length).toBe(2);
    const favoriteResults = await search.search(context.family.scope, { q: '露营', limit: 10, favorite: true });
    expect(favoriteResults.items.map((hit) => hit.name)).toEqual(['露营灯']);
    expect(favoriteResults.mode).toBe('keyword');
  });

  it('S2 过滤后候选全部剔除 → mode=empty（不是 keyword）', async () => {
    const reader = new FakeProjectionReader();
    await seedReader(reader, [projection({ itemId: randomUUID(), name: '露营灯', status: 'stored' })]);
    await reindex(reader, [...reader.items.keys()][0] as string);
    const search = createSearchService({ uow: context.uow, projections: reader });
    const response = await search.search(context.family.scope, { q: '露营', limit: 10, status: 'lost' });
    expect(response.items).toEqual([]);
    expect(response.mode).toBe('empty');
    expect(response.hasMore).toBe(false);
  });

  it('S3 suggest 返回共享 SuggestResponse 形状的 {text,type} 对象', async () => {
    const reader = new FakeProjectionReader();
    await seedReader(reader, [
      projection({ itemId: randomUUID(), name: '露营灯', categoryPath: '户外/露营', tags: ['露营'] }),
    ]);
    await reindex(reader, [...reader.items.keys()][0] as string);
    const search = createSearchService({ uow: context.uow, projections: reader });
    const suggestions = await search.suggest(context.family.scope, '露营', 5);
    expect(suggestions.length).toBeGreaterThanOrEqual(2);
    for (const suggestion of suggestions) {
      expect(typeof suggestion.text).toBe('string');
      expect(['history', 'alias', 'item', 'category']).toContain(suggestion.type);
    }
    expect(suggestions.some((suggestion) => suggestion.type === 'item')).toBe(true);
    expect(suggestions.some((suggestion) => suggestion.type === 'category')).toBe(true);
    expect(await search.suggest(context.family.scope, '', 5)).toEqual([]);
  });
});
