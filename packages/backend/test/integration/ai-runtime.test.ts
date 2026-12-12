/**
 * AI 运行时集成测试（真实 PostgreSQL；Mock Provider + 假检索，无网络）。
 *
 * 覆盖：三层可用性显式失败、成员未授予 403、识别成功/缓存命中/Provider 失败/非法输出的 Problem 错误、
 * 月度能力配额 429、找物解析+回答混合模式、用量记账与 `/ai/usage` 聚合准确性；AI 不写业务表
 * （只写 ai_usage/ai_quotas/ai_cache），失败不写成功缓存，自动 Provider 回退关闭。
 */
import { randomUUID } from 'node:crypto';

import { createAiGatewayFromEnv, createSystemClock } from '@guiwei/harness';
import type { SearchHit } from '@guiwei/shared';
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
import {
  createAiCapabilityService,
  createAiUsageService,
  createHarnessAiProvider,
  createMockAiProvider,
  fallbackKeywords,
  type AiAvailability,
  type AiImageLoaderPort,
  type AiProviderPort,
  type AiSearchPort,
} from '../../src/modules/ai/index';

/** 测试上下文。 */
interface AiTestContext {
  readonly pool: Pool;
  readonly uow: UnitOfWork;
  readonly family: FamilyFixture;
  close(): Promise<void>;
}

let context: AiTestContext;

/** 三层可用（可用性测试按需覆盖）。 */
function available(): AiAvailability {
  return { deploymentEnabled: true, familyEnabled: true, memberAvailable: true };
}

/** 假图片加载器（识别用；不读媒体文件）。 */
const imageLoader: AiImageLoaderPort = {
  async load() {
    return { mediaType: 'image/png', base64: 'aW1hZ2U=' };
  },
};

/** 假检索端口：一个命中 + 建议词。 */
function fakeSearch(): AiSearchPort {
  return {
    async search(input) {
      return {
        results: [
          {
            itemId: randomUUID(),
            name: '充电线',
            category: '数码',
            thumbUrl: null,
            status: 'stored',
            location: {
              roomId: null,
              roomName: '客厅',
              cabinetId: null,
              cabinetName: '电视柜',
              cellKey: null,
              containerId: null,
              pathText: '客厅 · 电视柜 · 第 2 层',
            },
            deepLink: '/items/found',
            score: 0.91,
            matchReason: 'name',
            matchedTerms: input.q.split(/\s+/u),
          },
        ],
        suggestions: fallbackKeywords(input.q),
      };
    },
  };
}

/**
 * 创建能力服务（默认 Mock Provider）。
 *
 * @remarks 默认装配与生产一致的端口（Mock Provider、假检索、假图片加载器）；用例按需覆盖单个端口。
 */
function createService(overrides: Parameters<typeof createAiCapabilityService>[0] extends infer O ? Partial<O> : never = {}) {
  return createAiCapabilityService({
    uow: context.uow,
    provider: createMockAiProvider(),
    search: fakeSearch(),
    imageLoader,
    ...overrides,
  });
}

/** 测试用 Provider 密钥（运行时拼接，仓库文本不出现可被扫描的字面量）。 */
const TEST_AI_KEY = ['sk', 'ai', 'integration', 'test'].join('-');
/** 回退 Provider 密钥（仅用于断言回退端点 0 请求）。 */
const TEST_AI_FALLBACK_KEY = ['sk', 'ai', 'integration', 'fallback'].join('-');

/** OpenAI 兼容 `function.name` 允许的字符集；DeepSeek 按此正则校验。 */
const WIRE_TOOL_NAME = /^[a-zA-Z0-9_-]+$/u;

/** 假传输响应形状（与 Harness `HttpResponse` 结构一致）。 */
interface FakeTransportResponse {
  readonly status: number;
  readonly headers?: Readonly<Record<string, string>>;
  readonly body: string;
}

/** 假传输：记录请求体并可模拟 DeepSeek 的 function.name 校验。 */
type FakeTransport = (request: { readonly body: string }) => Promise<FakeTransportResponse>;

/** 从请求体收集全部 function.name（工具声明 + assistant 历史 tool_calls）。 */
function collectWireNames(body: unknown): string[] {
  if (typeof body !== 'object' || body === null) {
    return [];
  }
  const record = body as {
    readonly tools?: readonly { readonly function?: { readonly name?: unknown } }[];
    readonly messages?: readonly { readonly tool_calls?: readonly { readonly function?: { readonly name?: unknown } }[] }[];
  };
  const names: string[] = [];
  for (const tool of record.tools ?? []) {
    const name = tool.function?.name;
    if (typeof name === 'string') {
      names.push(name);
    }
  }
  for (const message of record.messages ?? []) {
    for (const call of message.tool_calls ?? []) {
      const name = call.function?.name;
      if (typeof name === 'string') {
        names.push(name);
      }
    }
  }
  return names;
}

/**
 * 与生产装配一致的 Harness 网关（假传输，不访问网络；视觉模型为 deepseek-flash）。
 *
 * 同时登记一份回退 Provider 配置并传入 `disableFallback`，与 `createDefaultAiProvider` 的
 * 运行时装配保持一致：回退端点不得被调用。
 */
function createGateway(
  transport: FakeTransport,
  options: { readonly fallbackTransport?: FakeTransport; readonly disableFallback?: boolean } = {},
) {
  const gateway = createAiGatewayFromEnv({
    env: {
      AI_ENABLED: '1',
      AI_PROVIDER_PRIMARY: 'deepseek',
      AI_PROVIDER_FALLBACK: 'mimo',
      AI_BASE_URL: 'https://provider.test/v1',
      AI_FALLBACK_BASE_URL: 'https://fallback.test/v1',
      AI_PRIMARY_API_KEY: TEST_AI_KEY,
      AI_FALLBACK_API_KEY: TEST_AI_FALLBACK_KEY,
      AI_MODEL_CHAT: 'deepseek-chat',
      AI_MODEL_VISION: 'deepseek-flash',
    },
    primaryTransport: transport,
    ...(options.fallbackTransport === undefined ? {} : { fallbackTransport: options.fallbackTransport }),
    clock: createSystemClock(),
    environment: 'test',
    disableFallback: options.disableFallback ?? true,
  });
  if (gateway === null) {
    throw new Error('测试网关装配失败：AI_ENABLED 应为开启状态');
  }
  return gateway;
}

/** DeepSeek 风格 400 错误体（name 模式不匹配）。 */
function invalidToolNameResponse(): FakeTransportResponse {
  return {
    status: 400,
    headers: { 'x-request-id': 'req-invalid-tool-name' },
    body: JSON.stringify({
      error: {
        message: "Invalid 'tools[0].function.name': string does not match pattern '^[a-zA-Z0-9_-]+$'",
        type: 'invalid_request_error',
        code: 'invalid_request_error',
      },
    }),
  };
}

/** 识别能力成功响应（含合法 RecognizedDraft JSON 与用量）。 */
function recognizeSuccessResponse(): FakeTransportResponse {
  const draft = JSON.stringify({
    name: '测试收纳盒',
    category: '收纳',
    color: '米白',
    sizeCm: [30, 20, 15],
    specs: [{ label: '材质', value: 'PP' }],
    packaging: null,
    tags: ['收纳', '测试'],
    confidence: 0.91,
    modelSuggestion: null,
    locationSuggestion: null,
    warnings: [],
  });
  return {
    status: 200,
    headers: { 'x-request-id': 'req-recognize-ok' },
    body: JSON.stringify({
      id: 'chatcmpl-test',
      model: 'deepseek-flash',
      choices: [{ finish_reason: 'stop', message: { content: draft } }],
      usage: { prompt_tokens: 120, completion_tokens: 40 },
    }),
  };
}

beforeAll(async () => {
  const connectionString = resolveTestDatabaseUrl();
  console.info(`[ai-runtime.test] 测试库目标 ${JSON.stringify(describeTestDatabaseTarget(connectionString))}`);
  const pool = createTestPool(connectionString);
  await resetPublicSchema(pool);
  await applyMigrations(pool, { embeddingEnabled: false });
  const uow = createUnitOfWork({ pool });
  const family = await createFamilyFixture(pool);
  await pool.query("UPDATE families SET settings = '{\"ai\":{\"enabled\":true}}'::jsonb WHERE id = $1", [
    family.familyId,
  ]);
  await pool.query('UPDATE family_members SET ai_enabled = true WHERE id = $1', [family.memberId]);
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
  await context.pool.query('DELETE FROM ai_usage');
  await context.pool.query('DELETE FROM ai_cache');
  await context.pool.query('DELETE FROM ai_quotas');
});

afterAll(async () => {
  await context.close();
});

describe('可用性三层开关', () => {
  it('部署/家庭关闭 → 503 AI_UNAVAILABLE（不调用 Provider、不返回 200 降级）', async () => {
    const service = createService();
    for (const availability of [
      { ...available(), deploymentEnabled: false },
      { ...available(), familyEnabled: false },
    ]) {
      await expect(
        service.recognize(context.family.scope, availability, { fileId: randomUUID() }),
      ).rejects.toMatchObject({
        code: 'AI_UNAVAILABLE',
        statusCode: 503,
        detail: expect.stringContaining('未开启'),
      });
    }
    const usage = await context.pool.query('SELECT count(*)::int AS count FROM ai_usage');
    expect(usage.rows[0]?.count).toBe(0);
  });

  it('成员未授予 → 403 FORBIDDEN（家庭/部署开启）', async () => {
    const service = createService();
    await expect(
      service.recognize(context.family.scope, { ...available(), memberAvailable: false }, { fileId: randomUUID() }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN', statusCode: 403 });
    await expect(
      service.find(context.family.scope, { ...available(), memberAvailable: false }, { q: '充电线', limit: 10 }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
});

describe('拍照识别（add_item）', () => {
  it('成功识别 → 草稿、用量、配额各一次；二次请求命中缓存不再消耗额度', async () => {
    const service = createService();
    const fileId = randomUUID();
    const first = await service.recognize(context.family.scope, available(), { fileId, hint: '收纳盒' });
    expect(first.mode).toBe('draft');
    expect(first.usedAI).toBe(true);
    expect(first.draft).toMatchObject({ name: '测试收纳盒', confidence: 0.92 });

    const usage = await context.pool.query(
      "SELECT kind, status, input_tokens, output_tokens, image_count, cache_hit FROM ai_usage ORDER BY created_at",
    );
    expect(usage.rows).toHaveLength(1);
    expect(usage.rows[0]).toMatchObject({
      kind: 'add_item',
      status: 'ok',
      input_tokens: 20,
      output_tokens: 15,
      image_count: 1,
      cache_hit: false,
    });
    const quota = await context.pool.query(
      "SELECT used, limit_value FROM ai_quotas WHERE family_id = $1 AND kind = 'add_item'",
      [context.family.familyId],
    );
    expect(quota.rows[0]).toMatchObject({ used: 1, limit_value: 300 });

    const second = await service.recognize(context.family.scope, available(), { fileId, hint: '收纳盒' });
    expect(second.draft).toEqual(first.draft);
    const rows = await context.pool.query(
      'SELECT provider, model, call_version, cache_hit, image_count FROM ai_usage ORDER BY created_at',
    );
    expect(rows.rows).toHaveLength(2);
    expect(rows.rows[1]).toMatchObject({
      provider: 'mock',
      model: 'mock-model',
      cache_hit: true,
      image_count: 0,
    });
    expect(rows.rows[1]?.call_version).toContain('cv1:mock/mock-model');
    // 缓存命中保留原始 Provider 归因但成本为 0，且不再消耗能力额度。
    const cachedCost = await context.pool.query(
      'SELECT estimated_cost_micros FROM ai_usage ORDER BY created_at DESC LIMIT 1',
    );
    expect(cachedCost.rows[0]?.estimated_cost_micros).toBe(0);
    const quotaAfter = await context.pool.query(
      "SELECT used FROM ai_quotas WHERE family_id = $1 AND kind = 'add_item'",
      [context.family.familyId],
    );
    expect(quotaAfter.rows[0]?.used).toBe(1);
  });

  it('Provider 故障 / 输出非法 → 503 AI_UNAVAILABLE，用量记 error，失败不写成功缓存', async () => {
    for (const provider of [
      createMockAiProvider({ failWith: 'provider_error' }),
      createMockAiProvider({ invalidOutput: true }),
    ]) {
      const service = createService({ provider });
      await expect(
        service.recognize(context.family.scope, available(), { fileId: randomUUID() }),
      ).rejects.toMatchObject({ code: 'AI_UNAVAILABLE', statusCode: 503 });
    }
    const usage = await context.pool.query('SELECT status FROM ai_usage ORDER BY created_at');
    expect(usage.rows.map((row) => row.status)).toEqual(['error', 'error']);
    const cache = await context.pool.query('SELECT count(*)::int AS count FROM ai_cache');
    expect(cache.rows[0]?.count).toBe(0);
  });

  it('Provider 限流 → 429 RATE_LIMITED（带 retryAfter），不返回 200 降级', async () => {
    const service = createService({ provider: createMockAiProvider({ failWith: 'rate_limited' }) });
    await expect(
      service.recognize(context.family.scope, available(), { fileId: randomUUID() }),
    ).rejects.toMatchObject({
      code: 'RATE_LIMITED',
      statusCode: 429,
      extension: { retryAfter: expect.any(Number) },
    });
    const usage = await context.pool.query('SELECT status FROM ai_usage');
    expect(usage.rows[0]?.status).toBe('rate_limited');
  });

  it('照片不存在/不可读 → 404 NOT_FOUND，不调用 Provider、不写用量', async () => {
    const service = createService({
      imageLoader: {
        async load() {
          return null;
        },
      },
    });
    await expect(
      service.recognize(context.family.scope, available(), { fileId: randomUUID() }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND', statusCode: 404 });
    const usage = await context.pool.query('SELECT count(*)::int AS count FROM ai_usage');
    expect(usage.rows[0]?.count).toBe(0);
  });

  it('月度配额耗尽 → 429 QUOTA_EXCEEDED（带稳定错误码）', async () => {
    await context.pool.query(
      "INSERT INTO ai_quotas (family_id, period, kind, used, limit_value) VALUES ($1, to_char(now(), 'YYYY-MM'), 'add_item', 1, 1)",
      [context.family.familyId],
    );
    const service = createService();
    await expect(
      service.recognize(context.family.scope, available(), { fileId: randomUUID() }),
    ).rejects.toMatchObject({ code: 'QUOTA_EXCEEDED', statusCode: 429 });
  });
});

describe('Provider 400 归因与 wire 工具名（真实网关 + 假传输）', () => {
  it('含点工具在真实网关链路发送合法 function.name，识别成功并记实际 Provider/模型', async () => {
    const bodies: unknown[] = [];
    const transport: FakeTransport = async (request) => {
      const body: unknown = JSON.parse(request.body);
      bodies.push(body);
      // 与 DeepSeek 一致：任何含点/非法字符的 function.name 直接 400。
      if (collectWireNames(body).some((name) => !WIRE_TOOL_NAME.test(name))) {
        return invalidToolNameResponse();
      }
      return recognizeSuccessResponse();
    };
    const provider = createHarnessAiProvider(createGateway(transport));
    const response = await createService({ provider }).recognize(context.family.scope, available(), {
      fileId: randomUUID(),
      hint: '收纳盒',
    });
    expect(response.mode).toBe('draft');
    expect(response.usedAI).toBe(true);

    // 请求体里 tools[0].function.name 必须是 wire 合法名；公开契约仍是 web.search（见 harness 单测）。
    expect(bodies).toHaveLength(1);
    const toolNames = collectWireNames(bodies[0]);
    expect(toolNames).toEqual(['web_search']);
    for (const name of toolNames) {
      expect(name).toMatch(WIRE_TOOL_NAME);
    }

    const usage = await context.pool.query(
      'SELECT provider, model, status, latency_ms FROM ai_usage ORDER BY created_at',
    );
    expect(usage.rows).toHaveLength(1);
    expect(usage.rows[0]).toMatchObject({ provider: 'deepseek', model: 'deepseek-flash', status: 'ok' });
  });

  it('Provider 400 → 503 AI_UNAVAILABLE，ai_usage 记实际 provider/model/latency/callVersion（非 unknown/0）', async () => {
    const bodies: unknown[] = [];
    const transport: FakeTransport = async (request) => {
      const body: unknown = JSON.parse(request.body);
      bodies.push(body);
      // 无条件返回 400：模拟修复前上游对含点工具名的拒绝，验证失败路径同样能归因到真实 Provider。
      await new Promise((resolve) => setTimeout(resolve, 25));
      return invalidToolNameResponse();
    };
    const provider = createHarnessAiProvider(createGateway(transport));
    await expect(
      createService({ provider }).recognize(context.family.scope, available(), {
        fileId: randomUUID(),
      }),
    ).rejects.toMatchObject({ code: 'AI_UNAVAILABLE', statusCode: 503 });

    // 即使失败，请求仍先经过 wire 规范化（未来上游不再因名称拒绝时无需改调用方）。
    for (const name of collectWireNames(bodies[0])) {
      expect(name).toMatch(WIRE_TOOL_NAME);
    }

    const usage = await context.pool.query(
      'SELECT provider, model, call_version, latency_ms, status FROM ai_usage ORDER BY created_at',
    );
    expect(usage.rows).toHaveLength(1);
    expect(usage.rows[0]).toMatchObject({ provider: 'deepseek', model: 'deepseek-flash', status: 'error' });
    expect(usage.rows[0]?.latency_ms).toBeGreaterThan(0);
    expect(usage.rows[0]?.call_version).toContain('cv1:deepseek/deepseek-flash');
  });

  it('运行时 AI 禁用自动 Provider 回退：主 Provider 失败时不请求回退端点', async () => {
    const fallbackBodies: unknown[] = [];
    const fallbackTransport: FakeTransport = async (request) => {
      fallbackBodies.push(JSON.parse(request.body));
      return recognizeSuccessResponse();
    };
    const primaryTransport: FakeTransport = async () => invalidToolNameResponse();
    const gateway = createGateway(primaryTransport, { fallbackTransport, disableFallback: true });
    const provider = createHarnessAiProvider(gateway);
    await expect(
      createService({ provider }).recognize(context.family.scope, available(), { fileId: randomUUID() }),
    ).rejects.toMatchObject({ code: 'AI_UNAVAILABLE' });
    expect(fallbackBodies).toHaveLength(0);
  });
});

/** 可编排的文本 Provider：按能力返回固定 JSON/文本，并记录调用次数。 */
function scriptedProvider(scripts: {
  readonly parse: string;
  readonly answer: string;
  readonly onParse?: () => void;
}): AiProviderPort {
  return {
    async complete(request) {
      if (request.capability === 'find.parse') {
        scripts.onParse?.();
        return {
          ok: true,
          text: scripts.parse,
          provider: 'deepseek',
          model: 'deepseek-chat',
          callVersion: 'cv1:deepseek/deepseek-chat#p=find-parse.v1#s=schema.v1',
          usage: { inputTokens: 40, outputTokens: 20, imageCount: 0 },
          costMicros: 0,
          latencyMs: 12,
          fallbackUsed: false,
        };
      }
      return {
        ok: true,
        text: scripts.answer,
        provider: 'deepseek',
        model: 'deepseek-chat',
        callVersion: 'cv1:deepseek/deepseek-chat#p=find-answer.v1#s=schema.v1',
        usage: { inputTokens: 30, outputTokens: 15, imageCount: 0 },
        costMicros: 0,
        latencyMs: 10,
        fallbackUsed: false,
      };
    },
  };
}

/** 单条命中（组合词检索为空时逐个关键词回退使用）。 */
function searchHit(itemName: string): SearchHit {
  return {
    itemId: randomUUID(),
    name: itemName,
    category: '照明',
    thumbUrl: null,
    status: 'stored',
    location: {
      roomId: null,
      roomName: '储物间',
      cabinetId: null,
      cabinetName: '杂物柜',
      cellKey: null,
      containerId: null,
      pathText: '储物间 · 杂物柜 · 第 2 层',
    },
    deepLink: '/items/found',
    score: 0.9,
    matchReason: 'name',
    matchedTerms: [itemName],
  };
}

describe('找物（find.parse / find.answer）', () => {
  it('AI 关闭 → 503 AI_UNAVAILABLE（不返回关键词/空结果降级，不调用检索与 Provider）', async () => {
    const service = createService();
    await expect(
      service.find(context.family.scope, { ...available(), familyEnabled: false }, { q: '充电线 在哪', limit: 10 }),
    ).rejects.toMatchObject({ code: 'AI_UNAVAILABLE', statusCode: 503 });
    const usage = await context.pool.query('SELECT count(*)::int AS count FROM ai_usage');
    expect(usage.rows[0]?.count).toBe(0);
  });

  it('Provider 解析失败 → 503 AI_UNAVAILABLE，用量记 error 且不写解析缓存', async () => {
    const service = createService({ provider: createMockAiProvider({ failWith: 'provider_error' }) });
    await expect(
      service.find(context.family.scope, available(), { q: '我的充电线放哪了', limit: 10 }),
    ).rejects.toMatchObject({ code: 'AI_UNAVAILABLE' });
    const usage = await context.pool.query("SELECT kind, status FROM ai_usage WHERE kind = 'find.parse'");
    expect(usage.rows).toHaveLength(1);
    expect(usage.rows[0]?.status).toBe('error');
    const cache = await context.pool.query('SELECT count(*)::int AS count FROM ai_cache');
    expect(cache.rows[0]?.count).toBe(0);
  });

  it('解析输出非法 → 503 AI_UNAVAILABLE（不降级关键词）', async () => {
    const service = createService({
      provider: scriptedProvider({ parse: '这不是 JSON', answer: '不应生成答案' }),
    });
    await expect(
      service.find(context.family.scope, available(), { q: '充电线在哪里', limit: 10 }),
    ).rejects.toMatchObject({ code: 'AI_UNAVAILABLE', detail: expect.stringContaining('JSON') });
    const usage = await context.pool.query("SELECT status FROM ai_usage WHERE kind = 'find.parse'");
    expect(usage.rows[0]?.status).toBe('error');
  });

  it('回答阶段失败 → 503 AI_UNAVAILABLE（不返回无答案的部分成功）', async () => {
    const failingAnswer: AiProviderPort = {
      async complete(request) {
        if (request.capability === 'find.parse') {
          return {
            ok: true,
            text: JSON.stringify({ intent: '找充电线', keywords: ['充电线'], filters: {}, confidence: 0.9 }),
            provider: 'deepseek',
            model: 'deepseek-chat',
            callVersion: 'cv1:deepseek/deepseek-chat#p=find-parse.v1#s=schema.v2',
            usage: { inputTokens: 40, outputTokens: 20, imageCount: 0 },
            costMicros: 0,
            latencyMs: 12,
            fallbackUsed: false,
          };
        }
        return {
          ok: false,
          kind: 'provider_error',
          message: 'answer failed',
          latencyMs: 9,
          provider: 'deepseek',
          model: 'deepseek-chat',
          callVersion: 'cv1:deepseek/deepseek-chat#p=find-answer.v1#s=schema.v2',
        };
      },
    };
    const service = createService({ provider: failingAnswer });
    await expect(
      service.find(context.family.scope, available(), { q: '我的充电线放哪了', limit: 10 }),
    ).rejects.toMatchObject({ code: 'AI_UNAVAILABLE' });
    const usage = await context.pool.query('SELECT kind, status FROM ai_usage ORDER BY created_at');
    expect(usage.rows.map((row) => [row.kind, row.status])).toEqual([
      ['find.parse', 'ok'],
      ['find.answer', 'error'],
    ]);
  });

  it('正常 → hybrid：解析 + 检索 + 一句话答案；解析/回答各记用量与配额', async () => {
    const service = createService();
    const response = await service.find(context.family.scope, available(), { q: '我的充电线放哪了', limit: 10 });
    expect(response.mode).toBe('hybrid');
    expect(response.fallback).toBeNull();
    expect(response.query.usedAI).toBe(true);
    expect(response.answer).toContain('电视柜');
    expect(response.results).toHaveLength(1);
    const usage = await context.pool.query('SELECT kind, status FROM ai_usage ORDER BY created_at');
    expect(usage.rows.map((row) => row.kind).sort()).toEqual(['find.answer', 'find.parse']);
    const quotas = await context.pool.query("SELECT kind, used FROM ai_quotas WHERE family_id = $1", [
      context.family.familyId,
    ]);
    expect(quotas.rows.map((row) => [row.kind, row.used]).sort()).toEqual([
      ['find.answer', 1],
      ['find.parse', 1],
    ]);
  });

  it('多候选关键词组合检索为空时逐个回退，AI 解析结果能召回并生成答案', async () => {
    const seen: string[] = [];
    const hit = searchHit('露营手电筒');
    const search: AiSearchPort = {
      async search(input) {
        seen.push(input.q);
        return {
          results: input.q === '手电筒' ? [hit] : [],
          suggestions: [],
        };
      },
    };
    const service = createService({
      provider: scriptedProvider({
        parse: JSON.stringify({
          intent: '找停电时照亮用的物品',
          keywords: ['手电筒', '应急灯', '照明'],
          filters: {},
          confidence: 0.9,
        }),
        answer: '露营手电筒在储物间 · 杂物柜 · 第 2 层。',
      }),
      search,
    });
    const response = await service.find(context.family.scope, available(), {
      q: '晚上停电时用来照亮的东西',
      limit: 10,
    });
    expect(response.mode).toBe('hybrid');
    expect(response.results).toHaveLength(1);
    expect(response.results[0]?.name).toBe('露营手电筒');
    expect(response.answer).toContain('手电筒');
    // 原始查询 → 组合关键词 → 单关键词回退；证明 AI 关键词确实用于召回而非只写进响应。
    expect(seen).toEqual(['晚上停电时用来照亮的东西', '手电筒 应急灯 照明', '手电筒']);
  });

  it('同一查询第二次解析命中缓存：写 cache_hit 用量但不重复扣解析额度', async () => {
    let parseCalls = 0;
    const service = createService({
      provider: scriptedProvider({
        parse: JSON.stringify({ intent: '找充电线', keywords: ['充电线'], filters: {}, confidence: 0.9 }),
        answer: '充电线在客厅 · 电视柜 · 第 2 层。',
        onParse: () => {
          parseCalls += 1;
        },
      }),
    });
    const input = { q: '我的充电线放哪了', limit: 10 };
    await service.find(context.family.scope, available(), input);
    await service.find(context.family.scope, available(), input);
    expect(parseCalls).toBe(1);
    const usage = await context.pool.query(
      "SELECT kind, cache_hit FROM ai_usage WHERE kind = 'find.parse' ORDER BY created_at",
    );
    expect(usage.rows).toHaveLength(2);
    expect(usage.rows.map((row) => row.cache_hit)).toEqual([false, true]);
    const quota = await context.pool.query(
      "SELECT used FROM ai_quotas WHERE family_id = $1 AND kind = 'find.parse'",
      [context.family.familyId],
    );
    expect(quota.rows[0]?.used).toBe(1);
  });
});

describe('用量与配额查询', () => {
  it('/ai/usage 聚合本周期已用次数与额度', async () => {
    await createService().recognize(context.family.scope, available(), { fileId: randomUUID() });
    const usageService = createAiUsageService({ uow: context.uow });
    const snapshot = await usageService.snapshot(context.family.scope, available());
    expect(snapshot.enabled).toBe(true);
    expect(snapshot.memberAvailable).toBe(true);
    const addItem = snapshot.byCapability.find((row) => row.capability === 'add_item');
    expect(addItem).toMatchObject({ used: 1, quota: 300 });
    expect(addItem?.remaining).toBe(299);
    expect(new Date(snapshot.resetAt).getTime()).toBeGreaterThan(Date.now());
  });
});
