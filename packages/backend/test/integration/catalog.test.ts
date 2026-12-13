/**
 * 商品目录集成测试（L2）：条码解析优先级/未命中/降级、商品列表搜索分页、家庭商品 CRUD/版本冲突、
 * 条码冲突、合并条码迁移与审计、家庭隔离、系统商品种子规模（24 条）。
 */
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
import { seedSystemCatalogProducts, SYSTEM_CATALOG_PRODUCT_SEEDS } from '../../src/seed/system-data';
import { createProductCatalogService, CatalogDomainError } from '../../src/modules/catalog/index';

interface CatalogTestContext {
  readonly pool: Pool;
  readonly uow: UnitOfWork;
  readonly family: FamilyFixture;
  close(): Promise<void>;
}
let context: CatalogTestContext;

const service = (): ReturnType<typeof createProductCatalogService> => createProductCatalogService({ uow: context.uow });
const meta = { requestId: 'catalog-it' };

beforeAll(async () => {
  const connectionString = resolveTestDatabaseUrl();
  console.info(`[catalog.test] 测试库目标 ${JSON.stringify(describeTestDatabaseTarget(connectionString))}`);
  const pool = createTestPool(connectionString);
  await resetPublicSchema(pool);
  await applyMigrations(pool, { embeddingEnabled: false });
  const uow = createUnitOfWork({ pool });
  const family = await createFamilyFixture(pool);
  context = { pool, uow, family, async close() { await closePool(pool); } };
  await seedSystemCatalogProducts({ query: pool.query.bind(pool) });
  await seedSystemCatalogProducts({ query: pool.query.bind(pool) });
});

beforeEach(async () => {
  await context.pool.query("DELETE FROM catalog_products WHERE scope = 'family'");
});

afterAll(async () => {
  await context.close();
});

describe('系统商品与条码解析', () => {
  it('种子 24 条且重复执行幂等；系统条码命中且格式正确；第三方未配置时未知条码降级', async () => {
    const count = await context.pool.query("SELECT count(*)::int AS count FROM catalog_products WHERE scope = 'system'");
    expect(count.rows[0]?.count).toBe(SYSTEM_CATALOG_PRODUCT_SEEDS.length);
    expect(SYSTEM_CATALOG_PRODUCT_SEEDS.length).toBeGreaterThanOrEqual(20);
    expect(SYSTEM_CATALOG_PRODUCT_SEEDS.length).toBeLessThanOrEqual(50);

    const hit = await service().resolve(context.family.scope, '6900000000001');
    expect(hit).toMatchObject({ status: 'hit', format: 'ean13', fallback: null });
    expect(hit.product).toMatchObject({ scope: 'system', name: '塑料收纳盒' });
    expect(hit.product?.barcodes).toContain('6900000000001');

    const unavailable = await service().resolve(context.family.scope, '6999999999999');
    expect(unavailable).toMatchObject({ status: 'unavailable', product: null, fallback: 'manual' });

    const disabled = createProductCatalogService({ uow: context.uow, catalogEnabled: false });
    expect(await disabled.resolve(context.family.scope, '6999999999999')).toMatchObject({
      status: 'unavailable',
      fallback: 'manual',
    });
  });
});

describe('商品列表/搜索/分页', () => {
  it('系统商品可读、q 过滤、scope=family 仅家庭商品、游标分页', async () => {
    const listed = await service().listProducts(context.family.scope, { limit: 100 });
    expect(listed.items.length).toBe(SYSTEM_CATALOG_PRODUCT_SEEDS.length);
    expect(listed.items.every((item) => item.scope === 'system')).toBe(true);

    const searched = await service().listProducts(context.family.scope, { q: '收纳', limit: 100 });
    expect(searched.items.length).toBeGreaterThanOrEqual(2);

    const page = await service().listProducts(context.family.scope, { limit: 5 });
    expect(page.items).toHaveLength(5);
    expect(page.hasMore).toBe(true);
    const next = await service().listProducts(context.family.scope, { limit: 5, cursor: page.nextCursor as string });
    expect(next.items[0]?.id).not.toBe(page.items[0]?.id);
  });
});

describe('家庭商品 CRUD/版本/条码/合并/隔离', () => {
  it('创建/条码冲突/版本冲突/patch 后版本递增', async () => {
    const created = await service().createFamilyProduct(
      context.family.scope,
      {
        name: '家庭收纳盒',
        brand: '品牌A',
        manufacturer: '厂家A',
        description: '描述A',
        barcode: '6900000000101',
        tags: ['家庭'],
        sizeCm: [10, 10, 10],
      },
      meta,
    );
    expect(created).toMatchObject({
      scope: 'family',
      version: 1,
      status: 'active',
      brand: '品牌A',
      manufacturer: '厂家A',
      description: '描述A',
    });
    expect(created.barcodes).toEqual(['6900000000101']);

    await expect(
      service().createFamilyProduct(context.family.scope, { name: '重复条码', barcode: '6900000000101' }, meta),
    ).rejects.toMatchObject({ code: 'CONFLICT' });

    const patched = await service().patchFamilyProduct(
      context.family.scope,
      created.id,
      1,
      { name: '改名收纳盒', manufacturer: '厂家B', description: null, tags: ['家庭', '改名'] },
      meta,
    );
    expect(patched).toMatchObject({
      version: 2,
      name: '改名收纳盒',
      manufacturer: '厂家B',
      description: null,
    });

    await expect(
      service().patchFamilyProduct(context.family.scope, created.id, 1, { name: '旧版本' }, meta),
    ).rejects.toMatchObject({ code: 'CONFLICT', extension: { currentVersion: 2 } });
  });

  it('合并：目标保留两条条码、源标记 merged、审计一行', async () => {
    const target = await service().createFamilyProduct(
      context.family.scope,
      { name: '目标商品', barcode: '6900000000102' },
      meta,
    );
    const source = await service().createFamilyProduct(
      context.family.scope,
      { name: '源商品', barcode: '6900000000103' },
      meta,
    );
    const merged = await service().mergeProducts(context.family.scope, source.id, target.id, meta);
    expect(merged.id).toBe(target.id);
    expect(merged.barcodes.sort()).toEqual(['6900000000102', '6900000000103']);
    const sourceRow = await context.pool.query('SELECT status, merged_into_id FROM catalog_products WHERE id = $1', [source.id]);
    expect(sourceRow.rows[0]).toMatchObject({ status: 'merged', merged_into_id: target.id });
    const audit = await context.pool.query(
      "SELECT count(*)::int AS count FROM audit_logs WHERE action = 'catalog.family_product.merge'",
    );
    expect(audit.rows[0]?.count).toBe(1);
  });

  it('家庭商品隔离：其他家庭列表/解析不可见', async () => {
    const other = await createFamilyFixture(context.pool);
    const familyProduct = await service().createFamilyProduct(
      other.scope,
      { name: '他家商品', barcode: '6900000000104' },
      meta,
    );
    expect(await service().resolve(context.family.scope, '6900000000104')).toMatchObject({ status: 'unavailable' });
    const list = await service().listProducts(context.family.scope, { scope: 'family', limit: 100 });
    expect(list.items.find((item) => item.id === familyProduct.id)).toBeUndefined();
    await expect(service().patchFamilyProduct(context.family.scope, familyProduct.id, 1, { name: '越权' }, meta)).rejects.toBeInstanceOf(
      CatalogDomainError,
    );
  });
});
