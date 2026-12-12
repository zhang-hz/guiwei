/**
 * 物品厂家/型号真实链路用例（真实 PostgreSQL + 真实 HTTP 监听 + Cookie 会话）。
 *
 * 覆盖：手动录入 manufacturer/modelName/purchasePriceCents 的创建、详情回读、
 * PATCH 更新与清空、超长 422；迁移前旧行（未写新列）详情返回 null。
 *
 * 运行：
 *   pnpm -w exec vitest run --config tests/security/items/vitest.items.config.ts
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  createClientForToken,
  createRealApiContext,
  createSession,
  type RealApiContext,
} from '../../../apps/api/test/support/real-link-api-context.ts';
import type { ApiClient } from '../../helpers/api-client.ts';

let context: RealApiContext;
let client: ApiClient;

beforeAll(async () => {
  context = await createRealApiContext();
  const owner = await createSession(context, {
    userId: context.family.userId,
    familyId: context.family.familyId,
    memberId: context.family.memberId,
    role: 'owner',
  });
  client = createClientForToken(context, owner.token);
});

afterAll(async () => {
  await context.close();
});

/** 创建物品并返回 item DTO。 */
async function createItem(body: Record<string, unknown>): Promise<Record<string, unknown>> {
  const response = await client.post<{ item: Record<string, unknown> }>('/items', {
    body,
    idempotencyKey: `item-info-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
  });
  expect(response.status).toBe(201);
  return response.body.item;
}

describe('物品厂家/型号真实链路', () => {
  it('创建/详情/PATCH 清空与超长 422', async () => {
    const created = await createItem({
      name: '抽纸',
      manufacturer: '清风',
      modelName: '3 层 100 抽',
      purchasePriceCents: 2990,
      currency: 'CNY',
      placement: { inbox: true },
    });
    expect(created.manufacturer).toBe('清风');
    expect(created.modelName).toBe('3 层 100 抽');
    expect(created.purchasePriceCents).toBe(2990);

    const detail = await client.get<{ item: Record<string, unknown> }>(`/items/${String(created.id)}`);
    expect(detail.status).toBe(200);
    expect(detail.body.item.manufacturer).toBe('清风');
    expect(detail.body.item.modelName).toBe('3 层 100 抽');

    const patched = await client.patch<{ item: Record<string, unknown> }>(`/items/${String(created.id)}`, {
      body: { manufacturer: '维达', modelName: null },
      ifMatch: String(created.version),
    });
    expect(patched.status).toBe(200);
    expect(patched.body.item.manufacturer).toBe('维达');
    expect(patched.body.item.modelName).toBeNull();

    const tooLong = 'x'.repeat(81);
    const rejectedCreate = await client.post('/items', {
      body: { name: '超长厂家', manufacturer: tooLong },
      idempotencyKey: `item-info-too-long-${Date.now()}`,
    });
    expect(rejectedCreate.status).toBe(422);
    expect(rejectedCreate.problem?.code).toBe('VALIDATION_FAILED');

    const rejectedPatch = await client.patch(`/items/${String(created.id)}`, {
      body: { modelName: tooLong },
      ifMatch: String(patched.body.item.version),
    });
    expect(rejectedPatch.status).toBe(422);
    expect(rejectedPatch.problem?.code).toBe('VALIDATION_FAILED');
  });

  it('迁移前旧数据详情返回 null', async () => {
    const legacyId = crypto.randomUUID();
    await context.pool.query(`INSERT INTO items (id, family_id, name) VALUES ($1, $2, '旧数据物品')`, [
      legacyId,
      context.family.familyId,
    ]);

    const detail = await client.get<{ item: Record<string, unknown> }>(`/items/${legacyId}`);
    expect(detail.status).toBe(200);
    expect(detail.body.item.manufacturer).toBeNull();
    expect(detail.body.item.modelName).toBeNull();
  });
});
