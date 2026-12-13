/**
 * AI 端点契约测试（Fastify inject；测试配置 AI_ENABLED=false → 明确 503，无网络、无 200 降级）。
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createApiTestContext, type ApiTestContext } from '../support/api-test-fixture.js';

let context: ApiTestContext;

beforeAll(async () => {
  context = await createApiTestContext();
});

afterAll(async () => {
  await context.close();
});

describe('AI 端点（部署级关闭 → 明确错误）', () => {
  it('POST /ai/recognize → 503 AI_UNAVAILABLE Problem，不返回 degraded/fallback 成功形状', async () => {
    const response = await context.app.inject({
      method: 'POST',
      url: '/api/v1/ai/recognize',
      payload: { fileId: '00000000-0000-4000-8000-000000000000', hint: null },
    });
    expect(response.statusCode).toBe(503);
    expect(response.headers['content-type']).toContain('application/problem+json');
    const body = response.json() as Record<string, unknown>;
    expect(body).toMatchObject({
      code: 'AI_UNAVAILABLE',
      status: 503,
      detail: expect.stringContaining('未开启'),
      requestId: expect.any(String),
    });
    expect(body).not.toHaveProperty('mode');
    expect(body).not.toHaveProperty('fallback');
    expect(body).not.toHaveProperty('draft');
  });

  it('POST /ai/search → 503 AI_UNAVAILABLE Problem，不返回 keyword/empty 降级', async () => {
    const response = await context.app.inject({
      method: 'POST',
      url: '/api/v1/ai/search',
      payload: { q: '我的充电线放哪了', limit: 10 },
    });
    expect(response.statusCode).toBe(503);
    expect(response.headers['content-type']).toContain('application/problem+json');
    const body = response.json() as Record<string, unknown>;
    expect(body).toMatchObject({
      code: 'AI_UNAVAILABLE',
      status: 503,
      requestId: expect.any(String),
    });
    expect(body).not.toHaveProperty('results');
    expect(body).not.toHaveProperty('query');
  });

  it('POST /ai/model-suggestion → 503 AI_UNAVAILABLE Problem，不返回 200 空建议', async () => {
    const response = await context.app.inject({
      method: 'POST',
      url: '/api/v1/ai/model-suggestion',
      payload: { name: '煎炒锅', category: '厨房', tags: ['锅具'] },
    });
    expect(response.statusCode).toBe(503);
    expect(response.headers['content-type']).toContain('application/problem+json');
    const body = response.json() as Record<string, unknown>;
    expect(body).toMatchObject({
      code: 'AI_UNAVAILABLE',
      status: 503,
      detail: expect.stringContaining('未开启'),
      requestId: expect.any(String),
    });
    expect(body).not.toHaveProperty('suggestion');
    expect(body).not.toHaveProperty('reason');
  });

  it('GET /ai/usage → 200 配额快照（enabled=false，不调用 AI）', async () => {
    const response = await context.app.inject({ method: 'GET', url: '/api/v1/ai/usage' });
    expect(response.statusCode).toBe(200);
    const body = response.json() as {
      enabled: boolean;
      memberAvailable: boolean;
      byCapability: { capability: string; used: number; quota: number; remaining: number }[];
    };
    expect(body.enabled).toBe(false);
    expect(body.memberAvailable).toBe(false);
    expect(body.byCapability.length).toBeGreaterThanOrEqual(5);
    for (const row of body.byCapability) {
      expect(row.used).toBe(0);
      expect(row.remaining).toBe(row.quota);
    }
  });

  it('请求校验：缺少 q/limit 合法范围 → 422 VALIDATION_FAILED', async () => {
    const missing = await context.app.inject({ method: 'POST', url: '/api/v1/ai/search', payload: {} });
    expect(missing.statusCode).toBe(422);
    expect(missing.json()).toMatchObject({ code: 'VALIDATION_FAILED' });
    const tooMany = await context.app.inject({
      method: 'POST',
      url: '/api/v1/ai/search',
      payload: { q: 'x', limit: 999 },
    });
    expect(tooMany.statusCode).toBe(422);

    const missingName = await context.app.inject({
      method: 'POST',
      url: '/api/v1/ai/model-suggestion',
      payload: { tags: ['锅具'] },
    });
    expect(missingName.statusCode).toBe(422);
    const tooManyTags = await context.app.inject({
      method: 'POST',
      url: '/api/v1/ai/model-suggestion',
      payload: { name: '煎炒锅', tags: Array.from({ length: 21 }, () => '锅具') },
    });
    expect(tooManyTags.statusCode).toBe(422);
  });
});
