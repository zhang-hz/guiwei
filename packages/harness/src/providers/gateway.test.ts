/**
 * Provider 网关测试（全部使用 Mock Provider，不访问网络）。
 *
 * 覆盖：主路由与调用版本、重试、回退、非可重试分类不回退、超时、熔断、限流、
 * kill switch、原生 tool-update 显式失败、视觉能力校验、取消、计量与成本。
 */
import { describe, expect, it } from 'vitest';

import type { LlmMessage } from '../contracts/call.js';
import type { RateLimiter } from '../contracts/ports.js';
import { FixedClock, ManualKillSwitch, MemoryUsageSink } from '../store/memory.js';
import { TEST_PRICING } from '../testing/__fixtures__/harness-fixtures.js';
import type { CircuitBreakerPolicy, LlmCallRequest, RetryPolicy } from './contracts.js';
import { createProviderGateway } from './gateway.js';
import type { ProviderGateway } from './gateway.js';
import { MockProvider } from './mock.js';
import type { MockProviderStep } from './mock.js';

/** 构造网关与两侧 Mock Provider。 */
function createGateway(options: {
  primarySteps?: readonly MockProviderStep[];
  fallbackSteps?: readonly MockProviderStep[];
  retry?: RetryPolicy;
  breaker?: CircuitBreakerPolicy;
  primaryCapabilities?: { vision?: boolean; nativeToolUpdate?: boolean };
  fallbackCapabilities?: { vision?: boolean; nativeToolUpdate?: boolean };
  killSwitch?: ManualKillSwitch;
  rateLimiter?: RateLimiter;
  defaultCallTimeoutMs?: number;
  environment?: 'development' | 'test' | 'production';
  allowMockInProduction?: boolean;
  clock?: FixedClock;
} = {}): {
  gateway: ProviderGateway;
  primary: MockProvider;
  fallback: MockProvider | null;
  usageSink: MemoryUsageSink;
  clock: FixedClock;
} {
  const clock = options.clock ?? new FixedClock();
  const usageSink = new MemoryUsageSink();
  const primary = new MockProvider({
    id: 'mock',
    ...(options.primaryCapabilities === undefined ? {} : { capabilities: options.primaryCapabilities }),
    steps: options.primarySteps ?? [{ text: '主 Provider 结果' }],
  });
  const providers = [primary];
  const endpoints = [{ id: 'primary:chat', providerId: 'mock', model: 'mock-chat', pricing: TEST_PRICING }];
  let fallback: MockProvider | null = null;
  if (options.fallbackSteps !== undefined) {
    fallback = new MockProvider({
      id: 'fallback-mock',
      ...(options.fallbackCapabilities === undefined ? {} : { capabilities: options.fallbackCapabilities }),
      steps: options.fallbackSteps,
    });
    providers.push(fallback);
    endpoints.push({ id: 'fallback:chat', providerId: 'fallback-mock', model: 'fallback-chat', pricing: TEST_PRICING });
  }
  const gateway = createProviderGateway({
    environment: options.environment ?? 'test',
    providers,
    endpoints,
    routes: [
      {
        capability: 'add_item',
        primaryEndpointId: 'primary:chat',
        fallbackEndpointId: fallback === null ? null : 'fallback:chat',
      },
    ],
    clock,
    usageSink,
    retry: options.retry ?? { maxAttemptsPerEndpoint: 1, baseDelayMs: 0, maxDelayMs: 0 },
    ...(options.breaker === undefined ? {} : { breaker: options.breaker }),
    ...(options.killSwitch === undefined ? {} : { killSwitch: options.killSwitch }),
    ...(options.rateLimiter === undefined ? {} : { rateLimiter: options.rateLimiter }),
    ...(options.defaultCallTimeoutMs === undefined ? {} : { defaultCallTimeoutMs: options.defaultCallTimeoutMs }),
    ...(options.allowMockInProduction === undefined ? {} : { allowMockInProduction: options.allowMockInProduction }),
  });
  return { gateway, primary, fallback, usageSink, clock };
}

/** 请求构造辅助。 */
function createCallRequest(overrides: Partial<LlmCallRequest> = {}): LlmCallRequest {
  return {
    capability: 'add_item',
    messages: [{ role: 'user', content: '识别这张照片' }],
    tools: [],
    responseSchema: null,
    promptVersion: 'prompt-v1',
    outputSchemaVersion: 'schema-v1',
    generationParams: { temperature: 0.2, maxOutputTokens: 256 },
    runId: 'run_0001',
    familyId: 'fam-1',
    requireNativeToolUpdate: false,
    ...overrides,
  };
}

/** 重试一次的策略。 */
const ONE_RETRY: RetryPolicy = { maxAttemptsPerEndpoint: 2, baseDelayMs: 0, maxDelayMs: 0 };

describe('ProviderGateway 主路由与计量', () => {
  it('主 Provider 成功：返回调用版本、用量与成本，并记录一行 ai_usage', async () => {
    const { gateway, primary, usageSink } = createGateway({
      primarySteps: [{ text: '收纳盒', usage: { inputTokens: 10, outputTokens: 5 } }],
    });
    const result = await gateway.call(createCallRequest());
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.response.text).toBe('收纳盒');
      expect(result.providerId).toBe('mock');
      expect(result.model).toBe('mock-chat');
      expect(result.fallbackUsed).toBe(false);
      // 输入 10 token × 1 微单位 + 输出 5 token × 2 微单位 = 20
      expect(result.costMicros).toBe(20);
      expect(result.callVersion).toBe(
        'cv1:mock/mock-chat#p=prompt-v1#s=schema-v1#g=m=256,t=0.2',
      );
    }
    expect(primary.callCount).toBe(1);
    expect(usageSink.all()).toHaveLength(1);
    expect(usageSink.all()[0]).toMatchObject({
      capability: 'add_item',
      provider: 'mock',
      model: 'mock-chat',
      status: 'ok',
      fallbackUsed: false,
      runId: 'run_0001',
      familyId: 'fam-1',
      estimatedCostMicros: 20,
      usage: { inputTokens: 10, outputTokens: 5, imageCount: 0 },
    });
    expect(usageSink.all()[0]?.callVersion).toBe('cv1:mock/mock-chat#p=prompt-v1#s=schema-v1#g=m=256,t=0.2');
  });

  it('调用版本包含思考强度与开关（e=…,th=…），并写入 ai_usage', async () => {
    const { gateway, usageSink } = createGateway();
    const result = await gateway.call(
      createCallRequest({
        generationParams: {
          temperature: 0.2,
          maxOutputTokens: 8192,
          topP: 0.95,
          reasoningEffort: 'max',
          thinkingEnabled: true,
        },
      }),
    );
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.callVersion).toBe(
        'cv1:mock/mock-chat#p=prompt-v1#s=schema-v1#g=e=max,m=8192,p=0.95,t=0.2,th=1',
      );
    }
    expect(usageSink.all()[0]?.callVersion).toBe(
      'cv1:mock/mock-chat#p=prompt-v1#s=schema-v1#g=e=max,m=8192,p=0.95,t=0.2,th=1',
    );
  });

  it('Prompt/Schema 版本含 / 时原样写入调用版本与 ai_usage', async () => {
    const { gateway, usageSink } = createGateway();
    const result = await gateway.call(
      createCallRequest({
        promptVersion: 'clay-author/5',
        outputSchemaVersion: 'clay-author-tools/1',
      }),
    );
    expect(result.ok).toBe(true);
    const expected = 'cv1:mock/mock-chat#p=clay-author/5#s=clay-author-tools/1#g=m=256,t=0.2';
    if (result.ok) {
      expect(result.callVersion).toBe(expected);
    }
    expect(usageSink.all()).toHaveLength(1);
    expect(usageSink.all()[0]?.callVersion).toBe(expected);
  });

  it('未知能力路由返回 config_disabled', async () => {
    const { gateway, primary } = createGateway();
    const result = await gateway.call(createCallRequest({ capability: 'complete_item' }));
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.failure.code).toBe('config_disabled');
    }
    expect(primary.callCount).toBe(0);
  });

  it('取消信号已触发时返回 canceled 且不调用 Provider', async () => {
    const { gateway, primary } = createGateway();
    const controller = new AbortController();
    controller.abort();
    const result = await gateway.call(createCallRequest({ signal: controller.signal }));
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.failure.code).toBe('canceled');
    }
    expect(primary.callCount).toBe(0);
  });
});

describe('ProviderGateway 重试与回退', () => {
  it('可重试失败按策略重试一次后成功', async () => {
    const { gateway, primary, usageSink } = createGateway({
      primarySteps: [{ error: 'server_error' }, { text: '重试成功' }],
      retry: ONE_RETRY,
    });
    const result = await gateway.call(createCallRequest());
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.response.text).toBe('重试成功');
      expect(result.attempts).toHaveLength(2);
      expect(result.attempts[0]?.status).toBe('error');
      expect(result.attempts[1]?.status).toBe('ok');
    }
    expect(primary.callCount).toBe(2);
    expect(usageSink.all().map((record) => record.status)).toEqual(['error', 'ok']);
  });

  it('request.maxAttempts=1 覆盖网关策略：可重试失败也只调用一次', async () => {
    const { gateway, primary } = createGateway({
      primarySteps: [{ error: 'server_error' }, { text: '不应执行' }],
      retry: ONE_RETRY,
    });
    const result = await gateway.call(createCallRequest({ maxAttempts: 1 }));
    expect(result.ok).toBe(false);
    expect(primary.callCount).toBe(1);
  });

  it('request.maxAttempts=1 时 timeout 只调用 Provider 一次', async () => {
    const { gateway, primary } = createGateway({
      primarySteps: [{ text: '太慢', delayMs: 200 }],
      retry: ONE_RETRY,
      defaultCallTimeoutMs: 5,
    });
    const result = await gateway.call(createCallRequest({ maxAttempts: 1 }));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.failure.code).toBe('provider_timeout');
    expect(primary.callCount).toBe(1);
  });

  it('请求未设置 maxAttempts 时沿用网关默认（作者仍 2 次）', async () => {
    const { gateway, primary } = createGateway({
      primarySteps: [{ error: 'server_error' }, { text: '重试成功' }],
      retry: ONE_RETRY,
    });
    const result = await gateway.call(createCallRequest());
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.response.text).toBe('重试成功');
    expect(primary.callCount).toBe(2);
  });

  it('主 Provider 可重试失败后切换回退 Provider 一次', async () => {
    const { gateway, primary, fallback, usageSink } = createGateway({
      primarySteps: [{ error: 'server_error' }],
      fallbackSteps: [{ text: '回退成功' }],
      retry: ONE_RETRY,
    });
    const result = await gateway.call(createCallRequest());
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.response.text).toBe('回退成功');
      expect(result.fallbackUsed).toBe(true);
      expect(result.providerId).toBe('fallback-mock');
      expect(result.callVersion).toContain('cv1:fallback-mock/fallback-chat');
      expect(result.attempts.map((attempt) => attempt.fallbackUsed)).toEqual([false, false, true]);
    }
    expect(primary.callCount).toBe(2);
    expect(fallback?.callCount).toBe(1);
    const records = usageSink.all();
    expect(records).toHaveLength(3);
    expect(records[2]).toMatchObject({ provider: 'fallback-mock', status: 'ok', fallbackUsed: true });
  });

  it('非可重试失败（参数错误）不切换回退', async () => {
    const { gateway, primary, fallback } = createGateway({
      primarySteps: [{ error: 'client_error' }],
      fallbackSteps: [{ text: '不应执行' }],
      retry: ONE_RETRY,
    });
    const result = await gateway.call(createCallRequest());
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.failure.code).toBe('provider_error');
      expect(result.failure.retryable).toBe(false);
    }
    expect(primary.callCount).toBe(1);
    expect(fallback?.callCount).toBe(0);
  });

  it('内容拒绝不重试也不回退', async () => {
    const { gateway, primary, fallback } = createGateway({
      primarySteps: [{ error: 'refusal' }],
      fallbackSteps: [{ text: '不应执行' }],
      retry: ONE_RETRY,
    });
    const result = await gateway.call(createCallRequest());
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.failure.code).toBe('provider_refusal');
    }
    expect(primary.callCount).toBe(1);
    expect(fallback?.callCount).toBe(0);
  });

  it('超时映射 provider_timeout', async () => {
    const { gateway } = createGateway({
      primarySteps: [{ text: '太慢', delayMs: 200 }],
      defaultCallTimeoutMs: 5,
    });
    const result = await gateway.call(createCallRequest());
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.failure.code).toBe('provider_timeout');
      expect(result.failure.retryable).toBe(true);
    }
  });
});

describe('ProviderGateway 熔断、限流与 kill switch', () => {
  it('连续失败达到阈值后熔断，打开期间快速失败；到期后半开恢复', async () => {
    const clock = new FixedClock();
    const { gateway, primary } = createGateway({
      primarySteps: [{ error: 'server_error' }, { error: 'server_error' }, { text: '恢复' }],
      breaker: { failureThreshold: 2, windowMs: 30_000, openMs: 60_000 },
      clock,
    });
    const first = await gateway.call(createCallRequest());
    expect(first.ok).toBe(false);
    const second = await gateway.call(createCallRequest());
    expect(second.ok).toBe(false);
    expect(primary.callCount).toBe(2);
    const third = await gateway.call(createCallRequest());
    expect(third.ok).toBe(false);
    if (!third.ok) {
      expect(third.failure.details).toMatchObject({ reason: 'circuit_open' });
    }
    expect(primary.callCount).toBe(2);
    clock.advance(60_000);
    const recovered = await gateway.call(createCallRequest());
    expect(recovered.ok).toBe(true);
    if (recovered.ok) {
      expect(recovered.response.text).toBe('恢复');
    }
    expect(primary.callCount).toBe(3);
  });

  it('限流拒绝不调用 Provider', async () => {
    const { gateway, primary } = createGateway({
      rateLimiter: { check: () => ({ allowed: false, retryAfterMs: 1_500 }) },
    });
    const result = await gateway.call(createCallRequest());
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.failure.code).toBe('rate_limited');
      expect(result.failure.details).toMatchObject({ retryAfterMs: 1_500 });
    }
    expect(primary.callCount).toBe(0);
  });

  it('kill switch 打开时返回 config_disabled 且不外发', async () => {
    const killSwitch = new ManualKillSwitch();
    killSwitch.setKilled(true);
    const { gateway, primary } = createGateway({ killSwitch });
    const result = await gateway.call(createCallRequest());
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.failure.code).toBe('config_disabled');
    }
    expect(primary.callCount).toBe(0);
  });

  it('生产环境拒绝静默启用 Mock Provider', () => {
    expect(() => createGateway({ environment: 'production' })).toThrow(/生产环境禁止启用 Mock Provider/);
    expect(() =>
      createGateway({ environment: 'production', allowMockInProduction: true }),
    ).not.toThrow();
  });
});

describe('ProviderGateway 能力校验', () => {
  it('需要原生 tool-update 但主 Provider 不支持时显式失败', async () => {
    const { gateway, primary } = createGateway({ primaryCapabilities: { nativeToolUpdate: false } });
    const result = await gateway.call(createCallRequest({ requireNativeToolUpdate: true }));
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.failure.code).toBe('config_disabled');
      expect(result.failure.details).toMatchObject({ reason: 'native_tool_update_unsupported' });
    }
    expect(primary.callCount).toBe(0);
  });

  it('主 Provider 失败后回退目标不支持原生 tool-update 时显式失败（不裁剪工具集）', async () => {
    const { gateway, fallback } = createGateway({
      primarySteps: [{ error: 'server_error' }],
      fallbackSteps: [{ text: '不应执行' }],
      primaryCapabilities: { nativeToolUpdate: true },
      fallbackCapabilities: { nativeToolUpdate: false },
    });
    const result = await gateway.call(createCallRequest({ requireNativeToolUpdate: true }));
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.failure.code).toBe('config_disabled');
      expect(result.failure.details).toMatchObject({ reason: 'native_tool_update_unsupported' });
    }
    expect(fallback?.callCount).toBe(0);
  });

  it('视觉输入在无视觉能力的 Provider 上显式失败', async () => {
    const { gateway, primary } = createGateway({ primaryCapabilities: { vision: false } });
    const messages: LlmMessage[] = [
      { role: 'user', content: '看图', parts: [{ type: 'image', mediaType: 'image/jpeg', base64: 'AA' }] },
    ];
    const result = await gateway.call(createCallRequest({ messages }));
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.failure.details).toMatchObject({ reason: 'vision_unsupported' });
    }
    expect(primary.callCount).toBe(0);
  });
});
