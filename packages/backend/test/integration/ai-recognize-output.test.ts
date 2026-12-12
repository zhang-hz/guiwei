/**
 * AI 识别输出预算与结构化契约集成测试（真实 PostgreSQL；假传输，无网络）。
 *
 * 覆盖 task-157 的修复点：
 * - 27KB 真实照片经「图片加载 → 视觉请求 → 录制响应」链路解析为 `RecognizedDraft`；
 * - 请求体预算 `max_tokens=4000`、`response_format=json_object`、`tools[0].function.name` 为 wire 合法名；
 * - `responseSchema` 使用共享 `RecognizedDraft` 的真实 JSON Schema（capturing Provider 断言）；
 * - `ai_usage` 记 `status=ok/provider/model/call_version/image_count=1/output_tokens<上限`；
 * - 预算截断、自由中文 JSON、Provider 失败三种情况返回 503 `AI_UNAVAILABLE`，计量与诊断正确且不泄漏正文。
 */
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';

import { createAiGatewayFromEnv, createSystemClock } from '@guiwei/harness';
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
  createHarnessAiProvider,
  type AiAvailability,
  type AiImageLoaderPort,
  type AiProviderPort,
  type AiProviderRequest,
  type AiProviderResult,
  type AiSearchPort,
} from '../../src/modules/ai/index';
import { recognizeResponseSchema } from '../../src/modules/ai/prompt';
import type { AppLogger } from '../../src/observability/logger';

/** 测试用 Provider 密钥（运行时拼接，仓库文本不出现可被扫描的字面量）。 */
const TEST_AI_KEY = ['sk', 'ai', 'recognize', 'test'].join('-');

/** 真实照片 fixture（512×512 JPEG，约 27KB，与生产实测上传体积同量级）。 */
const PHOTO_URL = new URL('../fixtures/ai/recognize-photo.jpg', import.meta.url);
const PHOTO_BASE64 = readFileSync(PHOTO_URL).toString('base64');

/** 录制响应样例（成功草稿；字段与 DeepSeek 200 响应一致）。 */
const RECORDED_RESPONSE: Readonly<Record<string, unknown>> = JSON.parse(
  readFileSync(new URL('../fixtures/ai/recognize-response.json', import.meta.url), 'utf8'),
) as Record<string, unknown>;

/** 假传输响应形状（与 Harness `HttpResponse` 一致）。 */
interface FakeTransportResponse {
  readonly status: number;
  readonly headers?: Readonly<Record<string, string>>;
  readonly body: string;
}

/** 假传输：记录请求体，返回固定响应。 */
type FakeTransport = (request: { readonly body: string }) => Promise<FakeTransportResponse>;

/** 识别 fixture 图片加载器（返回 27KB JPEG 的 data URL 而非占位串）。 */
const photoLoader: AiImageLoaderPort = {
  async load() {
    return { mediaType: 'image/jpeg', base64: PHOTO_BASE64 };
  },
};

/** 识别不需要检索端口；返回空结果满足端口契约。 */
const emptySearch: AiSearchPort = {
  async search() {
    return { results: [], suggestions: [] };
  },
};

/** 测试上下文。 */
interface Context {
  readonly pool: Pool;
  readonly uow: UnitOfWork;
  readonly family: FamilyFixture;
}

let context: Context;

/** 三层可用。 */
function available(): AiAvailability {
  return { deploymentEnabled: true, familyEnabled: true, memberAvailable: true };
}

/** 与生产装配一致的 Harness 网关（假传输，视觉模型 deepseek-flash）。 */
function createGateway(transport: FakeTransport) {
  const gateway = createAiGatewayFromEnv({
    env: {
      AI_ENABLED: '1',
      AI_PROVIDER_PRIMARY: 'deepseek',
      AI_BASE_URL: 'https://provider.test/v1',
      AI_PRIMARY_API_KEY: TEST_AI_KEY,
      AI_MODEL_CHAT: 'deepseek-chat',
      AI_MODEL_VISION: 'deepseek-flash',
    },
    primaryTransport: transport,
    clock: createSystemClock(),
    environment: 'test',
  });
  if (gateway === null) {
    throw new Error('测试网关装配失败：AI_ENABLED 应为开启状态');
  }
  return gateway;
}

/** 创建能力服务（识别用 fixture 图片加载器与空检索端口）。 */
function createService(overrides: { readonly provider: AiProviderPort; readonly logger?: AppLogger }): ReturnType<
  typeof createAiCapabilityService
> {
  return createAiCapabilityService({
    uow: context.uow,
    provider: overrides.provider,
    search: emptySearch,
    imageLoader: photoLoader,
    ...(overrides.logger === undefined ? {} : { logger: overrides.logger }),
  });
}

/** 成功响应（内容为录制样例的 message.content，用量 592/268）。 */
function recordedSuccessResponse(): FakeTransportResponse {
  return {
    status: 200,
    headers: { 'x-request-id': 'req-recognize-recorded' },
    body: JSON.stringify(RECORDED_RESPONSE),
  };
}

/** 构造 200 响应（任意 content/finish_reason/用量）。 */
function chatResponse(content: string, finishReason: string, completionTokens: number): FakeTransportResponse {
  return {
    status: 200,
    body: JSON.stringify({
      id: 'chatcmpl-test',
      model: 'deepseek-flash',
      choices: [{ index: 0, finish_reason: finishReason, message: { role: 'assistant', content } }],
      usage: { prompt_tokens: 592, completion_tokens: completionTokens },
    }),
  };
}

/** 记录式 Logger：只收集上下文，不写 stdout。 */
function createCapturingLogger(): {
  readonly logger: AppLogger;
  readonly records: { readonly context: Record<string, unknown>; readonly message: string }[];
} {
  const records: { context: Record<string, unknown>; message: string }[] = [];
  const noop = (): void => undefined;
  const logger: AppLogger = {
    fatal: noop,
    error: noop,
    info: noop,
    debug: noop,
    trace: noop,
    warn(context, message) {
      records.push({
        context: typeof context === 'string' ? { message: context } : context,
        message: message ?? '',
      });
    },
    child() {
      return logger;
    },
  };
  return { logger, records };
}

/** 读取最新一条 add_item 用量。 */
async function latestUsage(): Promise<Record<string, unknown>> {
  const result = await context.pool.query(
    `SELECT provider, model, call_version, status, input_tokens, output_tokens, image_count, latency_ms, cache_hit
       FROM ai_usage WHERE kind = 'add_item' ORDER BY created_at DESC LIMIT 1`,
  );
  return (result.rows[0] ?? {}) as Record<string, unknown>;
}

beforeAll(async () => {
  const connectionString = resolveTestDatabaseUrl();
  console.info(`[ai-recognize-output.test] 测试库目标 ${JSON.stringify(describeTestDatabaseTarget(connectionString))}`);
  const pool = createTestPool(connectionString);
  await resetPublicSchema(pool);
  await applyMigrations(pool, { embeddingEnabled: false });
  const family = await createFamilyFixture(pool);
  await pool.query("UPDATE families SET settings = '{\"ai\":{\"enabled\":true}}'::jsonb WHERE id = $1", [
    family.familyId,
  ]);
  await pool.query('UPDATE family_members SET ai_enabled = true WHERE id = $1', [family.memberId]);
  context = { pool, uow: createUnitOfWork({ pool }), family };
});

beforeEach(async () => {
  await context.pool.query('DELETE FROM ai_usage');
  await context.pool.query('DELETE FROM ai_cache');
  await context.pool.query('DELETE FROM ai_quotas');
});

afterAll(async () => {
  await closePool(context.pool);
});

describe('27KB 真实照片识别（真实网关 + 假传输）', () => {
  it('请求预算 4000/json_object/图片分片，录制响应解析为 RecognizedDraft，用量 image_count=1', async () => {
    const bodies: string[] = [];
    const transport: FakeTransport = async (request) => {
      bodies.push(request.body);
      return recordedSuccessResponse();
    };
    const response = await createService({ provider: createHarnessAiProvider(createGateway(transport)) }).recognize(
      context.family.scope,
      available(),
      { fileId: randomUUID(), hint: '手电筒' },
    );

    // fixture 与生产实测上传体积同量级（27KB），确保走真实 base64 传输而不是占位图。
    expect(Buffer.from(PHOTO_BASE64, 'base64').length).toBeGreaterThanOrEqual(25_000);
    expect(response.mode).toBe('draft');
    expect(response.usedAI).toBe(true);
    expect(response.draft).toMatchObject({
      name: '手电筒',
      category: '照明工具',
      color: '黑色',
      sizeCm: [3, 3, 20],
      confidence: 0.86,
      tags: ['照明', '应急', '户外'],
    });

    const body = JSON.parse(bodies[0] ?? '{}') as {
      max_tokens?: number;
      response_format?: unknown;
      tools?: { function?: { name?: string } }[];
      messages: { role: string; content: unknown }[];
    };
    // 推理模型：预算必须覆盖思维链 + 草稿 JSON（生产实测 800 被打满）。
    expect(body.max_tokens).toBe(4_000);
    expect(body.response_format).toEqual({ type: 'json_object' });
    // 工具名按 wire 规则规范化（DeepSeek 只接受 ^[a-zA-Z0-9_-]+$）。
    expect(body.tools?.[0]?.function?.name).toBe('web_search');
    const system = body.messages.find((message) => message.role === 'system')?.content;
    expect(typeof system).toBe('string');
    expect(String(system)).toContain('sizeCm');
    expect(String(system)).toContain('confidence');
    const userContent = body.messages.find((message) => message.role === 'user')?.content;
    expect(Array.isArray(userContent)).toBe(true);
    expect(userContent).toContainEqual({
      type: 'image_url',
      image_url: { url: `data:image/jpeg;base64,${PHOTO_BASE64}` },
    });

    const usage = await latestUsage();
    expect(usage).toMatchObject({
      provider: 'deepseek',
      model: 'deepseek-flash',
      status: 'ok',
      input_tokens: 592,
      output_tokens: 268,
      image_count: 1,
      cache_hit: false,
    });
    expect(usage['output_tokens']).toBeLessThan(4_000);
    expect(usage['latency_ms']).toBeGreaterThanOrEqual(0);
    expect(usage['call_version']).toBe(
      'cv1:deepseek/deepseek-flash#p=recognize.v2#s=schema.v2#g=m=4000,t=0.2',
    );
  });

  it('Provider 端口收到 RecognizedDraft 真实 schema、4000 预算与最新版本号；图片数缺失时按请求兜底', async () => {
    const requests: AiProviderRequest[] = [];
    const provider: AiProviderPort = {
      async complete(request): Promise<AiProviderResult> {
        requests.push(request);
        const content = String(
          (RECORDED_RESPONSE['choices'] as { message: { content: string } }[])[0]?.message.content ?? '',
        );
        return {
          ok: true,
          text: content,
          provider: 'deepseek',
          model: 'deepseek-flash',
          callVersion: 'cv1:deepseek/deepseek-flash#p=recognize.v2#s=schema.v2#g=m=4000,t=0.2',
          finishReason: 'stop',
          // 旧适配器/代理可能不回传图片数：服务端应按请求图片数兜底，不记 0。
          usage: { inputTokens: 592, outputTokens: 268, imageCount: 0 },
          costMicros: 0,
          latencyMs: 30,
          fallbackUsed: false,
        };
      },
    };
    const response = await createService({ provider }).recognize(context.family.scope, available(), {
      fileId: randomUUID(),
    });
    expect(response.mode).toBe('draft');

    const request = requests[0];
    expect(request).toBeDefined();
    expect(request?.responseSchema).toEqual(recognizeResponseSchema());
    expect(request?.responseSchema?.['required']).toEqual(expect.arrayContaining(['name', 'confidence']));
    expect(request?.generationParams).toEqual({ temperature: 0.2, maxOutputTokens: 4_000 });
    expect(request?.promptVersion).toBe('recognize.v2');
    expect(request?.outputSchemaVersion).toBe('schema.v2');
    const parts = request?.messages.find((message) => message.role === 'user')?.parts ?? [];
    expect(parts).toContainEqual({ type: 'image', mediaType: 'image/jpeg', base64: PHOTO_BASE64 });

    const usage = await latestUsage();
    expect(usage).toMatchObject({ status: 'ok', image_count: 1, output_tokens: 268 });
  });
});

describe('识别失败返回明确错误且计量/诊断正确', () => {
  it('预算截断（finish_reason=length）→ 503 AI_UNAVAILABLE，用量记 error/out=4000/image=1，诊断不泄漏正文', async () => {
    const { logger, records } = createCapturingLogger();
    const truncatedContent = '{"name":"手电';
    const transport: FakeTransport = async () => chatResponse(truncatedContent, 'length', 4_000);
    await expect(
      createService({
        provider: createHarnessAiProvider(createGateway(transport)),
        logger,
      }).recognize(context.family.scope, available(), { fileId: randomUUID() }),
    ).rejects.toMatchObject({ code: 'AI_UNAVAILABLE', statusCode: 503 });

    const usage = await latestUsage();
    expect(usage).toMatchObject({ status: 'error', output_tokens: 4_000, image_count: 1 });
    expect(usage['call_version']).toContain('#g=m=4000');
    expect(records).toHaveLength(1);
    expect(records[0]?.context).toMatchObject({
      capability: 'add_item',
      finishReason: 'length',
      outputTokens: 4_000,
      outputBudget: 4_000,
      textLength: truncatedContent.length,
      reason: 'json',
    });
    // 诊断只记录长度/字段路径，不得包含模型正文。
    expect(JSON.stringify(records)).not.toContain('手电');
    // 失败不写成功缓存。
    const cache = await context.pool.query('SELECT count(*)::int AS count FROM ai_cache');
    expect(cache.rows[0]?.count).toBe(0);
  });

  it('自由中文 JSON（生产实测形状）→ 503 AI_UNAVAILABLE，记录字段路径', async () => {
    const { logger, records } = createCapturingLogger();
    const transport: FakeTransport = async () =>
      chatResponse('{"主体内容":"手电筒","是否收纳物品":true,"置信度":0.8}', 'stop', 120);
    await expect(
      createService({
        provider: createHarnessAiProvider(createGateway(transport)),
        logger,
      }).recognize(context.family.scope, available(), { fileId: randomUUID() }),
    ).rejects.toMatchObject({ code: 'AI_UNAVAILABLE', detail: expect.stringContaining('结构契约') });

    const usage = await latestUsage();
    expect(usage).toMatchObject({ status: 'error', image_count: 1, output_tokens: 120 });
    expect(records[0]?.context).toMatchObject({ reason: 'schema', finishReason: 'stop' });
    expect(records[0]?.context['issuePaths']).toContain('confidence');
    expect(JSON.stringify(records)).not.toContain('手电筒');
  });

  it('Provider 拒绝 → 503 AI_UNAVAILABLE，用量仍记 provider/model/latency 与请求图片数', async () => {
    const transport: FakeTransport = async () => {
      await new Promise((resolve) => setTimeout(resolve, 8));
      return {
        status: 400,
        headers: { 'x-request-id': 'req-recognize-rejected' },
        body: JSON.stringify({ error: { code: 'invalid_request_error', message: 'bad request' } }),
      };
    };
    await expect(
      createService({ provider: createHarnessAiProvider(createGateway(transport)) }).recognize(
        context.family.scope,
        available(),
        { fileId: randomUUID() },
      ),
    ).rejects.toMatchObject({ code: 'AI_UNAVAILABLE', statusCode: 503 });

    const usage = await latestUsage();
    expect(usage).toMatchObject({ provider: 'deepseek', model: 'deepseek-flash', status: 'error', image_count: 1 });
    expect(usage['latency_ms']).toBeGreaterThan(0);
  });
});
