/**
 * 商品目录端点契约测试（L3）：resolve/products/family-products 的权限、幂等、If-Match、422/409/204。
 *
 * 系统商品种子由 `seedSystemCatalogProducts` 写入（需先构建 backend dist）。
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { seedSystemCatalogProducts } from '@guiwei/backend';

import { createApiTestContext, type ApiTestContext } from '../support/api-test-fixture.js';

let context: ApiTestContext;

beforeAll(async () => {
  context = await createApiTestContext();
  await seedSystemCatalogProducts({ query: context.pool.query.bind(context.pool) });
});

afterAll(async () => {
  await context.close();
});

describe('商品目录端点', () => {
  it('GET /catalog/resolve → 200 命中系统商品（ean13）', async () => {
    const response = await context.app.inject({ method: 'GET', url: '/api/v1/catalog/resolve?barcode=6900000000001' });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      status: 'hit',
      format: 'ean13',
      product: { scope: 'system', name: '塑料收纳盒' },
    });
  });

  it('GET /catalog/products → 200 分页列表与 q 过滤', async () => {
    const response = await context.app.inject({ method: 'GET', url: '/api/v1/catalog/products?limit=10' });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ items: expect.any(Array), hasMore: true });
    const searched = await context.app.inject({
      method: 'GET',
      url: '/api/v1/catalog/products?q=' + encodeURIComponent('收纳') + '&limit=50',
    });
    expect(searched.statusCode).toBe(200);
    expect((searched.json() as { items: unknown[] }).items.length).toBeGreaterThanOrEqual(1);
  });

  it('家庭商品 create（201+幂等重放）/If-Match patch/delete 204/422', async () => {
    const payload = { name: '接口家庭商品', barcode: '6900000000201', tags: ['api'] };
    const created = await context.app.inject({
      method: 'POST',
      url: '/api/v1/catalog/family-products',
      headers: { 'idempotency-key': 'catalog-it-create-0001' },
      payload,
    });
    expect(created.statusCode).toBe(201);
    const product = (created.json() as { product: { id: string; version: number } }).product;
    expect(product.version).toBe(1);

    const replay = await context.app.inject({
      method: 'POST',
      url: '/api/v1/catalog/family-products',
      headers: { 'idempotency-key': 'catalog-it-create-0001' },
      payload,
    });
    expect(replay.statusCode).toBe(201);
    expect(replay.headers['idempotent-replayed']).toBe('true');
    expect((replay.json() as { product: { id: string } }).product.id).toBe(product.id);

    const patched = await context.app.inject({
      method: 'PATCH',
      url: `/api/v1/catalog/family-products/${product.id}`,
      headers: { 'if-match': 'W/"1"' },
      payload: { name: '接口家庭商品-改名' },
    });
    expect(patched.statusCode).toBe(200);
    expect((patched.json() as { product: { version: number } }).product.version).toBe(2);

    const stale = await context.app.inject({
      method: 'PATCH',
      url: `/api/v1/catalog/family-products/${product.id}`,
      headers: { 'if-match': 'W/"1"' },
      payload: { name: '旧版本' },
    });
    expect(stale.statusCode).toBe(409);
    expect(stale.json()).toMatchObject({ code: 'CONFLICT', currentVersion: 2 });

    const missingIfMatch = await context.app.inject({
      method: 'PATCH',
      url: `/api/v1/catalog/family-products/${product.id}`,
      payload: { name: 'x' },
    });
    // 共享错误码契约：If-Match 缺失/非法 → 428 PRECONDITION_REQUIRED。
    expect(missingIfMatch.statusCode).toBe(428);

    const deleted = await context.app.inject({
      method: 'DELETE',
      url: `/api/v1/catalog/family-products/${product.id}`,
    });
    expect(deleted.statusCode).toBe(204);

    const invalid = await context.app.inject({
      method: 'POST',
      url: '/api/v1/catalog/family-products',
      headers: { 'idempotency-key': 'catalog-it-create-bad' },
      payload: { name: '', barcode: '123' },
    });
    expect(invalid.statusCode).toBe(422);
  });

  it('POST /catalog/products/:id/merge → 合并条码并标记源 merged（admin+幂等）', async () => {
    const create = async (name: string, barcode: string, idemKey: string): Promise<string> => {
      const response = await context.app.inject({
        method: 'POST',
        url: '/api/v1/catalog/family-products',
        headers: { 'idempotency-key': idemKey },
        payload: { name, barcode },
      });
      expect(response.statusCode).toBe(201);
      return (response.json() as { product: { id: string } }).product.id;
    };
    const targetId = await create('合并目标', '6900000000301', 'catalog-it-merge-t001');
    const sourceId = await create('合并源', '6900000000302', 'catalog-it-merge-s001');
    const merged = await context.app.inject({
      method: 'POST',
      url: `/api/v1/catalog/products/${sourceId}/merge`,
      headers: { 'idempotency-key': 'catalog-it-merge-op1' },
      payload: { intoId: targetId },
    });
    expect(merged.statusCode).toBe(200);
    const product = (merged.json() as { product: { id: string; barcodes: string[] } }).product;
    expect(product.id).toBe(targetId);
    expect([...product.barcodes].sort()).toEqual(['6900000000301', '6900000000302']);
    const replay = await context.app.inject({
      method: 'POST',
      url: `/api/v1/catalog/products/${sourceId}/merge`,
      headers: { 'idempotency-key': 'catalog-it-merge-op1' },
      payload: { intoId: targetId },
    });
    expect(replay.statusCode).toBe(200);
    expect(replay.headers['idempotent-replayed']).toBe('true');
  });
});

// 独立夹具：viewer 不能写目录（新建夹具会重置测试库，故放在主夹具之后）。
describe('商品目录权限矩阵（viewer）', () => {
  let viewerContext: ApiTestContext | undefined;

  beforeAll(async () => {
    viewerContext = await createApiTestContext({ sessionRole: 'viewer' });
  });

  afterAll(async () => {
    if (viewerContext !== undefined) await viewerContext.close();
  });

  it('viewer 读取允许、写入 403', async () => {
    const read = await viewerContext!.app.inject({ method: 'GET', url: '/api/v1/catalog/products?limit=5' });
    expect(read.statusCode).toBe(200);
    const write = await viewerContext!.app.inject({
      method: 'POST',
      url: '/api/v1/catalog/family-products',
      headers: { 'idempotency-key': 'catalog-it-viewer-0001' },
      payload: { name: 'viewer 商品' },
    });
    expect(write.statusCode).toBe(403);
  });
});
