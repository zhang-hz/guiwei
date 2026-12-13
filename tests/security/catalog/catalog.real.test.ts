/**
 * 商品目录真实链路行为用例（P3k/P9 expand task-88）。
 *
 * 真实 PostgreSQL + 真实 HTTP 监听 + 数据库 Cookie 会话；覆盖条码 resolve（家庭商品/未收录/校验）、
 * 家庭商品 CRUD 与 If-Match/幂等、合并（admin）、列表分页/搜索、跨家庭隔离、权限与限流。
 *
 * 运行（先构建 backend dist）：
 *   pnpm --filter @guiwei/backend build
 *   pnpm -w exec vitest run --config tests/security/catalog/vitest.catalog.config.ts
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  createClientForToken,
  createMemberSession,
  createRealApiContext,
  createSession,
  type RealApiContext,
} from '../../../apps/api/test/support/real-link-api-context.ts';
import type { ApiClient } from '../../helpers/api-client.ts';

let context: RealApiContext;
let ownerClient: ApiClient;
let editorClient: ApiClient;
let viewerClient: ApiClient;
let otherFamilyClient: ApiClient;

/** 读取 Problem.code。 */
function codeOf(response: { problem?: { code?: string } }): string | undefined {
  return response.problem?.code;
}

/** 创建家庭商品（editor，幂等）。 */
async function createFamilyProduct(
  client: ApiClient,
  body: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const response = await client.post<{ product: Record<string, unknown> }>('/catalog/family-products', {
    body,
    idempotencyKey: `catalog-create-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
  });
  expect(response.status).toBe(201);
  return response.body.product;
}

beforeAll(async () => {
  context = await createRealApiContext();
  const owner = await createSession(context, {
    userId: context.family.userId,
    familyId: context.family.familyId,
    memberId: context.family.memberId,
    role: 'owner',
  });
  ownerClient = createClientForToken(context, owner.token);
  const editor = await createMemberSession(context, 'editor');
  editorClient = createClientForToken(context, editor.token);
  const viewer = await createMemberSession(context, 'viewer');
  viewerClient = createClientForToken(context, viewer.token);

  // 另一家庭（跨家庭隔离）。
  const otherUserId = crypto.randomUUID();
  const otherFamilyId = crypto.randomUUID();
  await context.pool.query('INSERT INTO users (id, login_id, display_name) VALUES ($1, $2, $3)', [
    otherUserId,
    `other-catalog-${otherUserId.slice(0, 8)}`,
    '其他家庭',
  ]);
  await context.pool.query('INSERT INTO families (id, name, owner_user_id) VALUES ($1, $2, $3)', [
    otherFamilyId,
    '其他家庭',
    otherUserId,
  ]);
  const otherMemberId = crypto.randomUUID();
  await context.pool.query(
    'INSERT INTO family_members (id, family_id, user_id, role) VALUES ($1, $2, $3, $4)',
    [otherMemberId, otherFamilyId, otherUserId, 'owner'],
  );
  const otherSession = await createSession(context, {
    userId: otherUserId,
    familyId: otherFamilyId,
    memberId: otherMemberId,
    role: 'owner',
  });
  otherFamilyClient = createClientForToken(context, otherSession.token);
}, 180_000);

afterAll(async () => {
  await context?.close();
});

describe('真实链路：条码 resolve', () => {
  it('家庭商品条码命中、第三方未配置时未知条码降级、非法条码 422', async () => {
    const product = await createFamilyProduct(editorClient, {
      barcode: '6901234567892',
      name: '真实链路测试商品',
      brand: 'QA',
      category: '测试',
    });
    const hit = await editorClient.get<{
      status: string;
      product: { id: string; name: string; scope: string } | null;
      fallback: string | null;
    }>('/catalog/resolve?barcode=6901234567892');
    expect(hit.status).toBe(200);
    expect(hit.body.status).toBe('hit');
    expect(hit.body.product?.id).toBe(product.id);
    expect(hit.body.product?.name).toBe('真实链路测试商品');
    expect(hit.body.product?.scope).toBe('family');

    const unavailable = await editorClient.get<{ status: string; product: unknown; fallback: string | null }>(
      '/catalog/resolve?barcode=6900000000001',
    );
    expect(unavailable.status).toBe(200);
    expect(unavailable.body.status).toBe('unavailable');
    expect(unavailable.body.product).toBeNull();
    expect(unavailable.body.fallback).toBe('manual');

    expect((await editorClient.get('/catalog/resolve?barcode=123')).status).toBe(422);
    expect((await editorClient.get('/catalog/resolve')).status).toBe(422);
  });

  it('resolve 权限：viewer 403、未登录 401、跨家庭未命中', async () => {
    const viewer = await viewerClient.get('/catalog/resolve?barcode=6901234567892');
    expect(viewer.status).toBe(403);
    const anonymous = await fetch(`${context.apiBaseUrl}/catalog/resolve?barcode=6901234567892`);
    expect(anonymous.status).toBe(401);
    const other = await otherFamilyClient.get<{ status: string }>('/catalog/resolve?barcode=6901234567892');
    expect(other.status).toBe(200);
    expect(other.body.status).toBe('unavailable');
  });
});

describe('真实链路：家庭商品 CRUD 与权限', () => {
  it('editor 创建/修改；viewer 写 403；条码冲突 409；If-Match 428/409/200；admin 删除 204', async () => {
    const viewerCreate = await viewerClient.post('/catalog/family-products', {
      body: { name: 'viewer 商品' },
      idempotencyKey: `viewer-catalog-${Date.now()}`,
    });
    expect(viewerCreate.status).toBe(403);

    const product = await createFamilyProduct(editorClient, {
      barcode: '6901234567800',
      name: '可修改商品',
    });
    const duplicate = await editorClient.post('/catalog/family-products', {
      body: { barcode: '6901234567800', name: '重复条码商品' },
      idempotencyKey: `duplicate-catalog-${Date.now()}`,
    });
    expect(duplicate.status).toBe(409);
    expect(codeOf(duplicate)).toBe('CONFLICT');

    const missingMatch = await editorClient.patch(`/catalog/family-products/${String(product.id)}`, {
      body: { name: '改名' },
    });
    expect(missingMatch.status).toBe(428);
    expect(codeOf(missingMatch)).toBe('PRECONDITION_REQUIRED');

    const stale = await editorClient.patch(`/catalog/family-products/${String(product.id)}`, {
      body: { name: '改名' },
      ifMatch: 'W/"999999"',
    });
    expect(stale.status).toBe(409);
    expect(codeOf(stale)).toBe('CONFLICT');

    const patch = await editorClient.patch<{ product: { version: number; name: string } }>(
      `/catalog/family-products/${String(product.id)}`,
      { body: { name: '改名成功' }, ifMatch: `W/"${Number(product.version)}"` },
    );
    expect(patch.status).toBe(200);
    expect(patch.body.product.name).toBe('改名成功');
    expect(patch.body.product.version).toBe(Number(product.version) + 1);

    const editorDelete = await editorClient.delete(`/catalog/family-products/${String(product.id)}`);
    expect(editorDelete.status).toBe(403);
    const adminDelete = await ownerClient.delete(`/catalog/family-products/${String(product.id)}`);
    expect(adminDelete.status).toBe(204);
    const deletedResolve = await editorClient.get<{ status: string }>('/catalog/resolve?barcode=6901234567800');
    expect(deletedResolve.body.status).toBe('unavailable');
  });
});

describe('真实链路：列表分页、搜索与跨家庭隔离', () => {
  it('scope/q 过滤、游标分页无重复、viewer 可读、跨家庭隔离', async () => {
    const names = ['分页商品一', '分页商品二', '分页商品三'];
    for (let index = 0; index < names.length; index += 1) {
      await createFamilyProduct(editorClient, {
        barcode: `69012345678${String(10 + index)}`,
        name: names[index],
      });
    }
    const first = await ownerClient.get<{
      items: Array<{ id: string; name: string }>;
      hasMore: boolean;
      nextCursor: string | null;
    }>('/catalog/products?scope=family&limit=2');
    expect(first.status).toBe(200);
    expect(first.body.items.length).toBe(2);
    expect(first.body.hasMore).toBe(true);
    expect(first.body.nextCursor).toBeTruthy();
    const second = await ownerClient.get<{ items: Array<{ id: string }>; hasMore: boolean }>(
      `/catalog/products?scope=family&limit=2&cursor=${encodeURIComponent(first.body.nextCursor!)}`,
    );
    expect(second.status).toBe(200);
    expect(second.body.items.length).toBeGreaterThanOrEqual(1);
    expect(second.body.items.map((item) => item.id)).not.toContain(first.body.items[0]!.id);

    const search = await ownerClient.get<{ items: Array<{ name: string }> }>('/catalog/products?q=分页商品');
    expect(search.status).toBe(200);
    expect(search.body.items.length).toBeGreaterThanOrEqual(1);
    expect(search.body.items.every((item) => item.name.includes('分页商品'))).toBe(true);

    const viewerList = await viewerClient.get<{ items: unknown[] }>('/catalog/products?scope=family');
    expect(viewerList.status).toBe(200);
    const otherList = await otherFamilyClient.get<{ items: unknown[] }>('/catalog/products?scope=family');
    expect(otherList.status).toBe(200);
    expect(otherList.body.items).toEqual([]);
  });
});

describe('真实链路：合并（admin）', () => {
  it('合并迁移条码、源 merged、resolve 指向目标；editor 合并 403', async () => {
    const target = await createFamilyProduct(editorClient, {
      barcode: '6901234567830',
      name: '合并目标商品',
    });
    const source = await createFamilyProduct(editorClient, {
      barcode: '6901234567840',
      name: '合并源商品',
    });
    const forbidden = await editorClient.post(`/catalog/products/${String(source.id)}/merge`, {
      body: { intoId: target.id },
      idempotencyKey: `merge-editor-${Date.now()}`,
    });
    expect(forbidden.status).toBe(403);

    const merged = await ownerClient.post<{ product: { id: string } }>(
      `/catalog/products/${String(source.id)}/merge`,
      { body: { intoId: target.id }, idempotencyKey: `merge-owner-${Date.now()}` },
    );
    expect(merged.status).toBe(200);
    expect(merged.body.product.id).toBe(target.id);
    const resolved = await ownerClient.get<{ status: string; product: { id: string } | null }>(
      '/catalog/resolve?barcode=6901234567840',
    );
    expect(resolved.body.status).toBe('hit');
    expect(resolved.body.product?.id).toBe(target.id);
  });
});

describe('真实链路：resolve 限流', () => {
  it('60/min：第 61 次返回 429 RATE_LIMITED + Retry-After', async () => {
    const fresh = await createMemberSession(context, 'editor');
    const client = createClientForToken(context, fresh.token);
    let limited: Awaited<ReturnType<typeof client.get>> | null = null;
    let firstLimitedAt = 0;
    for (let index = 1; index <= 62; index += 1) {
      const response = await client.get('/catalog/resolve?barcode=6900000000002');
      if (response.status === 429) {
        limited = response;
        firstLimitedAt = index;
        break;
      }
      expect(response.status).toBe(200);
    }
    expect(limited).not.toBeNull();
    expect(firstLimitedAt).toBe(61);
    expect(limited!.problem?.code).toBe('RATE_LIMITED');
    expect(limited!.headers.get('retry-after')).toBeTruthy();
  });
});
