/**
 * 商品目录端点契约测试（L3）：resolve/products/family-products 的权限、幂等、If-Match、422/409/204；
 * 第三方缓存端点使用本地 fake HTTP 覆盖命中、缓存、家庭开关、删除与删除后重查。
 *
 * 系统商品种子由 `seedSystemCatalogProducts` 写入（需先构建 backend dist）。
 */
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { seedSystemCatalogProducts } from '@guiwei/backend';

import {
  createApiTestContext,
  createTestConfig,
  type ApiTestContext,
} from '../support/api-test-fixture.js';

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

  it('POST /catalog/barcode/prepare → 200 无缓存时无图 + warning，响应不含源图字段', async () => {
    const response = await context.app.inject({
      method: 'POST',
      url: '/api/v1/catalog/barcode/prepare',
      payload: { barcode: '6907376500099' },
    });
    expect(response.statusCode).toBe(200);
    const body = response.json() as Record<string, unknown>;
    expect(body).toMatchObject({
      barcode: '6907376500099',
      imageFileId: null,
      width: null,
      height: null,
      warning: expect.any(String),
    });
    expect(JSON.stringify(body)).not.toContain('source_image_url');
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
    const prepare = await viewerContext!.app.inject({
      method: 'POST',
      url: '/api/v1/catalog/barcode/prepare',
      payload: { barcode: '6907376500098' },
    });
    expect(prepare.statusCode).toBe(403);
  });
});

// 独立夹具：本地 fake ShowAPI + 真实 API 路由；覆盖永久缓存、家庭开关、删除与删除后重查。
describe('商品目录第三方缓存端点（本地 fake HTTP）', () => {
  let context: ApiTestContext | undefined;
  let server: Server | undefined;
  let calls = 0;
  let mode: 'hit' | 'miss' | 'error' = 'hit';

  /** 构造 ShowAPI 响应体。 */
  function showApiPayload(barcode: string): Record<string, unknown> {
    if (mode === 'miss') {
      return {
        showapi_res_code: 0,
        showapi_res_error: '',
        showapi_res_body: { ret_code: '-1', remark: '未查到相关信息！' },
      };
    }
    return {
      showapi_res_code: 0,
      showapi_res_error: '',
      showapi_res_body: {
        ret_code: '0',
        remark: '查询成功！',
        code: barcode,
        goodsName: '本地 fake 商品',
        manuName: 'fake 厂家',
        trademark: 'fake 品牌',
        spec: '500ml',
        goodsType: '个人护理>>洗护>>沐浴露',
        description: 'fake 描述',
        img: 'https://img.example.com/fake.jpg',
      },
    };
  }

  beforeAll(async () => {
    const listeningServer = createServer((request, response) => {
      calls += 1;
      let raw = '';
      request.on('data', (chunk) => {
        raw += String(chunk);
      });
      request.on('end', () => {
        if (mode === 'error') {
          response.statusCode = 503;
          response.end('error');
          return;
        }
        const barcode = new URLSearchParams(raw).get('code') ?? '';
        response.statusCode = 200;
        response.setHeader('content-type', 'application/json');
        response.end(JSON.stringify(showApiPayload(barcode)));
      });
    });
    server = listeningServer;
    await new Promise<void>((resolve) => listeningServer.listen(0, '127.0.0.1', resolve));
    const address = listeningServer.address() as AddressInfo;
    context = await createApiTestContext({
      config: createTestConfig({
        CATALOG_API_KEY: 'test-catalog-key',
        CATALOG_BASE_URL: `http://127.0.0.1:${address.port}/66-22`,
      }),
    });
  });

  beforeEach(async () => {
    calls = 0;
    mode = 'hit';
    await context!.pool.query(
      `UPDATE families
          SET settings = jsonb_set(settings, '{catalog}', '{"enabled":true}'::jsonb, true)
        WHERE id = $1`,
      [context!.family.familyId],
    );
  });

  afterAll(async () => {
    try {
      if (context !== undefined) await context.close();
    } finally {
      if (server !== undefined) {
        const serverToClose = server;
        serverToClose.closeIdleConnections();
        serverToClose.closeAllConnections();
        await new Promise<void>((resolve, reject) => {
          serverToClose.close((error) => (error === undefined ? resolve() : reject(error)));
        });
      }
    }
  });

  it('GET /catalog/resolve 命中第三方并写永久缓存；二次请求 0 外呼且 DTO 不含源图', async () => {
    const first = await context!.app.inject({
      method: 'GET',
      url: '/api/v1/catalog/resolve?barcode=6907376500056',
    });
    expect(first.statusCode).toBe(200);
    const body = first.json() as { status: string; product: Record<string, unknown> | null };
    expect(body.status).toBe('hit');
    expect(body.product).toMatchObject({
      scope: 'third_party_cache',
      manufacturer: 'fake 厂家',
      description: 'fake 描述',
    });
    expect(body.product).not.toHaveProperty('sourceImageUrl');
    expect(calls).toBe(1);

    const second = await context!.app.inject({
      method: 'GET',
      url: '/api/v1/catalog/resolve?barcode=6907376500056',
    });
    expect(second.statusCode).toBe(200);
    expect(calls).toBe(1);
  });

  it('POST /catalog/barcode/prepare 只读永久缓存：无缓存时 0 次 ShowAPI 外呼', async () => {
    calls = 0;
    const response = await context!.app.inject({
      method: 'POST',
      url: '/api/v1/catalog/barcode/prepare',
      payload: { barcode: '6907376500055' },
    });
    expect(response.statusCode).toBe(200);
    const body = response.json() as Record<string, unknown>;
    expect(body).toMatchObject({ imageFileId: null, width: null, height: null });
    expect(typeof body.warning).toBe('string');
    expect(calls).toBe(0);
  });

  it('家庭目录关闭时不外呼；永久缓存仍可读；无缓存返回 unavailable', async () => {
    const warm = await context!.app.inject({
      method: 'GET',
      url: '/api/v1/catalog/resolve?barcode=6907376500057',
    });
    expect(warm.statusCode).toBe(200);
    expect((warm.json() as { status: string }).status).toBe('hit');
    expect(calls).toBe(1);

    await context!.pool.query(
      `UPDATE families
          SET settings = jsonb_set(settings, '{catalog}', '{"enabled":false}'::jsonb, true)
        WHERE id = $1`,
      [context!.family.familyId],
    );

    const cached = await context!.app.inject({
      method: 'GET',
      url: '/api/v1/catalog/resolve?barcode=6907376500057',
    });
    expect(cached.statusCode).toBe(200);
    expect((cached.json() as { status: string }).status).toBe('hit');
    expect(calls).toBe(1);

    const unavailable = await context!.app.inject({
      method: 'GET',
      url: '/api/v1/catalog/resolve?barcode=6907376500058',
    });
    expect(unavailable.statusCode).toBe(200);
    expect(unavailable.json()).toMatchObject({ status: 'unavailable', fallback: 'manual' });
    expect(calls).toBe(1);
  });

  it('未收录写负缓存：二次请求 0 外呼', async () => {
    mode = 'miss';
    const first = await context!.app.inject({
      method: 'GET',
      url: '/api/v1/catalog/resolve?barcode=6907376500059',
    });
    expect(first.statusCode).toBe(200);
    expect(first.json()).toMatchObject({ status: 'miss', fallback: 'manual' });
    expect(calls).toBe(1);

    const second = await context!.app.inject({
      method: 'GET',
      url: '/api/v1/catalog/resolve?barcode=6907376500059',
    });
    expect(second.statusCode).toBe(200);
    expect(second.json()).toMatchObject({ status: 'miss' });
    expect(calls).toBe(1);
  });

  it('5xx 自动重试一次后 unavailable', async () => {
    mode = 'error';
    const response = await context!.app.inject({
      method: 'GET',
      url: '/api/v1/catalog/resolve?barcode=6907376500061',
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ status: 'unavailable', fallback: 'manual' });
    expect(calls).toBe(2);
  });

  it('DELETE /catalog/third-party-products/:id：admin + If-Match + 审计；删除后重新外呼', async () => {
    const resolved = await context!.app.inject({
      method: 'GET',
      url: '/api/v1/catalog/resolve?barcode=6907376500062',
    });
    expect(resolved.statusCode).toBe(200);
    expect((resolved.json() as { status: string }).status).toBe('hit');
    expect(calls).toBe(1);

    const rowResult = await context!.pool.query<{ id: string; version: number }>(
      'SELECT id, version FROM catalog_products WHERE source_ref = $1',
      ['showapi:6907376500062'],
    );
    const row = rowResult.rows[0];
    expect(row).toBeDefined();
    const productId = row!.id;
    const version = row!.version;

    const adminSession = context!.session;
    expect(adminSession).not.toBeNull();
    context!.setSession({
      ...adminSession!,
      scope: { ...adminSession!.scope!, role: 'editor' },
    });
    const forbidden = await context!.app.inject({
      method: 'DELETE',
      url: `/api/v1/catalog/third-party-products/${productId}`,
      headers: { 'if-match': `W/"${version}"` },
    });
    expect(forbidden.statusCode).toBe(403);
    context!.setSession(adminSession);

    const missingIfMatch = await context!.app.inject({
      method: 'DELETE',
      url: `/api/v1/catalog/third-party-products/${productId}`,
    });
    expect(missingIfMatch.statusCode).toBe(428);

    const stale = await context!.app.inject({
      method: 'DELETE',
      url: `/api/v1/catalog/third-party-products/${productId}`,
      headers: { 'if-match': 'W/"999999"' },
    });
    expect(stale.statusCode).toBe(409);
    expect(stale.json()).toMatchObject({ code: 'CONFLICT', currentVersion: version });

    const deleted = await context!.app.inject({
      method: 'DELETE',
      url: `/api/v1/catalog/third-party-products/${productId}`,
      headers: { 'if-match': `W/"${version}"` },
    });
    expect(deleted.statusCode).toBe(204);

    const repeated = await context!.app.inject({
      method: 'DELETE',
      url: `/api/v1/catalog/third-party-products/${productId}`,
      headers: { 'if-match': `W/"${version}"` },
    });
    expect(repeated.statusCode).toBe(404);

    const audit = await context!.pool.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM audit_logs
        WHERE action = 'catalog.third_party_product.delete' AND entity_id = $1`,
      [productId],
    );
    expect(Number(audit.rows[0]?.count)).toBe(1);

    const requery = await context!.app.inject({
      method: 'GET',
      url: '/api/v1/catalog/resolve?barcode=6907376500062',
    });
    expect(requery.statusCode).toBe(200);
    expect((requery.json() as { status: string }).status).toBe('hit');
    expect(calls).toBe(2);
  });
});
