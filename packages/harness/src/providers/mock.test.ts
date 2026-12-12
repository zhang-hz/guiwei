/**
 * Mock Provider 测试。
 *
 * 覆盖：脚本顺序消费、工具调用参数与 ID、用量、脚本错误、脚本耗尽、取消与调用记录。
 */
import { describe, expect, it } from 'vitest';

import type { ProviderInvocation } from './contracts.js';
import { ProviderError } from './errors.js';
import { createMockProvider, MockProvider } from './mock.js';

/** 构造调用请求。 */
function createInvocation(overrides: Partial<ProviderInvocation> = {}): ProviderInvocation {
  return {
    model: 'mock-chat',
    messages: [{ role: 'user', content: '你好' }],
    tools: [],
    responseSchema: null,
    generationParams: {},
    timeoutMs: 1_000,
    signal: new AbortController().signal,
    ...overrides,
  };
}

/** 等待并期望 Promise 拒绝。 */
async function expectRejection(promise: Promise<unknown>): Promise<ProviderError> {
  try {
    await promise;
    throw new Error('应当拒绝但没有');
  } catch (error: unknown) {
    expect(error).toBeInstanceOf(ProviderError);
    return error as ProviderError;
  }
}

describe('MockProvider', () => {
  it('按脚本顺序返回文本与工具调用', async () => {
    const provider = createMockProvider({
      steps: [
        {
          text: '先查基础形状',
          toolCalls: [{ name: 'shape.lookup', arguments: { category: 'box' } }],
          usage: { inputTokens: 20, outputTokens: 8 },
        },
        { text: '完成', usage: { inputTokens: 30, outputTokens: 10 } },
      ],
    });
    const first = await provider.call(createInvocation());
    expect(first.text).toBe('先查基础形状');
    expect(first.toolCalls).toEqual([
      { id: 'mock-call-0-0', name: 'shape.lookup', argumentsJson: '{"category":"box"}' },
    ]);
    expect(first.finishReason).toBe('tool_calls');
    expect(first.usage).toEqual({ inputTokens: 20, outputTokens: 8, imageCount: 0 });
    expect(first.providerRequestId).toBe('mock-request-0');
    const second = await provider.call(createInvocation());
    expect(second.finishReason).toBe('stop');
    expect(second.toolCalls).toEqual([]);
    expect(provider.callCount).toBe(2);
    expect(provider.invocations).toHaveLength(2);
  });

  it('按脚本返回 ProviderError 分类', async () => {
    const provider = new MockProvider({ steps: [{ error: 'rate_limited', errorMessage: '限流' }] });
    const error = await expectRejection(provider.call(createInvocation()));
    expect(error.kind).toBe('rate_limited');
    expect(error.retryable).toBe(true);
  });

  it('脚本耗尽返回 invalid_response', async () => {
    const provider = new MockProvider({ steps: [] });
    const error = await expectRejection(provider.call(createInvocation()));
    expect(error.kind).toBe('invalid_response');
  });

  it('等待期间取消返回 canceled', async () => {
    const provider = createMockProvider({ steps: [{ text: '慢', delayMs: 200 }] });
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 10);
    const error = await expectRejection(provider.call(createInvocation({ signal: controller.signal })));
    expect(error.kind).toBe('canceled');
  });

  it('能力声明可覆盖，默认原生 tool-update 可用、无视觉、无思考协议', () => {
    const defaults = new MockProvider({ steps: [] });
    expect(defaults.capabilities).toEqual({
      vision: false,
      nativeToolUpdate: true,
      reasoning: false,
    });
    const custom = new MockProvider({ steps: [], capabilities: { vision: true, nativeToolUpdate: false } });
    expect(custom.capabilities).toEqual({
      vision: true,
      nativeToolUpdate: false,
      reasoning: false,
    });
  });
});
