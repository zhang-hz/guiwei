/**
 * 环境变量组装默认网关测试。
 *
 * 覆盖：AI 开关、必需键缺失的键名报告、DeepSeek 主/MiMo 回退路由、视觉/文本模型选择、
 * 密钥不进 JSON 序列化，以及主失败后回退的真实请求头。
 */
import { describe, expect, it } from 'vitest';

import type { LlmMessage } from '../contracts/call.js';
import type { LlmCallRequest } from './contracts.js';
import { createAiGatewayFromEnv, readAiGatewayEnv } from './env.js';
import type { HttpResponse } from './openai-compatible.js';
import { FixedClock } from '../store/memory.js';
import { createRecordingTransport } from '../testing/__fixtures__/harness-fixtures.js';

/**
 * 构造假密钥字符串。
 *
 * @remarks 运行时以拼接方式生成 `sk-` 前缀，避免仓库文本出现可被密钥扫描命中的字面量；
 * 测试仍覆盖真实密钥解析与脱敏路径。
 */
function fakeKey(suffix: string): string {
  return ['sk', suffix].join('-');
}

/** 主 Provider 测试密钥（运行时拼接生成）。 */
const PRIMARY_KEY = fakeKey('primary-secret-value');
/** 回退 Provider 测试密钥（运行时拼接生成）。 */
const FALLBACK_KEY = fakeKey('fallback-secret-value');
/** 兼容别名 AI_API_KEY 的测试密钥（运行时拼接生成）。 */
const COMPAT_KEY = fakeKey('compat-secret');
/** 未配置回退时不应被读取的密钥占位（运行时拼接生成）。 */
const UNREAD_KEY = fakeKey('should-not-read');
/** 缺失配置错误信息中不应回显的密钥占位（运行时拼接生成）。 */
const HIDDEN_KEY = fakeKey('hidden-value');

/** 完整环境变量。 */
const FULL_ENV = {
  AI_ENABLED: 'true',
  AI_PROVIDER_PRIMARY: 'deepseek',
  AI_PROVIDER_FALLBACK: 'mimo',
  AI_BASE_URL: 'https://primary.test/v1',
  AI_FALLBACK_BASE_URL: 'https://fallback.test/v1',
  AI_PRIMARY_API_KEY: PRIMARY_KEY,
  AI_FALLBACK_API_KEY: FALLBACK_KEY,
  AI_MODEL_CHAT: 'chat-model',
  AI_MODEL_VISION: 'vision-model',
} as const;

/** 构造成功响应。 */
function okBody(content: string): HttpResponse {
  return {
    status: 200,
    body: JSON.stringify({
      choices: [{ finish_reason: 'stop', message: { content } }],
      usage: { prompt_tokens: 5, completion_tokens: 3 },
    }),
  };
}

/** 构造调用请求。 */
function createCallRequest(overrides: Partial<LlmCallRequest> = {}): LlmCallRequest {
  return {
    capability: 'complete_item',
    messages: [{ role: 'user', content: '补全物品信息' }],
    tools: [],
    responseSchema: null,
    promptVersion: 'prompt-v1',
    outputSchemaVersion: 'schema-v1',
    generationParams: { temperature: 0.1 },
    runId: 'run_0001',
    familyId: 'fam-1',
    requireNativeToolUpdate: false,
    ...overrides,
  };
}

describe('readAiGatewayEnv', () => {
  it('解析全部 AI_* 键并保留密钥包装', () => {
    const config = readAiGatewayEnv(FULL_ENV);
    expect(config).toMatchObject({
      enabled: true,
      primaryProviderId: 'deepseek',
      fallbackProviderId: 'mimo',
      primaryBaseUrl: 'https://primary.test/v1',
      fallbackBaseUrl: 'https://fallback.test/v1',
      chatModel: 'chat-model',
      authorModel: null,
      visionModel: 'vision-model',
    });
    expect(readAiGatewayEnv({ ...FULL_ENV, AI_MODEL_AUTHOR: 'author-model' }).authorModel).toBe(
      'author-model',
    );
    expect(config.primaryApiKey?.reveal()).toBe(PRIMARY_KEY);
    expect(config.fallbackApiKey?.reveal()).toBe(FALLBACK_KEY);
    expect(JSON.stringify(config)).not.toContain(PRIMARY_KEY);
    expect(JSON.stringify(config)).not.toContain(FALLBACK_KEY);
  });

  it('AI_API_KEY 作为主密钥兼容别名；未配置回退时不读取回退密钥', () => {
    const config = readAiGatewayEnv({
      AI_API_KEY: COMPAT_KEY,
      AI_FALLBACK_API_KEY: UNREAD_KEY,
    });
    expect(config.primaryApiKey?.reveal()).toBe(COMPAT_KEY);
    expect(config.fallbackApiKey).toBeNull();
    expect(config.enabled).toBe(true);
    expect(config.primaryProviderId).toBe('deepseek');
  });

  it('非法布尔值快速失败，错误只报告键名', () => {
    expect(() => readAiGatewayEnv({ AI_ENABLED: 'maybe' })).toThrow(/AI_ENABLED/);
  });
});

describe('createAiGatewayFromEnv', () => {
  it('AI_ENABLED=false 时返回 null（调用方显式返回 AI_UNAVAILABLE，不伪造可用）', () => {
    const { transport } = createRecordingTransport(() => okBody('不应调用'));
    expect(
      createAiGatewayFromEnv({
        env: { AI_ENABLED: 'false', AI_BASE_URL: 'https://x.test', AI_PRIMARY_API_KEY: fakeKey('x'), AI_MODEL_CHAT: 'm' },
        primaryTransport: transport,
        clock: new FixedClock(),
        environment: 'test',
      }),
    ).toBeNull();
  });

  it('缺少必需配置时错误只列键名，不回显值', () => {
    const { transport } = createRecordingTransport(() => okBody('ok'));
    try {
      createAiGatewayFromEnv({
        env: { AI_ENABLED: 'true', AI_PRIMARY_API_KEY: HIDDEN_KEY },
        primaryTransport: transport,
        clock: new FixedClock(),
        environment: 'test',
      });
      throw new Error('应当抛出配置错误');
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      expect(message).toContain('AI_BASE_URL');
      expect(message).toContain('AI_MODEL_CHAT');
      expect(message).not.toContain(HIDDEN_KEY);
    }
  });

  it('按能力选择视觉/文本模型并携带密钥请求头', async () => {
    const primary = createRecordingTransport(() => okBody('主结果'));
    const gateway = createAiGatewayFromEnv({
      env: FULL_ENV,
      primaryTransport: primary.transport,
      clock: new FixedClock(),
      environment: 'test',
    });
    expect(gateway).not.toBeNull();
    const visionMessages: LlmMessage[] = [
      { role: 'user', content: '看图', parts: [{ type: 'image', mediaType: 'image/jpeg', base64: 'AA' }] },
    ];
    const visionResult = await gateway?.call(createCallRequest({ capability: 'add_item', messages: visionMessages }));
    expect(visionResult?.ok).toBe(true);
    const visionRequest = primary.requests[0];
    expect(visionRequest?.url).toBe('https://primary.test/v1/chat/completions');
    expect(visionRequest?.headers.authorization).toBe(`Bearer ${PRIMARY_KEY}`);
    expect(JSON.parse(visionRequest?.body ?? '{}')).toMatchObject({ model: 'vision-model' });
    const textResult = await gateway?.call(createCallRequest());
    expect(textResult?.ok).toBe(true);
    expect(JSON.parse(primary.requests[1]?.body ?? '{}')).toMatchObject({ model: 'chat-model' });
  });

  it('DeepSeek 主端点发送思考参数并回传 reasoning_content；无思考能力的回退端点不发送', async () => {
    const thinkingMessages: LlmMessage[] = [
      { role: 'user', content: '创作抽纸盒' },
      {
        role: 'assistant',
        content: '',
        reasoningContent: '先读文档。',
        toolCalls: [{ id: 'call-docs', name: 'clay.docs.read', argumentsJson: '{}' }],
      },
      { role: 'tool', toolCallId: 'call-docs', content: '{"sections":[]}' },
    ];
    const generationParams = {
      temperature: 0.2,
      maxOutputTokens: 8_192,
      topP: 0.95,
      reasoningEffort: 'max' as const,
      thinkingEnabled: true,
    };
    const primary = createRecordingTransport(() => okBody('主结果'));
    const primaryGateway = createAiGatewayFromEnv({
      env: FULL_ENV,
      primaryTransport: primary.transport,
      clock: new FixedClock(),
      environment: 'test',
    });
    const primaryResult = await primaryGateway?.call(
      createCallRequest({
        capability: 'model.author',
        messages: thinkingMessages,
        generationParams,
        tools: [{ name: 'clay.docs.read', description: '读取文档', inputSchema: { type: 'object' } }],
      }),
    );
    expect(primaryResult?.ok).toBe(true);
    const primaryBody = JSON.parse(primary.requests[0]?.body ?? '{}') as {
      reasoning_effort?: string;
      thinking?: unknown;
      temperature?: number;
      messages: { reasoning_content?: string }[];
    };
    expect(primaryBody.reasoning_effort).toBe('max');
    expect(primaryBody.thinking).toEqual({ type: 'enabled' });
    expect(primaryBody.temperature).toBeUndefined();
    expect(primaryBody.messages[1]?.reasoning_content).toBe('先读文档。');

    const failingPrimary = createRecordingTransport(
      (): HttpResponse => ({ status: 503, body: '{"error":{"code":"server_error"}}' }),
    );
    const fallback = createRecordingTransport((): HttpResponse => okBody('回退结果'));
    const fallbackGateway = createAiGatewayFromEnv({
      env: FULL_ENV,
      primaryTransport: failingPrimary.transport,
      fallbackTransport: fallback.transport,
      clock: new FixedClock(),
      environment: 'test',
      retry: { maxAttemptsPerEndpoint: 1, baseDelayMs: 0, maxDelayMs: 0 },
    });
    const fallbackResult = await fallbackGateway?.call(
      createCallRequest({
        capability: 'model.author',
        messages: thinkingMessages,
        generationParams,
        tools: [{ name: 'clay.docs.read', description: '读取文档', inputSchema: { type: 'object' } }],
      }),
    );
    expect(fallbackResult?.ok).toBe(true);
    const fallbackBody = JSON.parse(fallback.requests[0]?.body ?? '{}') as {
      reasoning_effort?: string;
      thinking?: unknown;
      temperature?: number;
      messages: { reasoning_content?: string }[];
    };
    // MiMo 回退不接收 DeepSeek 专属字段；温度照常发送，历史思维链被剥离。
    expect(fallbackBody.reasoning_effort).toBeUndefined();
    expect(fallbackBody.thinking).toBeUndefined();
    expect(fallbackBody.temperature).toBe(0.2);
    expect(fallbackBody.messages[1]?.reasoning_content).toBeUndefined();
  });

  it('AI_MODEL_AUTHOR 独立路由 model.author，聊天能力仍用文本模型，并原样发送 32K 输出预算', async () => {
    const primary = createRecordingTransport(() => okBody('作者结果'));
    const gateway = createAiGatewayFromEnv({
      env: { ...FULL_ENV, AI_MODEL_AUTHOR: 'author-model' },
      primaryTransport: primary.transport,
      clock: new FixedClock(),
      environment: 'test',
    });
    const authorResult = await gateway?.call(
      createCallRequest({
        capability: 'model.author',
        generationParams: {
          temperature: 0.2,
          maxOutputTokens: 32_768,
          topP: 0.95,
          reasoningEffort: 'max',
          thinkingEnabled: true,
        },
      }),
    );
    expect(authorResult?.ok).toBe(true);
    const authorBody = JSON.parse(primary.requests[0]?.body ?? '{}') as {
      model?: string;
      max_tokens?: number;
      reasoning_effort?: string;
      thinking?: unknown;
    };
    expect(authorBody.model).toBe('author-model');
    expect(authorBody.max_tokens).toBe(32_768);
    expect(authorBody.reasoning_effort).toBe('max');
    expect(authorBody.thinking).toEqual({ type: 'enabled' });

    const chatResult = await gateway?.call(createCallRequest());
    expect(chatResult?.ok).toBe(true);
    expect(JSON.parse(primary.requests[1]?.body ?? '{}')).toMatchObject({ model: 'chat-model' });
  });

  it('独立作者模型不自动回退：主 Provider 失败时不把作者模型名发给回退 Provider', async () => {
    const primary = createRecordingTransport(
      (): HttpResponse => ({ status: 503, body: '{"error":{"code":"server_error"}}' }),
    );
    const fallback = createRecordingTransport((): HttpResponse => okBody('不应使用'));
    const gateway = createAiGatewayFromEnv({
      env: { ...FULL_ENV, AI_MODEL_AUTHOR: 'author-model' },
      primaryTransport: primary.transport,
      fallbackTransport: fallback.transport,
      clock: new FixedClock(),
      environment: 'test',
      retry: { maxAttemptsPerEndpoint: 1, baseDelayMs: 0, maxDelayMs: 0 },
    });
    const result = await gateway?.call(
      createCallRequest({
        capability: 'model.author',
        generationParams: { maxOutputTokens: 32_768, reasoningEffort: 'max', thinkingEnabled: true },
      }),
    );
    expect(result?.ok).toBe(false);
    expect(primary.requests).toHaveLength(1);
    expect(fallback.requests).toHaveLength(0);
  });

  it('主 Provider 5xx 时切到 MiMo 回退，使用回退基地址与密钥', async () => {
    const primary = createRecordingTransport(
      (): HttpResponse => ({ status: 503, body: '{"error":{"code":"server_error"}}' }),
    );
    const fallback = createRecordingTransport((): HttpResponse => okBody('回退结果'));
    const gateway = createAiGatewayFromEnv({
      env: FULL_ENV,
      primaryTransport: primary.transport,
      fallbackTransport: fallback.transport,
      clock: new FixedClock(),
      environment: 'test',
      retry: { maxAttemptsPerEndpoint: 1, baseDelayMs: 0, maxDelayMs: 0 },
    });
    const result = await gateway?.call(createCallRequest());
    expect(result?.ok).toBe(true);
    if (result !== null && result?.ok === true) {
      expect(result.fallbackUsed).toBe(true);
      expect(result.providerId).toBe('mimo');
    }
    expect(primary.requests).toHaveLength(1);
    expect(fallback.requests).toHaveLength(1);
    expect(fallback.requests[0]?.url).toBe('https://fallback.test/v1/chat/completions');
    expect(fallback.requests[0]?.headers.authorization).toBe(`Bearer ${FALLBACK_KEY}`);
  });

  it('disableFallback：主 Provider 失败不请求回退端点（运行时 AI 禁止自动回退）', async () => {
    const primary = createRecordingTransport(
      (): HttpResponse => ({ status: 503, body: '{"error":{"code":"server_error"}}' }),
    );
    const fallback = createRecordingTransport((): HttpResponse => okBody('不应使用'));
    const gateway = createAiGatewayFromEnv({
      env: FULL_ENV,
      primaryTransport: primary.transport,
      fallbackTransport: fallback.transport,
      clock: new FixedClock(),
      environment: 'test',
      retry: { maxAttemptsPerEndpoint: 1, baseDelayMs: 0, maxDelayMs: 0 },
      disableFallback: true,
    });
    const result = await gateway?.call(createCallRequest());
    expect(result?.ok).toBe(false);
    expect(primary.requests).toHaveLength(1);
    expect(fallback.requests).toHaveLength(0);
    if (result !== null && result?.ok === false) {
      expect(result.attempts).toHaveLength(1);
      expect(result.attempts[0]?.fallbackUsed).toBe(false);
    }
  });

  it('生产环境同样拒绝 Mock Provider 路径（本函数不构造 Mock）', () => {
    const { transport } = createRecordingTransport(() => okBody('ok'));
    const gateway = createAiGatewayFromEnv({
      env: FULL_ENV,
      primaryTransport: transport,
      clock: new FixedClock(),
      environment: 'production',
    });
    expect(gateway).not.toBeNull();
  });
});

describe('AI 视觉回退路由（跨供应商保护）', () => {
  const visionMessages: LlmMessage[] = [
    { role: 'user', content: '看图', parts: [{ type: 'image', mediaType: 'image/jpeg', base64: 'AA' }] },
  ];

  it('回退为不同 Provider 时不创建视觉回退端点：主视觉失败直接降级，不会把主模型名发到回退供应商', async () => {
    const primary = createRecordingTransport(
      (): HttpResponse => ({ status: 503, body: '{"error":{"code":"server_error"}}' }),
    );
    const fallback = createRecordingTransport((): HttpResponse => okBody('回退结果'));
    const gateway = createAiGatewayFromEnv({
      env: FULL_ENV,
      primaryTransport: primary.transport,
      fallbackTransport: fallback.transport,
      clock: new FixedClock(),
      environment: 'test',
      retry: { maxAttemptsPerEndpoint: 1, baseDelayMs: 0, maxDelayMs: 0 },
    });

    const visionResult = await gateway?.call(
      createCallRequest({ capability: 'add_item', messages: visionMessages }),
    );
    expect(visionResult?.ok).toBe(false);
    // 视觉请求只发主 Provider；回退供应商没有收到任何请求（更不会收到 deepseek 的 vision model）。
    expect(primary.requests).toHaveLength(1);
    expect(fallback.requests).toHaveLength(0);

    // 文本能力仍按原策略回退到 fallback chat 端点。
    const textResult = await gateway?.call(createCallRequest({ capability: 'complete_item' }));
    expect(textResult?.ok).toBe(true);
    if (textResult !== null && textResult !== undefined && textResult.ok) {
      expect(textResult.fallbackUsed).toBe(true);
      expect(textResult.providerId).toBe('mimo');
    }
    expect(fallback.requests).toHaveLength(1);
    expect(fallback.requests[0]?.url).toBe('https://fallback.test/v1/chat/completions');
  });

  it('回退与主 Provider 同 family 时创建视觉回退端点，复用主实例并以同一 vision model 重试', async () => {
    let primaryCalls = 0;
    const primary = createRecordingTransport((): HttpResponse => {
      primaryCalls += 1;
      return primaryCalls === 1
        ? { status: 503, body: '{"error":{"code":"server_error"}}' }
        : okBody('同供应商回退结果');
    });
    const fallback = createRecordingTransport((): HttpResponse => okBody('不应使用'));
    const gateway = createAiGatewayFromEnv({
      env: {
        ...FULL_ENV,
        AI_PROVIDER_FALLBACK: 'deepseek',
        AI_FALLBACK_BASE_URL: 'https://primary.test/v1',
        AI_FALLBACK_API_KEY: PRIMARY_KEY,
      },
      primaryTransport: primary.transport,
      fallbackTransport: fallback.transport,
      clock: new FixedClock(),
      environment: 'test',
      retry: { maxAttemptsPerEndpoint: 1, baseDelayMs: 0, maxDelayMs: 0 },
    });

    const result = await gateway?.call(createCallRequest({ capability: 'add_item', messages: visionMessages }));
    expect(result?.ok).toBe(true);
    if (result !== null && result !== undefined && result.ok) {
      expect(result.fallbackUsed).toBe(true);
      expect(result.providerId).toBe('deepseek');
    }
    // 同 family 复用主 Provider 实例：两次请求都走主基地址/主密钥，回退传输层不参与。
    expect(primary.requests).toHaveLength(2);
    expect(fallback.requests).toHaveLength(0);
    expect(primary.requests[1]?.url).toBe('https://primary.test/v1/chat/completions');
    expect(JSON.parse(primary.requests[1]?.body ?? '{}')).toMatchObject({ model: 'vision-model' });
  });

  it('同 provider family 但配置独立回退基地址/密钥时启动失败（只报告键名）', () => {
    const { transport } = createRecordingTransport(() => okBody('ok'));
    expect(() =>
      createAiGatewayFromEnv({
        env: {
          ...FULL_ENV,
          AI_PROVIDER_FALLBACK: 'deepseek',
        },
        primaryTransport: transport,
        clock: new FixedClock(),
        environment: 'test',
      }),
    ).toThrow(/AI_FALLBACK_(BASE_URL|API_KEY)|AI_PROVIDER_FALLBACK/);
  });
});
