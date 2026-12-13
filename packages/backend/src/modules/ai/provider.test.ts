/**
 * 运行时 AI Provider 工具循环测试（离线；Fake LlmGateway + 注入搜索端口/handler）。
 *
 * 覆盖：工具声明透传、模型返回 web.search 调用后执行端口并把降级/结果回填上下文、
 * 搜索失败跳过不阻塞结构化输出、未知工具不执行、可配置多轮工具与 handler 异常的结构化回填。
 */
import { describe, expect, it, vi } from 'vitest';

import { serializeCallVersion, WEB_SEARCH_TOOL_DECLARATION, type LlmGateway } from '@guiwei/harness';

import { createHarnessAiProvider, createDefaultAiProvider } from './provider.js';
import type { AiConfig } from '../../config.js';
import { AI_OUTPUT_SCHEMA_VERSION, AI_PROMPT_VERSIONS } from './types.js';
import type { AiProviderRequest } from './types.js';

/** 构造网关成功结果。 */
function success(response: {
  readonly text: string;
  readonly toolCalls?: readonly { readonly id: string; readonly name: string; readonly argumentsJson: string }[];
}): unknown {
  return {
    ok: true,
    response: {
      text: response.text,
      toolCalls: response.toolCalls ?? [],
      finishReason: 'stop',
      usage: { inputTokens: 10, outputTokens: 5, imageCount: 0 },
      model: 'mock-chat',
    },
    callVersion: 'cv1:mock#p=v1#s=v1',
    providerId: 'mock',
    model: 'mock-chat',
    fallbackUsed: false,
    costMicros: 0,
    latencyMs: 3,
    attempts: [],
  };
}

/** 基础请求（add_item 能力 + web.search 声明）。 */
function baseRequest(): AiProviderRequest {
  return {
    capability: 'add_item',
    promptVersion: 'p1',
    outputSchemaVersion: 's1',
    generationParams: { temperature: 0.2, maxOutputTokens: 4_000 },
    messages: [{ role: 'user', content: '识别这个收纳盒并补充规格' }],
    responseSchema: { type: 'object' },
    tools: [WEB_SEARCH_TOOL_DECLARATION],
    familyId: '00000000-0000-4000-8000-000000000001',
  };
}

describe('createHarnessAiProvider（web.search 单轮循环）', () => {
  it('模型返回 web.search → 执行端口并把摘要/来源回填后完成结构化输出', async () => {
    const calls: unknown[] = [];
    const gateway = {
      call: vi.fn(async (request: unknown) => {
        calls.push(request);
        if (calls.length === 1) {
          return success({
            text: '',
            toolCalls: [{ id: 'call-1', name: 'web.search', argumentsJson: '{"query":"收纳盒 标准尺寸"}' }],
          });
        }
        return success({ text: '{"name":"收纳盒"}' });
      }),
    } as unknown as LlmGateway;
    const search = vi.fn(async () => ({
      query: '收纳盒 标准尺寸',
      summary: '常见尺寸 30×20×15cm。',
      citations: [{ title: '收纳指南', url: 'https://example.com/a', snippet: '尺寸参考' }],
    }));
    const provider = createHarnessAiProvider(gateway, {
      webSearch: { search },
    });

    const result = await provider.complete(baseRequest());
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.text).toBe('{"name":"收纳盒"}');
    }
    expect(search).toHaveBeenCalledWith('收纳盒 标准尺寸', { limit: 5 });
    expect(gateway.call).toHaveBeenCalledTimes(2);
    const secondRequest = calls[1] as {
      readonly messages: readonly { readonly role: string; readonly content: string }[];
      readonly tools: readonly unknown[];
    };
    const toolMessage = secondRequest.messages.find((message) => message.role === 'tool');
    expect(toolMessage?.content).toContain('常见尺寸 30×20×15cm');
    expect(toolMessage?.content).toContain('https://example.com/a');
    expect(secondRequest.tools).toHaveLength(1);
  });

  it('搜索失败：降级提示回填、仍返回结构化输出（不阻塞）', async () => {
    const callSpy = vi.fn(async (request: unknown) => {
      const messages = (request as { messages: readonly { role: string }[] }).messages;
      if (!messages.some((message) => message.role === 'tool')) {
        return success({
          text: '',
          toolCalls: [{ id: 'call-1', name: 'web.search', argumentsJson: '{"query":"收纳盒"}' }],
        });
      }
      return success({ text: '{"name":"收纳盒"}' });
    });
    const gateway = { call: callSpy } as unknown as LlmGateway;
    const provider = createHarnessAiProvider(gateway, {
      webSearch: {
        async search() {
          throw new Error('network down');
        },
      },
    });
    const result = await provider.complete(baseRequest());
    expect(result.ok).toBe(true);
    expect(callSpy).toHaveBeenCalledTimes(2);
    const secondRequest = (callSpy.mock.calls[1] as unknown[])[0] as {
      readonly messages: readonly { readonly role: string; readonly content: string }[];
    };
    expect(secondRequest.messages.find((message) => message.role === 'tool')?.content).toContain(
      '联网搜索不可用',
    );
  });

  it('未知工具声明：不执行、不追加工具消息，直接返回模型输出', async () => {
    const gateway = {
      call: vi.fn(async () =>
        success({
          text: '直接输出',
          toolCalls: [{ id: 'call-x', name: 'unknown.tool', argumentsJson: '{}' }],
        }),
      ),
    } as unknown as LlmGateway;
    const provider = createHarnessAiProvider(gateway, {
      webSearch: { async search() { throw new Error('should not call'); } },
    });
    const result = await provider.complete(baseRequest());
    expect(result.ok).toBe(true);
    expect(gateway.call).toHaveBeenCalledTimes(1);
  });

  it('maxToolRounds=3 + toolHandlers：执行 3 轮工具、最多 4 次模型调用并回填结果', async () => {
    const findTool = {
      name: 'item.model.find',
      description: '模型检索',
      inputSchema: { type: 'object' as const },
    };
    const calls: {
      readonly messages: readonly { readonly role: string; readonly content: string; readonly toolCallId?: string }[];
    }[] = [];
    const handler = vi.fn(async () => JSON.stringify({ candidates: [{ code: 'M001' }] }));
    const gateway = {
      call: vi.fn(async (request: unknown) => {
        calls.push(request as (typeof calls)[number]);
        if (calls.length <= 3) {
          return success({
            text: '',
            toolCalls: [
              {
                id: `call-${calls.length}`,
                name: 'item.model.find',
                argumentsJson: '{"queries":["煎炒锅"]}',
              },
            ],
          });
        }
        return success({ text: '{"code":"M001","confidence":0.9,"reason":"匹配"}' });
      }),
    } as unknown as LlmGateway;
    const provider = createHarnessAiProvider(gateway);
    const result = await provider.complete({
      ...baseRequest(),
      tools: [findTool],
      toolHandlers: { 'item.model.find': handler },
      maxToolRounds: 3,
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.text).toContain('"code":"M001"');
    }
    expect(handler).toHaveBeenCalledTimes(3);
    expect(gateway.call).toHaveBeenCalledTimes(4);
    const secondRequest = calls[1];
    const toolMessages = secondRequest?.messages.filter((message) => message.role === 'tool') ?? [];
    expect(toolMessages).toHaveLength(1);
    expect(toolMessages[0]?.content).toContain('M001');
    expect(toolMessages[0]?.toolCallId).toBe('call-1');
  });

  it('模型持续请求工具时在 maxToolRounds 后停止：总调用不超过 maxToolRounds+1', async () => {
    const handler = vi.fn(async () => JSON.stringify({ candidates: [] }));
    const gateway = {
      call: vi.fn(async () =>
        success({
          text: '',
          toolCalls: [{ id: 'call-last', name: 'item.model.find', argumentsJson: '{"queries":["锅"]}' }],
        }),
      ),
    } as unknown as LlmGateway;
    const provider = createHarnessAiProvider(gateway);
    const result = await provider.complete({
      ...baseRequest(),
      tools: [
        { name: 'item.model.find', description: '模型检索', inputSchema: { type: 'object' as const } },
      ],
      toolHandlers: { 'item.model.find': handler },
      maxToolRounds: 3,
    });
    expect(result.ok).toBe(true);
    expect(gateway.call).toHaveBeenCalledTimes(4);
    // 最后一轮只接收输出，不再执行工具。
    expect(handler).toHaveBeenCalledTimes(3);
  });

  it('handler 异常：返回结构化 tool 消息并继续下一轮（不中断结构化输出）', async () => {
    const requests: unknown[] = [];
    const gateway = {
      call: vi.fn(async (request: unknown) => {
        requests.push(request);
        if (requests.length === 1) {
          return success({
            text: '',
            toolCalls: [
              { id: 'call-err', name: 'item.model.find', argumentsJson: '{"queries":["锅"]}' },
            ],
          });
        }
        return success({ text: '{"code":"M001","confidence":0.9,"reason":"匹配"}' });
      }),
    } as unknown as LlmGateway;
    const provider = createHarnessAiProvider(gateway);
    const result = await provider.complete({
      ...baseRequest(),
      tools: [
        { name: 'item.model.find', description: '模型检索', inputSchema: { type: 'object' as const } },
      ],
      toolHandlers: {
        'item.model.find': async () => {
          throw new Error('内部数据库错误不应泄漏');
        },
      },
      maxToolRounds: 3,
    });
    expect(result.ok).toBe(true);
    const second = requests[1] as {
      readonly messages: readonly { readonly role: string; readonly content: string }[];
    };
    const toolMessage = second.messages.find((message) => message.role === 'tool');
    expect(toolMessage?.content).toContain('TOOL_EXECUTION_FAILED');
    expect(toolMessage?.content).not.toContain('内部数据库错误');
  });

  it('缺少 handler 的工具不执行、不追加工具消息（模型不能调用未注册能力）', async () => {
    const gateway = {
      call: vi.fn(async () =>
        success({
          text: '直接输出',
          toolCalls: [{ id: 'call-missing', name: 'item.model.find', argumentsJson: '{}' }],
        }),
      ),
    } as unknown as LlmGateway;
    const provider = createHarnessAiProvider(gateway);
    const result = await provider.complete({
      ...baseRequest(),
      tools: [
        { name: 'item.model.find', description: '模型检索', inputSchema: { type: 'object' as const } },
      ],
      maxToolRounds: 3,
    });
    expect(result.ok).toBe(true);
    expect(gateway.call).toHaveBeenCalledTimes(1);
  });

  it('未声明的 web.search 调用不执行（模型幻觉不能越权联网）', async () => {
    const search = vi.fn(async () => ({
      query: '不应执行',
      summary: '不应执行',
      citations: [],
    }));
    const gateway = {
      call: vi.fn(async () =>
        success({
          text: '直接输出',
          toolCalls: [{ id: 'call-web', name: 'web.search', argumentsJson: '{"query":"锅"}' }],
        }),
      ),
    } as unknown as LlmGateway;
    const provider = createHarnessAiProvider(gateway, { webSearch: { search } });
    const result = await provider.complete({ ...baseRequest(), tools: [] });
    expect(result.ok).toBe(true);
    expect(search).not.toHaveBeenCalled();
    expect(gateway.call).toHaveBeenCalledTimes(1);
  });
});

describe('createDefaultAiProvider（运行时 AI 禁用自动回退）', () => {
  /** 生产装配配置：主/备 Provider 都配置完整，回退仍不得被调用。 */
  function config(): AiConfig {
    return {
      enabled: true,
      providerPrimary: 'deepseek',
      providerFallback: 'mimo',
      baseUrl: 'https://primary.test/v1',
      fallbackBaseUrl: 'https://fallback.test/v1',
      primaryApiKey: 'sk-primary-test',
      fallbackApiKey: 'sk-fallback-test',
      models: {
        chat: 'deepseek-chat',
        author: undefined,
        vision: 'deepseek-flash',
        embed: undefined,
      },
      authorPlanReasoningEffort: undefined,
      authorToolReasoningEffort: undefined,
      authorMaxOutputTokens: undefined,
      evaluationMaxOutputTokens: undefined,
      prices: {
        inputMicrosPerMillionTokens: 0,
        outputMicrosPerMillionTokens: 0,
        imageMicrosPerImage: 0,
      },
    };
  }

  it('主 Provider 失败时只请求主基地址，回退端点 0 请求', async () => {
    const urls: string[] = [];
    const fetchMock = vi.fn(async (url: string) => {
      urls.push(url);
      return {
        status: 503,
        headers: { forEach: () => undefined },
        text: async () => '{"error":{"code":"server_error"}}',
      };
    });
    vi.stubGlobal('fetch', fetchMock);
    try {
      const provider = createDefaultAiProvider(config(), 'test');
      expect(provider).not.toBeNull();
      const result = await provider!.complete(baseRequest());
      expect(result.ok).toBe(false);
      expect(urls.length).toBeGreaterThan(0);
      expect(urls.every((url) => url.startsWith('https://primary.test/v1'))).toBe(true);
      expect(urls.some((url) => url.startsWith('https://fallback.test/v1'))).toBe(false);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('createHarnessAiProvider（失败归因）', () => {
  /** 构造与 Harness 网关一致的失败结果（含 attempts 与 callVersion）。 */
  function gatewayFailure(overrides: {
    readonly code: string;
    readonly latencyMs: number;
    readonly attempts: readonly {
      readonly providerId: string;
      readonly model: string;
      readonly latencyMs: number;
    }[];
  }): unknown {
    return {
      ok: false,
      failure: {
        code: overrides.code,
        message: overrides.code === 'rate_limited' ? 'Provider 限流' : 'Provider 请求被拒绝（参数或内容策略）',
        retryable: overrides.code === 'rate_limited',
      },
      callVersion: 'cv1:deepseek/deepseek-flash#p=recognize.v2#s=schema.v2#g=m=4000,t=0.2',
      latencyMs: overrides.latencyMs,
      attempts: overrides.attempts.map((attempt) => ({
        providerId: attempt.providerId,
        model: attempt.model,
        fallbackUsed: false,
        status: 'error' as const,
        failureCode: 'provider_error',
        latencyMs: attempt.latencyMs,
      })),
    };
  }

  it('Provider 400：provider/model/latency 取实际尝试值，而非 unknown/0', async () => {
    const gateway = {
      call: vi.fn(async () =>
        gatewayFailure({
          code: 'provider_error',
          latencyMs: 247,
          attempts: [{ providerId: 'deepseek', model: 'deepseek-flash', latencyMs: 246 }],
        }),
      ),
    } as unknown as LlmGateway;
    const provider = createHarnessAiProvider(gateway);
    const result = await provider.complete(baseRequest());
    expect(result).toMatchObject({
      ok: false,
      kind: 'provider_error',
      provider: 'deepseek',
      model: 'deepseek-flash',
      latencyMs: 247,
      callVersion: 'cv1:deepseek/deepseek-flash#p=recognize.v2#s=schema.v2#g=m=4000,t=0.2',
    });
  });

  it('限流失败按 Harness 分类码映射为 rate_limited（不会被降级成 provider_error）', async () => {
    const gateway = {
      call: vi.fn(async () =>
        gatewayFailure({
          code: 'rate_limited',
          latencyMs: 12,
          attempts: [{ providerId: 'deepseek', model: 'deepseek-chat', latencyMs: 11 }],
        }),
      ),
    } as unknown as LlmGateway;
    const provider = createHarnessAiProvider(gateway);
    const result = await provider.complete(baseRequest());
    expect(result).toMatchObject({ ok: false, kind: 'rate_limited', provider: 'deepseek', model: 'deepseek-chat' });
  });

  it('回退后失败：归因使用最后一次尝试的 Provider/模型', async () => {
    const gateway = {
      call: vi.fn(async () =>
        gatewayFailure({
          code: 'provider_error',
          latencyMs: 320,
          attempts: [
            { providerId: 'deepseek', model: 'deepseek-flash', latencyMs: 200 },
            { providerId: 'mimo', model: 'mimo-chat', latencyMs: 120 },
          ],
        }),
      ),
    } as unknown as LlmGateway;
    const provider = createHarnessAiProvider(gateway);
    const result = await provider.complete(baseRequest());
    expect(result).toMatchObject({ ok: false, provider: 'mimo', model: 'mimo-chat', latencyMs: 320 });
  });

  it('未发生尝试的快速失败：仍可从失败详情归因 Provider', async () => {
    const gateway = {
      call: vi.fn(async () => ({
        ok: false,
        failure: {
          code: 'config_disabled',
          message: '当前 Provider 不支持视觉输入',
          retryable: false,
          details: { provider: 'deepseek', reason: 'vision_unsupported' },
        },
        callVersion: null,
        latencyMs: 0,
        attempts: [],
      })),
    } as unknown as LlmGateway;
    const provider = createHarnessAiProvider(gateway);
    const result = await provider.complete(baseRequest());
    expect(result).toMatchObject({
      ok: false,
      kind: 'unavailable',
      provider: 'deepseek',
      model: null,
      latencyMs: 0,
    });
  });
});

describe('createHarnessAiProvider（结束原因透传）', () => {
  it('网关成功结果的 finishReason=length 透传（预算截断可观测，不只表现为解析失败）', async () => {
    const gateway = {
      call: vi.fn(async () => ({
        ok: true,
        response: {
          text: '{"name":"手电',
          toolCalls: [],
          finishReason: 'length',
          usage: { inputTokens: 592, outputTokens: 4_000, imageCount: 1 },
          model: 'deepseek-flash',
        },
        callVersion: 'cv1:deepseek/deepseek-flash#p=recognize.v2#s=schema.v2#g=m=4000,t=0.2',
        providerId: 'deepseek',
        model: 'deepseek-flash',
        fallbackUsed: false,
        costMicros: 0,
        latencyMs: 5_700,
        attempts: [],
      })),
    } as unknown as LlmGateway;
    const result = await createHarnessAiProvider(gateway).complete(baseRequest());
    expect(result).toMatchObject({
      ok: true,
      finishReason: 'length',
      usage: { outputTokens: 4_000, imageCount: 1 },
    });
  });

  it('旧网关未返回 finishReason 时按 stop 处理（不误报截断）', async () => {
    const gateway = {
      call: vi.fn(async () => ({
        ok: true,
        response: {
          text: '{"name":"手电筒"}',
          toolCalls: [],
          usage: { inputTokens: 10, outputTokens: 5, imageCount: 1 },
          model: 'deepseek-flash',
        },
        callVersion: 'cv1:deepseek/deepseek-flash#p=recognize.v2#s=schema.v2#g=m=4000,t=0.2',
        providerId: 'deepseek',
        model: 'deepseek-flash',
        fallbackUsed: false,
        costMicros: 0,
        latencyMs: 30,
        attempts: [],
      })),
    } as unknown as LlmGateway;
    const result = await createHarnessAiProvider(gateway).complete(baseRequest());
    expect(result).toMatchObject({ ok: true, finishReason: 'stop' });
  });
});

describe('AI 运行时版本常量', () => {
  it('Prompt/Schema 版本满足 Harness callVersion 契约（非空、无空白/#，允许 /）', () => {
    for (const promptVersion of Object.values(AI_PROMPT_VERSIONS)) {
      expect(() =>
        serializeCallVersion({
          provider: 'deepseek',
          model: 'deepseek-flash',
          promptVersion,
          outputSchemaVersion: AI_OUTPUT_SCHEMA_VERSION,
          generationParams: { temperature: 0.2, maxOutputTokens: 4_000 },
        }),
      ).not.toThrow();
    }
  });
});
