/**
 * AI 端点成功路径契约测试（Fastify inject；AI 开启 + 假 Provider 传输，无网络）。
 *
 * 覆盖：`POST /ai/search` 返回真实 AI 解析结果（`query.usedAI=true`、`fallback=null`）且
 * `ai_usage.find.parse` 记 `status=ok`；失败路径见 `ai-routes.test.ts`。
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { createApiTestContext, createTestConfig, type ApiTestContext } from '../support/api-test-fixture.js';

let context: ApiTestContext;

/** 假 OpenAI 兼容响应：find.parse 输出合法 JSON。 */
const PARSE_CONTENT = JSON.stringify({
  intent: '找充电线',
  keywords: ['充电线'],
  filters: {},
  confidence: 0.9,
});

/** 假 Provider 传输：记录请求并返回 200 结构化输出。 */
const fetchMock = vi.fn(async () => ({
  status: 200,
  headers: { forEach: () => undefined },
  text: async () =>
    JSON.stringify({
      id: 'chatcmpl-ai-routes',
      model: 'deepseek-chat',
      choices: [{ finish_reason: 'stop', message: { content: PARSE_CONTENT } }],
      usage: { prompt_tokens: 30, completion_tokens: 12 },
    }),
}));

beforeAll(async () => {
  vi.stubGlobal('fetch', fetchMock);
  context = await createApiTestContext({
    config: createTestConfig({
      AI_ENABLED: 'true',
      AI_BASE_URL: 'https://provider.test/v1',
      AI_PRIMARY_API_KEY: 'ai-routes-success-test-key',
      AI_MODEL_CHAT: 'deepseek-chat',
      AI_MODEL_VISION: 'deepseek-flash',
    }),
  });
  await context.pool.query("UPDATE families SET settings = '{\"ai\":{\"enabled\":true}}'::jsonb WHERE id = $1", [
    context.family.familyId,
  ]);
  await context.pool.query('UPDATE family_members SET ai_enabled = true WHERE id = $1', [context.family.memberId]);
});

afterAll(async () => {
  await context.close();
  vi.unstubAllGlobals();
});

describe('AI 端点成功路径（真实 Provider 调用 + 用量）', () => {
  it('POST /ai/search → 200 真实 AI 解析结果、usedAI=true、fallback=null、usage ok', async () => {
    const response = await context.app.inject({
      method: 'POST',
      url: '/api/v1/ai/search',
      payload: { q: '我的充电线放哪了', limit: 10 },
    });
    expect(response.statusCode).toBe(200);
    const body = response.json() as {
      query: { intent: string; keywords: string[]; usedAI: boolean };
      results: unknown[];
      answer: string | null;
      mode: string;
      fallback: string | null;
    };
    expect(body.query).toMatchObject({ intent: '找充电线', usedAI: true });
    expect(body.query.keywords).toEqual(['充电线']);
    expect(body.fallback).toBeNull();
    expect(body.results).toEqual([]);
    expect(body.mode).toBe('empty');
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const usage = await context.pool.query(
      "SELECT kind, provider, model, status, input_tokens, output_tokens FROM ai_usage WHERE kind = 'find.parse'",
    );
    expect(usage.rows).toHaveLength(1);
    expect(usage.rows[0]).toMatchObject({
      kind: 'find.parse',
      provider: 'deepseek',
      model: 'deepseek-chat',
      status: 'ok',
      input_tokens: 30,
      output_tokens: 12,
    });
  });
});
