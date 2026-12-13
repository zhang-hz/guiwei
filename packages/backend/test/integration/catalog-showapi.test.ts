/**
 * 商品目录第三方缓存集成测试（真实 PostgreSQL、注入 fake provider；无外网）。
 *
 * 覆盖：永久正缓存命中零外呼、源图过期刷新整条覆盖、刷新失败保留旧字段、负缓存 7 天、
 * 一次逻辑查询最多两次尝试与错误分类、家庭目录开关、第三方缓存硬删除与审计、删除后重查、
 * 以及家庭商品优先于第三方缓存。
 */

import type { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { closePool } from '../../src/db/pool';
import { createUnitOfWork, type UnitOfWork } from '../../src/db/uow';
import {
  createProductCatalogService,
  showApiSourceRef,
  type CatalogProvider,
  type CatalogProviderErrorKind,
  type CatalogProviderOutcome,
  type CatalogProviderProduct,
  type ProductCatalogService,
} from '../../src/modules/catalog/index';
import { applyMigrations } from '../../src/migrations/runner';
import { createFamilyFixture, type FamilyFixture } from '../support/database-fixture';
import {
  createTestPool,
  describeTestDatabaseTarget,
  resetPublicSchema,
  resolveTestDatabaseUrl,
} from '../support/test-database';

/** 集成测试上下文。 */
interface ShowApiCatalogContext {
  readonly pool: Pool;
  readonly uow: UnitOfWork;
  readonly family: FamilyFixture;
  close(): Promise<void>;
}

/** 可编排结果的 fake provider（记录外呼次数与条码）。 */
class FakeCatalogProvider implements CatalogProvider {
  public readonly name = 'fake-showapi';
  public calls = 0;
  public readonly barcodes: string[] = [];
  public queue: CatalogProviderOutcome[] = [];
  public fallback: CatalogProviderOutcome = { status: 'miss' };

  public async lookup(barcode: string, _signal: AbortSignal): Promise<CatalogProviderOutcome> {
    this.calls += 1;
    this.barcodes.push(barcode);
    return this.queue.shift() ?? this.fallback;
  }

  /** 清空调用计数、队列与默认结果。 */
  public reset(): void {
    this.calls = 0;
    this.barcodes.length = 0;
    this.queue = [];
    this.fallback = { status: 'miss' };
  }
}

const BARCODE = '6907376500056';
const SOURCE_REF = showApiSourceRef(BARCODE);
const META = { requestId: 'catalog-showapi-it' };
const DAY_MS = 24 * 60 * 60 * 1000;

/** 第一版商品字段。 */
const PRODUCT_V1: CatalogProviderProduct = {
  name: '强生婴儿牛奶沐浴露300毫升',
  brand: '强生婴儿',
  manufacturer: '强生(中国)有限公司',
  description: '个人护理用品',
  category: '皮肤护理品',
  specs: [{ label: '规格', value: '300毫升' }],
  imageUrl: 'https://img.example.com/product-v1.jpg',
};

/** 第二版商品字段（模拟 provider 刷新）。 */
const PRODUCT_V2: CatalogProviderProduct = {
  ...PRODUCT_V1,
  name: '强生婴儿牛奶沐浴露 300ml',
  manufacturer: '强生（中国）有限公司',
  description: '洗浴与身体护理',
  imageUrl: 'https://img.example.com/product-v2.jpg',
};

/** 命中结果。 */
function hit(product: CatalogProviderProduct): CatalogProviderOutcome {
  return { status: 'hit', product };
}

/** 错误结果。 */
function providerError(
  kind: CatalogProviderErrorKind,
  retryable: boolean,
): CatalogProviderOutcome {
  return { status: 'error', error: { kind, retryable, statusCode: null, code: kind } };
}

let context: ShowApiCatalogContext;
let provider: FakeCatalogProvider;
let service: ProductCatalogService;
let now: Date;

beforeAll(async () => {
  const connectionString = resolveTestDatabaseUrl();
  console.info(`[catalog-showapi.test] 测试库目标 ${JSON.stringify(describeTestDatabaseTarget(connectionString))}`);
  const pool = createTestPool(connectionString);
  await resetPublicSchema(pool);
  await applyMigrations(pool, { embeddingEnabled: false });
  const uow = createUnitOfWork({ pool });
  const family = await createFamilyFixture(pool);
  provider = new FakeCatalogProvider();
  now = new Date('2026-06-01T00:00:00.000Z');
  service = createProductCatalogService({ uow, provider, now: () => now });
  context = {
    pool,
    uow,
    family,
    async close() {
      await closePool(pool);
    },
  };
});

beforeEach(async () => {
  await context.pool.query("DELETE FROM catalog_products WHERE scope IN ('family', 'third_party_cache')");
  await context.pool.query('DELETE FROM catalog_lookup_cache');
  provider.reset();
  now = new Date('2026-06-01T00:00:00.000Z');
});

afterAll(async () => {
  await context.close();
});

describe('第三方永久正缓存', () => {
  it('首次写入、二次 0 外呼；DTO 不含源图地址', async () => {
    provider.fallback = hit(PRODUCT_V1);

    const first = await service.resolve(context.family.scope, BARCODE);
    expect(first.status).toBe('hit');
    expect(first.product).toMatchObject({
      scope: 'third_party_cache',
      name: PRODUCT_V1.name,
      brand: PRODUCT_V1.brand,
      manufacturer: PRODUCT_V1.manufacturer,
      description: PRODUCT_V1.description,
    });
    expect(first.product).not.toHaveProperty('sourceImageUrl');
    expect(provider.calls).toBe(1);

    const second = await service.resolve(context.family.scope, BARCODE);
    expect(second.status).toBe('hit');
    expect(provider.calls).toBe(1);

    const rows = await context.pool.query<{
      source_ref: string;
      source_image_url: string | null;
      source_image_fetched_at: Date | null;
      version: number;
      barcodes: string[];
    }>(
      `SELECT p.source_ref, p.source_image_url, p.source_image_fetched_at, p.version,
              COALESCE(array_agg(b.barcode) FILTER (WHERE b.barcode IS NOT NULL), '{}') AS barcodes
         FROM catalog_products p
         LEFT JOIN product_barcodes b ON b.product_id = p.id
        WHERE p.source_ref = $1
        GROUP BY p.id`,
      [SOURCE_REF],
    );
    expect(rows.rows).toHaveLength(1);
    expect(rows.rows[0]?.source_image_url).toBe(PRODUCT_V1.imageUrl);
    expect(rows.rows[0]?.source_image_fetched_at?.toISOString()).toBe(now.toISOString());
    expect(rows.rows[0]?.version).toBe(1);
    expect(rows.rows[0]?.barcodes).toContain(BARCODE);
    const negative = await context.pool.query(
      'SELECT 1 FROM catalog_lookup_cache WHERE barcode = $1',
      [BARCODE],
    );
    expect(negative.rowCount).toBe(0);
  });

  it('源图超过约 24 小时：同一次查询刷新并整条覆盖', async () => {
    provider.fallback = hit(PRODUCT_V1);
    await service.resolve(context.family.scope, BARCODE);
    const staleAt = new Date(now.getTime() - 25 * 60 * 60 * 1000);
    await context.pool.query(
      `UPDATE catalog_products
          SET source_image_fetched_at = $2, name = '旧名称'
        WHERE source_ref = $1`,
      [SOURCE_REF, staleAt],
    );

    provider.fallback = hit(PRODUCT_V2);
    const refreshed = await service.resolve(context.family.scope, BARCODE);

    expect(refreshed.status).toBe('hit');
    expect(refreshed.product).toMatchObject({
      scope: 'third_party_cache',
      name: PRODUCT_V2.name,
      manufacturer: PRODUCT_V2.manufacturer,
      description: PRODUCT_V2.description,
    });
    expect(provider.calls).toBe(2);
    const rows = await context.pool.query<{
      source_image_url: string | null;
      source_image_fetched_at: Date | null;
      version: number;
      count: string;
    }>(
      `SELECT source_image_url, source_image_fetched_at, version, count(*) OVER ()::text AS count
         FROM catalog_products
        WHERE source_ref = $1`,
      [SOURCE_REF],
    );
    expect(rows.rows).toHaveLength(1);
    expect(rows.rows[0]?.count).toBe('1');
    expect(rows.rows[0]?.source_image_url).toBe(PRODUCT_V2.imageUrl);
    expect(rows.rows[0]?.source_image_fetched_at?.toISOString()).toBe(now.toISOString());
    expect(rows.rows[0]?.version).toBe(2);
  });

  it('刷新失败保留旧字段与旧源图，可重试错误最多两次尝试', async () => {
    provider.fallback = hit(PRODUCT_V1);
    await service.resolve(context.family.scope, BARCODE);
    await context.pool.query(
      `UPDATE catalog_products
          SET source_image_fetched_at = $2, name = '旧名称'
        WHERE source_ref = $1`,
      [SOURCE_REF, new Date(now.getTime() - 25 * 60 * 60 * 1000)],
    );
    const callsBeforeRefresh = provider.calls;

    provider.fallback = providerError('server', true);
    const result = await service.resolve(context.family.scope, BARCODE);

    expect(result.status).toBe('hit');
    expect(result.product).toMatchObject({ name: '旧名称' });
    expect(provider.calls - callsBeforeRefresh).toBe(2);
    const row = await context.pool.query<{
      name: string;
      source_image_url: string | null;
      version: number;
    }>(
      'SELECT name, source_image_url, version FROM catalog_products WHERE source_ref = $1',
      [SOURCE_REF],
    );
    expect(row.rows[0]).toMatchObject({
      name: '旧名称',
      source_image_url: PRODUCT_V1.imageUrl,
      version: 1,
    });
  });

  it('刷新失败且不可重试时只尝试一次，仍返回旧命中', async () => {
    provider.fallback = hit(PRODUCT_V1);
    await service.resolve(context.family.scope, BARCODE);
    await context.pool.query(
      `UPDATE catalog_products
          SET source_image_fetched_at = $2
        WHERE source_ref = $1`,
      [SOURCE_REF, new Date(now.getTime() - 25 * 60 * 60 * 1000)],
    );
    const callsBeforeRefresh = provider.calls;

    provider.fallback = providerError('rate_limited', false);
    const result = await service.resolve(context.family.scope, BARCODE);
    expect(result.status).toBe('hit');
    expect(provider.calls - callsBeforeRefresh).toBe(1);
  });
});

describe('未收录负缓存与外呼重试', () => {
  it('未收录写 7 天负缓存；期内 0 外呼；过期后重新查询并清理负缓存', async () => {
    provider.fallback = { status: 'miss' };
    const first = await service.resolve(context.family.scope, BARCODE);
    expect(first.status).toBe('miss');
    expect(provider.calls).toBe(1);

    const cached = await context.pool.query<{ fetched_at: Date; expires_at: Date }>(
      'SELECT fetched_at, expires_at FROM catalog_lookup_cache WHERE barcode = $1 AND source = $2',
      [BARCODE, 'showapi'],
    );
    expect(cached.rows[0]).toBeDefined();
    const fetchedAt = cached.rows[0]!.fetched_at;
    const expiresAt = cached.rows[0]!.expires_at;
    expect(expiresAt.getTime() - fetchedAt.getTime()).toBe(7 * DAY_MS);

    const second = await service.resolve(context.family.scope, BARCODE);
    expect(second.status).toBe('miss');
    expect(provider.calls).toBe(1);

    await context.pool.query(
      'UPDATE catalog_lookup_cache SET expires_at = $2 WHERE barcode = $1',
      [BARCODE, new Date(now.getTime() - 1_000)],
    );
    provider.fallback = hit(PRODUCT_V1);
    const third = await service.resolve(context.family.scope, BARCODE);
    expect(third.status).toBe('hit');
    expect(provider.calls).toBe(2);
    const negativeAfterHit = await context.pool.query(
      'SELECT 1 FROM catalog_lookup_cache WHERE barcode = $1',
      [BARCODE],
    );
    expect(negativeAfterHit.rowCount).toBe(0);
  });

  it('5xx 后自动重试一次并命中', async () => {
    provider.queue = [providerError('server', true), hit(PRODUCT_V1)];
    const result = await service.resolve(context.family.scope, BARCODE);
    expect(result.status).toBe('hit');
    expect(provider.calls).toBe(2);
    expect(provider.barcodes).toEqual([BARCODE, BARCODE]);
  });

  it('429/4xx 不重试，返回 unavailable 且不写负缓存', async () => {
    provider.fallback = providerError('client', false);
    const result = await service.resolve(context.family.scope, BARCODE);
    expect(result.status).toBe('unavailable');
    expect(provider.calls).toBe(1);
    const negative = await context.pool.query(
      'SELECT 1 FROM catalog_lookup_cache WHERE barcode = $1',
      [BARCODE],
    );
    expect(negative.rowCount).toBe(0);
  });

  it('两次可重试失败后 unavailable，不写负缓存', async () => {
    provider.queue = [providerError('network', true), providerError('timeout', true)];
    const result = await service.resolve(context.family.scope, BARCODE);
    expect(result.status).toBe('unavailable');
    expect(provider.calls).toBe(2);
    const negative = await context.pool.query(
      'SELECT 1 FROM catalog_lookup_cache WHERE barcode = $1',
      [BARCODE],
    );
    expect(negative.rowCount).toBe(0);
  });
});

describe('家庭目录开关', () => {
  it('家庭关闭时 0 外呼；永久缓存仍可读', async () => {
    provider.fallback = hit(PRODUCT_V1);
    const disabled = await service.resolve(context.family.scope, BARCODE, { catalogEnabled: false });
    expect(disabled).toMatchObject({ status: 'unavailable', fallback: 'manual' });
    expect(provider.calls).toBe(0);

    const enabled = await service.resolve(context.family.scope, BARCODE, { catalogEnabled: true });
    expect(enabled.status).toBe('hit');
    expect(provider.calls).toBe(1);

    const cachedWhileDisabled = await service.resolve(context.family.scope, BARCODE, {
      catalogEnabled: false,
    });
    expect(cachedWhileDisabled.status).toBe('hit');
    expect(provider.calls).toBe(1);
  });
});

describe('家庭商品优先与第三方缓存删除', () => {
  it('同条码家庭商品优先于第三方缓存，且不触发刷新外呼', async () => {
    provider.fallback = hit(PRODUCT_V1);
    await service.resolve(context.family.scope, BARCODE);
    const familyProduct = await service.createFamilyProduct(
      context.family.scope,
      { name: '家庭优先商品', barcode: BARCODE },
      META,
    );

    const resolved = await service.resolve(context.family.scope, BARCODE);
    expect(resolved.status).toBe('hit');
    expect(resolved.product).toMatchObject({ id: familyProduct.id, scope: 'family', name: '家庭优先商品' });
    expect(provider.calls).toBe(1);
  });

  it('硬删除：版本校验、商品/条码/负缓存清理、审计、重复删除 404、删除后重新外呼', async () => {
    provider.fallback = hit(PRODUCT_V1);
    const resolved = await service.resolve(context.family.scope, BARCODE);
    expect(resolved.product).not.toBeNull();
    const product = resolved.product!;
    await context.pool.query(
      `INSERT INTO catalog_lookup_cache (barcode, source, payload, fetched_at, expires_at)
       VALUES ($1, 'showapi', '{"status":"miss"}'::jsonb, $2, $3)`,
      [BARCODE, now, new Date(now.getTime() + DAY_MS)],
    );

    await expect(
      service.deleteThirdPartyProduct(
        context.family.scope,
        product.id,
        product.version + 1,
        META,
      ),
    ).rejects.toMatchObject({ code: 'CONFLICT', extension: { currentVersion: product.version } });

    await service.deleteThirdPartyProduct(context.family.scope, product.id, product.version, META);

    const productRows = await context.pool.query('SELECT 1 FROM catalog_products WHERE id = $1', [
      product.id,
    ]);
    expect(productRows.rowCount).toBe(0);
    const barcodeRows = await context.pool.query(
      'SELECT 1 FROM product_barcodes WHERE product_id = $1',
      [product.id],
    );
    expect(barcodeRows.rowCount).toBe(0);
    const negativeRows = await context.pool.query(
      'SELECT 1 FROM catalog_lookup_cache WHERE barcode = $1',
      [BARCODE],
    );
    expect(negativeRows.rowCount).toBe(0);
    const audit = await context.pool.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM audit_logs
        WHERE action = 'catalog.third_party_product.delete' AND entity_id = $1`,
      [product.id],
    );
    expect(Number(audit.rows[0]?.count)).toBe(1);
    await expect(
      service.deleteThirdPartyProduct(context.family.scope, product.id, product.version, META),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });

    const callsBeforeRequery = provider.calls;
    const again = await service.resolve(context.family.scope, BARCODE);
    expect(again.status).toBe('hit');
    expect(provider.calls).toBe(callsBeforeRequery + 1);
  });

  it('非第三方作用域商品删除返回 404', async () => {
    const familyProduct = await service.createFamilyProduct(
      context.family.scope,
      { name: '家庭商品' },
      META,
    );
    await expect(
      service.deleteThirdPartyProduct(
        context.family.scope,
        familyProduct.id,
        familyProduct.version,
        META,
      ),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});
