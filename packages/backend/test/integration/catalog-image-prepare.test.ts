/**
 * 商品图准备服务集成测试（真实 PostgreSQL + 伪 provider/importer）。
 *
 * 覆盖：缓存不存在、源图缺失、源图过期、新鲜下载成功、归档失败降级、prepare 不调用 ShowAPI；
 * 媒体归档与内容寻址去重由 `test/media/upload-service.test.ts` 的真实上传链路覆盖。
 */
import { randomUUID } from 'node:crypto';

import type { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { closePool } from '../../src/db/pool';
import { createUnitOfWork, type UnitOfWork } from '../../src/db/uow';
import { applyMigrations } from '../../src/migrations/runner';
import {
  CATALOG_IMAGE_PREPARE_WARNINGS,
  CatalogImageError,
  createProductCatalogService,
  type CatalogImageImporter,
  type CatalogProvider,
  type ProductCatalogService,
} from '../../src/modules/catalog/index';
import { createFamilyFixture, type FamilyFixture } from '../support/database-fixture';
import { createTestPool, resetPublicSchema } from '../support/test-database';

/** 测试上下文。 */
interface PrepareTestContext {
  readonly pool: Pool;
  readonly uow: UnitOfWork;
  readonly family: FamilyFixture;
  close(): Promise<void>;
}

let context: PrepareTestContext;

/** 第三方外呼计数与商品图地址。 */
interface ProviderState {
  calls: number;
  imageUrl: string | null;
}

/** 构造伪 provider：记录调用次数并按配置返回源图地址。 */
function createProvider(state: ProviderState): CatalogProvider {
  return {
    name: 'fake-showapi',
    async lookup() {
      state.calls += 1;
      return {
        status: 'hit',
        product: {
          name: '条码商品',
          brand: '品牌',
          manufacturer: '厂家',
          description: null,
          category: null,
          specs: [],
          imageUrl: state.imageUrl,
        },
      };
    },
  };
}

/** 以真实 UoW + 伪 provider/importer 构造目录服务。 */
function createService(provider: CatalogProvider, importer?: CatalogImageImporter): ProductCatalogService {
  return createProductCatalogService({
    uow: context.uow,
    provider,
    ...(importer === undefined ? {} : { imageImporter: importer }),
  });
}

beforeAll(async () => {
  const pool = createTestPool();
  await resetPublicSchema(pool);
  await applyMigrations(pool, { embeddingEnabled: false });
  const uow = createUnitOfWork({ pool });
  const family = await createFamilyFixture(pool);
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
  await context.pool.query("DELETE FROM catalog_products WHERE scope = 'third_party_cache'");
  await context.pool.query("DELETE FROM catalog_lookup_cache WHERE source = 'showapi'");
});

afterAll(async () => {
  await context.close();
});

describe('POST /catalog/barcode/prepare 服务语义', () => {
  it('缓存不存在：返回无图 warning，且不调用 ShowAPI', async () => {
    const state: ProviderState = { calls: 0, imageUrl: 'https://img.example.com/product.png' };
    const result = await createService(createProvider(state)).prepareBarcodeImage(
      context.family.scope,
      '6907376502001',
    );
    expect(result).toEqual({
      barcode: '6907376502001',
      imageFileId: null,
      width: null,
      height: null,
      warning: CATALOG_IMAGE_PREPARE_WARNINGS.cacheMissing,
    });
    expect(state.calls).toBe(0);
  });

  it('缓存无源图：返回无图 warning，且不调用 importer', async () => {
    const state: ProviderState = { calls: 0, imageUrl: null };
    const importer: CatalogImageImporter = {
      importImage: vi.fn(async () => ({ fileId: randomUUID(), width: 1, height: 1 })),
    };
    const service = createService(createProvider(state), importer);
    await service.resolve(context.family.scope, '6907376502002');
    expect(state.calls).toBe(1);

    const result = await service.prepareBarcodeImage(context.family.scope, '6907376502002');
    expect(result).toMatchObject({
      imageFileId: null,
      width: null,
      height: null,
      warning: CATALOG_IMAGE_PREPARE_WARNINGS.imageMissing,
    });
    expect(importer.importImage).not.toHaveBeenCalled();
  });

  it('源图超过约 24 小时新鲜窗口：不下载，返回过期 warning', async () => {
    const state: ProviderState = { calls: 0, imageUrl: 'https://img.example.com/expired.png' };
    const importer: CatalogImageImporter = {
      importImage: vi.fn(async () => ({ fileId: randomUUID(), width: 1, height: 1 })),
    };
    const service = createService(createProvider(state), importer);
    await service.resolve(context.family.scope, '6907376502003');
    await context.pool.query(
      `UPDATE catalog_products
          SET source_image_fetched_at = now() - interval '25 hours'
        WHERE scope = 'third_party_cache' AND source_ref = $1`,
      ['showapi:6907376502003'],
    );

    const result = await service.prepareBarcodeImage(context.family.scope, '6907376502003');
    expect(result).toMatchObject({
      imageFileId: null,
      warning: CATALOG_IMAGE_PREPARE_WARNINGS.imageExpired,
    });
    expect(importer.importImage).not.toHaveBeenCalled();
  });

  it('源图新鲜：返回归档 fileId 与尺寸，prepare 不调用 ShowAPI，响应不包含源图 URL', async () => {
    const state: ProviderState = { calls: 0, imageUrl: 'https://img.example.com/fresh.png' };
    const importer: CatalogImageImporter = {
      importImage: vi.fn(async () => ({ fileId: randomUUID(), width: 800, height: 600 })),
    };
    const service = createService(createProvider(state), importer);
    await service.resolve(context.family.scope, '6907376502004');
    expect(state.calls).toBe(1);

    const result = await service.prepareBarcodeImage(context.family.scope, '6907376502004', {
      requestId: 'req-catalog-prepare',
    });
    expect(result).toMatchObject({ imageFileId: expect.any(String), width: 800, height: 600, warning: null });
    expect(state.calls).toBe(1);
    expect(importer.importImage).toHaveBeenCalledTimes(1);
    expect(importer.importImage).toHaveBeenCalledWith(context.family.scope, {
      sourceUrl: 'https://img.example.com/fresh.png',
      requestId: 'req-catalog-prepare',
    });
    expect(JSON.stringify(result)).not.toContain('img.example.com');
  });

  it('媒体归档失败：返回 200 无图 warning，不向上抛错', async () => {
    const state: ProviderState = { calls: 0, imageUrl: 'https://img.example.com/archive-fail.png' };
    const importer: CatalogImageImporter = {
      importImage: async () => {
        throw new CatalogImageError('archive_failed', '商品图归档失败');
      },
    };
    const service = createService(createProvider(state), importer);
    await service.resolve(context.family.scope, '6907376502005');

    const result = await service.prepareBarcodeImage(context.family.scope, '6907376502005');
    expect(result).toMatchObject({
      imageFileId: null,
      width: null,
      height: null,
      warning: CATALOG_IMAGE_PREPARE_WARNINGS.archiveFailed,
    });
  });

  it('下载校验拒绝（私网/非图片/超限）映射为可读 warning', async () => {
    const state: ProviderState = { calls: 0, imageUrl: 'https://img.example.com/blocked.png' };
    const importer: CatalogImageImporter = {
      importImage: async () => {
        throw new CatalogImageError('blocked_target', '商品图地址不可访问');
      },
    };
    const service = createService(createProvider(state), importer);
    await service.resolve(context.family.scope, '6907376502006');

    const result = await service.prepareBarcodeImage(context.family.scope, '6907376502006');
    expect(result).toMatchObject({
      imageFileId: null,
      warning: CATALOG_IMAGE_PREPARE_WARNINGS.blocked,
    });
  });
});
