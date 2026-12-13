/**
 * 检索端点契约测试（Fastify inject）：`GET /search`、`GET /search/suggest` 的权限/校验/空态。
 *
 * 说明：路由经真实 items 投影补水；该夹具未 seed 物品，因此断言契约与空态（mode=empty），
 * 命中语义由 `packages/backend/test/integration/search.test.ts` 覆盖。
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

describe('检索端点', () => {
  it('GET /search 无命中 → 200 mode=empty，不伪造结果', async () => {
    const response = await context.app.inject({ method: 'GET', url: '/api/v1/search?q=' + encodeURIComponent('充电线') });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ items: [], mode: 'empty', usedAI: false, hasMore: false });
  });

  it('GET /search/suggest → 200 建议对象数组（SuggestResponse 形状）', async () => {
    const response = await context.app.inject({ method: 'GET', url: '/api/v1/search/suggest?q=' + encodeURIComponent('充电') });
    expect(response.statusCode).toBe(200);
    const body = response.json() as { suggestions?: Array<{ text?: unknown; type?: unknown }> };
    expect(Array.isArray(body.suggestions)).toBe(true);
    for (const suggestion of body.suggestions ?? []) {
      expect(typeof suggestion.text).toBe('string');
      expect(['history', 'alias', 'item', 'category']).toContain(suggestion.type);
    }
    // q 可选（空 → 最近搜索未实现时返回空数组）。
    const empty = await context.app.inject({ method: 'GET', url: '/api/v1/search/suggest' });
    expect(empty.statusCode).toBe(200);
    expect(empty.json()).toEqual({ suggestions: [] });
  });

  it('请求校验：缺少 q / limit 越界 → 422', async () => {
    const missing = await context.app.inject({ method: 'GET', url: '/api/v1/search' });
    expect(missing.statusCode).toBe(422);
    const tooMany = await context.app.inject({
      method: 'GET',
      url: '/api/v1/search?q=' + encodeURIComponent('充电线') + '&limit=999',
    });
    expect(tooMany.statusCode).toBe(422);
  });
});
