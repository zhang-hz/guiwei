/**
 * OpenAI 兼容适配器测试（全部使用假传输，不访问网络）。
 *
 * 覆盖：请求映射（消息/工具/结构化输出/图片分片）、鉴权头、成功响应解析、
 * HTTP 错误归类、传输异常脱敏、非法响应与 `createFetchTransport` 头归一。
 */
import { describe, expect, it } from 'vitest';

import type { LlmMessage } from '../contracts/call.js';
import type { ProviderCapabilities, ProviderInvocation } from './contracts.js';
import { ProviderError } from './errors.js';
import {
  createFetchTransport,
  createOpenAiCompatibleProvider,
  OpenAiCompatibleProvider,
} from './openai-compatible.js';
import type { HttpResponse } from './openai-compatible.js';
import { Secret } from './secret.js';

/** 测试密钥；运行时拼接生成，仓库文本不出现可被密钥扫描命中的字面量。不得出现在任何错误/日志中。 */
const TEST_API_KEY = ['sk', 'unit', 'test', 'secret', 'value'].join('-');

/** 构造调用请求。 */
function createInvocation(overrides: Partial<ProviderInvocation> = {}): ProviderInvocation {
  return {
    model: 'deepseek-chat',
    messages: [{ role: 'user', content: '你好' }],
    tools: [],
    responseSchema: null,
    generationParams: { temperature: 0.2, maxOutputTokens: 256 },
    timeoutMs: 1_000,
    signal: new AbortController().signal,
    ...overrides,
  };
}

/** 记录请求的假传输。 */
function createProvider(
  response: HttpResponse,
  capabilities?: Partial<ProviderCapabilities>,
): {
  provider: OpenAiCompatibleProvider;
  requests: import('./openai-compatible.js').HttpRequest[];
} {
  const requests: import('./openai-compatible.js').HttpRequest[] = [];
  const provider = createOpenAiCompatibleProvider({
    providerId: 'deepseek',
    baseUrl: 'https://provider.test/v1/',
    apiKey: Secret.fromValue(TEST_API_KEY),
    transport: async (request) => {
      requests.push(request);
      return response;
    },
    ...(capabilities === undefined ? {} : { capabilities }),
  });
  return { provider, requests };
}

/** 构造成功响应。 */
function successResponse(body: unknown): HttpResponse {
  return { status: 200, headers: { 'x-request-id': 'req-ok-1' }, body: JSON.stringify(body) };
}

describe('OpenAiCompatibleProvider 请求映射', () => {
  it('组装 URL、鉴权头、模型与生成参数', async () => {
    const { provider, requests } = createProvider(
      successResponse({ choices: [{ finish_reason: 'stop', message: { content: '好的' } }], usage: { prompt_tokens: 3, completion_tokens: 4 } }),
    );
    await provider.call(createInvocation());
    expect(requests).toHaveLength(1);
    const request = requests[0];
    expect(request?.url).toBe('https://provider.test/v1/chat/completions');
    expect(request?.method).toBe('POST');
    expect(request?.headers.authorization).toBe(`Bearer ${TEST_API_KEY}`);
    const body = JSON.parse(request?.body ?? '{}') as Record<string, unknown>;
    expect(body['model']).toBe('deepseek-chat');
    expect(body['temperature']).toBe(0.2);
    expect(body['max_tokens']).toBe(256);
    expect(body['messages']).toEqual([{ role: 'user', content: '你好' }]);
  });

  it('声明工具与 json_object 结构化输出（工具名按 wire 规则规范化）', async () => {
    const { provider, requests } = createProvider(successResponse({ choices: [{ message: { content: '{}' } }] }));
    await provider.call(
      createInvocation({
        tools: [
          {
            name: 'shape.lookup',
            description: '查询基础形状',
            inputSchema: { type: 'object', properties: { category: { type: 'string' } } },
          },
        ],
        responseSchema: { type: 'object', properties: { ok: { type: 'boolean' } } },
      }),
    );
    const body = JSON.parse(requests[0]?.body ?? '{}') as Record<string, unknown>;
    expect(body['tools']).toEqual([
      {
        type: 'function',
        function: {
          name: 'shape_lookup',
          description: '查询基础形状',
          parameters: { type: 'object', properties: { category: { type: 'string' } } },
        },
      },
    ]);
    expect(body['tool_choice']).toBe('auto');
    expect(body['response_format']).toEqual({ type: 'json_object' });
  });

  it('含点工具名映射为 wire 合法名，响应 tool_calls 还原公开名', async () => {
    const { provider, requests } = createProvider(
      successResponse({
        choices: [
          {
            finish_reason: 'tool_calls',
            message: {
              content: '',
              tool_calls: [
                { id: 'call-web', type: 'function', function: { name: 'web_search', arguments: '{"query":"收纳盒"}' } },
              ],
            },
          },
        ],
      }),
    );
    const response = await provider.call(
      createInvocation({
        tools: [
          {
            name: 'web.search',
            description: '联网搜索',
            inputSchema: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] },
          },
        ],
      }),
    );
    const body = JSON.parse(requests[0]?.body ?? '{}') as {
      tools: { function: { name: string } }[];
    };
    const wireNames = body.tools.map((tool) => tool.function.name);
    expect(wireNames).toEqual(['web_search']);
    for (const name of wireNames) {
      // DeepSeek 按 ^[a-zA-Z0-9_-]+$ 校验 function.name；公开契约仍保留 web.search。
      expect(name).toMatch(/^[a-zA-Z0-9_-]+$/u);
    }
    expect(response.toolCalls).toEqual([
      { id: 'call-web', name: 'web.search', argumentsJson: '{"query":"收纳盒"}' },
    ]);
  });

  it('无点工具名原样传输，响应名保持不变', async () => {
    const { provider, requests } = createProvider(
      successResponse({
        choices: [
          {
            finish_reason: 'tool_calls',
            message: {
              content: '',
              tool_calls: [
                { id: 'call-shape', type: 'function', function: { name: 'shape_lookup', arguments: '{}' } },
              ],
            },
          },
        ],
      }),
    );
    const response = await provider.call(
      createInvocation({
        tools: [{ name: 'shape_lookup', description: '查询形状', inputSchema: { type: 'object' } }],
      }),
    );
    const body = JSON.parse(requests[0]?.body ?? '{}') as { tools: { function: { name: string } }[] };
    expect(body.tools[0]?.function.name).toBe('shape_lookup');
    expect(response.toolCalls[0]?.name).toBe('shape_lookup');
  });

  it('冲突的 wire 名按声明顺序消歧，响应仍还原为各自公开名', async () => {
    const { provider, requests } = createProvider(
      successResponse({
        choices: [
          {
            finish_reason: 'tool_calls',
            message: {
              content: '',
              tool_calls: [
                { id: 'call-1', type: 'function', function: { name: 'web_search_2', arguments: '{}' } },
              ],
            },
          },
        ],
      }),
    );
    const response = await provider.call(
      createInvocation({
        tools: [
          { name: 'web.search', description: '联网搜索', inputSchema: { type: 'object' } },
          { name: 'web_search', description: '同名工具', inputSchema: { type: 'object' } },
        ],
      }),
    );
    const body = JSON.parse(requests[0]?.body ?? '{}') as { tools: { function: { name: string } }[] };
    expect(body.tools.map((tool) => tool.function.name)).toEqual(['web_search', 'web_search_2']);
    expect(response.toolCalls[0]?.name).toBe('web_search');
  });

  it('assistant 历史 toolCalls 同步写 wire 名，tool 结果消息保持一致', async () => {
    const { provider, requests } = createProvider(successResponse({ choices: [{ message: { content: 'ok' } }] }));
    const messages: LlmMessage[] = [
      { role: 'user', content: '收纳盒标准尺寸' },
      {
        role: 'assistant',
        content: '',
        toolCalls: [{ id: 'call-web', name: 'web.search', argumentsJson: '{"query":"收纳盒"}' }],
      },
      { role: 'tool', toolCallId: 'call-web', content: '常见尺寸 30×20×15cm' },
    ];
    await provider.call(
      createInvocation({
        messages,
        tools: [{ name: 'web.search', description: '联网搜索', inputSchema: { type: 'object' } }],
      }),
    );
    const body = JSON.parse(requests[0]?.body ?? '{}') as {
      messages: {
        role: string;
        tool_call_id?: string;
        tool_calls?: { id: string; type: string; function: { name: string; arguments: string } }[];
      }[];
    };
    expect(body.messages[1]?.tool_calls).toEqual([
      { id: 'call-web', type: 'function', function: { name: 'web_search', arguments: '{"query":"收纳盒"}' } },
    ]);
    expect(body.messages[2]).toEqual({
      role: 'tool',
      tool_call_id: 'call-web',
      content: '常见尺寸 30×20×15cm',
    });
  });

  it('DeepSeek 风格 function.name 校验：含点工具声明与历史调用不再触发 400', async () => {
    /** 与 DeepSeek 400 相同的校验：所有 function.name 必须匹配 ^[a-zA-Z0-9_-]+$。 */
    const deepSeekStyleTransport = async (request: { body: string }): Promise<HttpResponse> => {
      const body = JSON.parse(request.body) as {
        tools?: { function: { name: string } }[];
        messages?: { tool_calls?: { function: { name: string } }[] }[];
      };
      const names = [
        ...(body.tools ?? []).map((tool) => tool.function.name),
        ...(body.messages ?? []).flatMap((message) =>
          (message.tool_calls ?? []).map((call) => call.function.name),
        ),
      ];
      if (names.some((name) => !/^[a-zA-Z0-9_-]+$/u.test(name))) {
        return {
          status: 400,
          headers: { 'x-request-id': 'req-invalid-tool-name' },
          body: JSON.stringify({
            error: {
              message:
                "Invalid 'tools[0].function.name': string does not match pattern '^[a-zA-Z0-9_-]+$'",
              type: 'invalid_request_error',
              code: 'invalid_request_error',
            },
          }),
        };
      }
      return successResponse({ choices: [{ message: { content: '{"name":"收纳盒"}' } }] });
    };
    const provider = createOpenAiCompatibleProvider({
      providerId: 'deepseek',
      baseUrl: 'https://provider.test/v1',
      apiKey: Secret.fromValue(TEST_API_KEY),
      transport: deepSeekStyleTransport,
    });
    const messages: LlmMessage[] = [
      { role: 'user', content: '识别照片中的收纳盒' },
      {
        role: 'assistant',
        content: '',
        toolCalls: [{ id: 'call-web', name: 'web.search', argumentsJson: '{"query":"收纳盒 尺寸"}' }],
      },
      { role: 'tool', toolCallId: 'call-web', content: '联网搜索不可用（WEB_SEARCH_UNCONFIGURED），已跳过。' },
    ];
    const response = await provider.call(
      createInvocation({
        model: 'deepseek-flash',
        messages,
        tools: [
          {
            name: 'web.search',
            description: '联网搜索公开资料',
            inputSchema: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] },
          },
        ],
      }),
    );
    expect(response.text).toBe('{"name":"收纳盒"}');
  });

  it('映射 assistant 工具调用与 tool 结果消息', async () => {
    const { provider, requests } = createProvider(successResponse({ choices: [{ message: { content: 'ok' } }] }));
    const messages: LlmMessage[] = [
      { role: 'user', content: '查形状' },
      {
        role: 'assistant',
        content: '',
        toolCalls: [{ id: 'call-1', name: 'shape.lookup', argumentsJson: '{"category":"box"}' }],
      },
      { role: 'tool', toolCallId: 'call-1', content: '{"candidates":[]}' },
    ];
    await provider.call(createInvocation({ messages }));
    const body = JSON.parse(requests[0]?.body ?? '{}') as { messages: unknown[] };
    expect(body.messages).toEqual([
      { role: 'user', content: '查形状' },
      {
        role: 'assistant',
        content: null,
        tool_calls: [
          { id: 'call-1', type: 'function', function: { name: 'shape_lookup', arguments: '{"category":"box"}' } },
        ],
      },
      { role: 'tool', tool_call_id: 'call-1', content: '{"candidates":[]}' },
    ]);
  });

  it('图片分片映射为 data URL（视觉能力）', async () => {
    const { provider, requests } = createProvider(
      successResponse({
        choices: [{ message: { content: '看到图片' } }],
        usage: { prompt_tokens: 100, completion_tokens: 10 },
      }),
    );
    const response = await provider.call(
      createInvocation({
        messages: [
          {
            role: 'user',
            content: '识别物品',
            parts: [
              { type: 'text', text: '识别物品' },
              { type: 'image', mediaType: 'image/jpeg', base64: 'AAAA' },
            ],
          },
        ],
      }),
    );
    const body = JSON.parse(requests[0]?.body ?? '{}') as { messages: { content: unknown }[] };
    expect(body.messages[0]?.content).toEqual([
      { type: 'text', text: '识别物品' },
      { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,AAAA' } },
    ]);
    // 图片张数按实际发送分片计量，供 ai_usage.image_count 与成本归因使用。
    expect(response.usage).toEqual({ inputTokens: 100, outputTokens: 10, imageCount: 1 });
  });

  it('parts 只有图片时保留 message.content 作为第一个 text part（五视图评价）', async () => {
    const { provider, requests } = createProvider(
      successResponse({ choices: [{ message: { content: '评价' } }] }),
    );
    const parts = Array.from({ length: 5 }, (_, index) => ({
      type: 'image' as const,
      mediaType: 'image/webp',
      base64: `IMG${String(index)}`,
    }));
    await provider.call(
      createInvocation({
        messages: [{ role: 'user', content: '图序/第一印象/注入防护说明', parts }],
      }),
    );
    const body = JSON.parse(requests[0]?.body ?? '{}') as { messages: { content: { type: string }[] }[] };
    const content = body.messages[0]?.content ?? [];
    expect(content).toHaveLength(6);
    expect(content[0]).toEqual({ type: 'text', text: '图序/第一印象/注入防护说明' });
    expect(content.slice(1).every((part) => part.type === 'image_url')).toBe(true);
  });

  it('解析 JSON id、headersMs 与 reasoning tokens 诊断字段', async () => {
    const { provider } = createProvider({
      status: 200,
      headers: { 'x-request-id': 'header-id' },
      headersMs: 42,
      body: JSON.stringify({
        id: 'body-request-id',
        choices: [{ message: { content: '好' }, finish_reason: 'stop' }],
        usage: {
          prompt_tokens: 3,
          completion_tokens: 4,
          completion_tokens_details: { reasoning_tokens: 2 },
        },
      }),
    });
    const response = await provider.call(createInvocation());
    expect(response.requestId).toBe('body-request-id');
    expect(response.providerRequestId).toBe('body-request-id');
    expect(response.headersMs).toBe(42);
    expect(response.usage.reasoningTokens).toBe(2);
  });
});

describe('OpenAiCompatibleProvider 思考模式', () => {
  it('支持思考协议时发送 reasoning_effort/thinking、省略 temperature，并解析 reasoning_content', async () => {
    const { provider, requests } = createProvider(
      successResponse({
        choices: [
          {
            finish_reason: 'tool_calls',
            message: {
              content: '',
              reasoning_content: '先确认目标物体，再决定工具调用。',
              tool_calls: [
                { id: 'call-docs', type: 'function', function: { name: 'clay_docs_read', arguments: '{}' } },
              ],
            },
          },
        ],
      }),
      { reasoning: true },
    );
    const response = await provider.call(
      createInvocation({
        tools: [{ name: 'clay.docs.read', description: '读取文档', inputSchema: { type: 'object' } }],
        generationParams: {
          temperature: 0.2,
          topP: 0.95,
          maxOutputTokens: 256,
          reasoningEffort: 'max',
          thinkingEnabled: true,
        },
      }),
    );
    const body = JSON.parse(requests[0]?.body ?? '{}') as Record<string, unknown>;
    expect(body['reasoning_effort']).toBe('max');
    expect(body['thinking']).toEqual({ type: 'enabled' });
    // 思考模式不支持 temperature：发送思考参数时请求体省略温度（调用版本仍记录配置意图）。
    expect(body).not.toHaveProperty('temperature');
    expect(body['top_p']).toBe(0.95);
    expect(body['max_tokens']).toBe(256);
    expect(response.reasoningContent).toBe('先确认目标物体，再决定工具调用。');
    expect(response.toolCalls[0]?.name).toBe('clay.docs.read');
  });

  it('不支持思考协议的 Provider 不发送 DeepSeek 专属字段，并保留 temperature、剥离历史思维链', async () => {
    const { provider, requests } = createProvider(
      successResponse({ choices: [{ message: { content: '回退结果' } }] }),
      { reasoning: false },
    );
    const messages: LlmMessage[] = [
      { role: 'user', content: '识别物品' },
      {
        role: 'assistant',
        content: '',
        reasoningContent: '只有 DeepSeek 需要的思维链',
        toolCalls: [{ id: 'call-1', name: 'web.search', argumentsJson: '{"query":"x"}' }],
      },
      { role: 'tool', toolCallId: 'call-1', content: '搜索结果' },
    ];
    await provider.call(
      createInvocation({
        messages,
        tools: [{ name: 'web.search', description: '联网搜索', inputSchema: { type: 'object' } }],
        generationParams: {
          temperature: 0.1,
          maxOutputTokens: 128,
          reasoningEffort: 'max',
          thinkingEnabled: true,
        },
      }),
    );
    const body = JSON.parse(requests[0]?.body ?? '{}') as {
      temperature?: number;
      reasoning_effort?: string;
      thinking?: unknown;
      messages: { reasoning_content?: string }[];
    };
    expect(body.reasoning_effort).toBeUndefined();
    expect(body.thinking).toBeUndefined();
    expect(body.temperature).toBe(0.1);
    expect(body.messages[1]?.reasoning_content).toBeUndefined();
  });

  it('MiMo/未知 Provider 未声明 reasoning 能力时不发送 high 思考参数', async () => {
    const requests: import('./openai-compatible.js').HttpRequest[] = [];
    const provider = createOpenAiCompatibleProvider({
      providerId: 'mimo',
      baseUrl: 'https://mimo.test/v1/',
      apiKey: Secret.fromValue(TEST_API_KEY),
      capabilities: { reasoning: false },
      transport: async (request) => {
        requests.push(request);
        return successResponse({ choices: [{ message: { content: '回退结果' } }] });
      },
    });
    await provider.call(
      createInvocation({
        generationParams: {
          temperature: 0.2,
          maxOutputTokens: 32_768,
          reasoningEffort: 'high',
          thinkingEnabled: true,
        },
      }),
    );
    const body = JSON.parse(requests[0]?.body ?? '{}') as Record<string, unknown>;
    expect(body['reasoning_effort']).toBeUndefined();
    expect(body['thinking']).toBeUndefined();
    // 不具备思考能力时按普通协议保留温度。
    expect(body['temperature']).toBe(0.2);
    expect(body['max_tokens']).toBe(32_768);
  });

  it('支持思考协议时把 assistant 历史 reasoningContent 原样回传（含 tool_calls 回合）', async () => {
    const { provider, requests } = createProvider(
      successResponse({ choices: [{ message: { content: '继续' } }] }),
      { reasoning: true },
    );
    const messages: LlmMessage[] = [
      { role: 'user', content: '创作抽纸盒' },
      {
        role: 'assistant',
        content: '先读文档',
        reasoningContent: '需要先确认语言子集与工具参数。',
      },
      {
        role: 'assistant',
        content: '',
        reasoningContent: '读取完成后提交源码。',
        toolCalls: [{ id: 'call-2', name: 'clay.compile', argumentsJson: '{}' }],
      },
      { role: 'tool', toolCallId: 'call-2', content: '{"ok":true}' },
    ];
    await provider.call(
      createInvocation({
        messages,
        tools: [{ name: 'clay.compile', description: '编译', inputSchema: { type: 'object' } }],
        generationParams: { reasoningEffort: 'high', thinkingEnabled: true },
      }),
    );
    const body = JSON.parse(requests[0]?.body ?? '{}') as {
      messages: { role: string; reasoning_content?: string; tool_calls?: unknown[] }[];
    };
    expect(body.messages[1]?.reasoning_content).toBe('需要先确认语言子集与工具参数。');
    expect(body.messages[2]?.reasoning_content).toBe('读取完成后提交源码。');
    expect(body.messages[2]?.tool_calls).toHaveLength(1);
    expect(body.messages[3]).toEqual({ role: 'tool', tool_call_id: 'call-2', content: '{"ok":true}' });
  });

  it('thinkingEnabled=false 时发送 disabled、不发送 reasoning_effort，且保留 temperature', async () => {
    const { provider, requests } = createProvider(
      successResponse({ choices: [{ message: { content: 'ok' } }] }),
      { reasoning: true },
    );
    await provider.call(
      createInvocation({
        generationParams: { temperature: 0.2, reasoningEffort: 'max', thinkingEnabled: false },
      }),
    );
    const body = JSON.parse(requests[0]?.body ?? '{}') as Record<string, unknown>;
    expect(body['thinking']).toEqual({ type: 'disabled' });
    expect(body['reasoning_effort']).toBeUndefined();
    expect(body['temperature']).toBe(0.2);
  });
});

describe('OpenAiCompatibleProvider 响应解析', () => {
  it('解析文本、工具调用、用量、模型与请求 ID', async () => {
    const { provider } = createProvider(
      successResponse({
        id: 'chatcmpl-1',
        model: 'deepseek-chat-v2',
        choices: [
          {
            finish_reason: 'tool_calls',
            message: {
              content: '',
              tool_calls: [
                { id: 'call-9', type: 'function', function: { name: 'shape.lookup', arguments: '{"category":"box"}' } },
              ],
            },
          },
        ],
        usage: { prompt_tokens: 30, completion_tokens: 12 },
      }),
    );
    const response = await provider.call(createInvocation());
    expect(response.text).toBe('');
    expect(response.toolCalls).toEqual([
      { id: 'call-9', name: 'shape.lookup', argumentsJson: '{"category":"box"}' },
    ]);
    expect(response.finishReason).toBe('tool_calls');
    expect(response.usage).toEqual({ inputTokens: 30, outputTokens: 12, imageCount: 0 });
    expect(response.model).toBe('deepseek-chat-v2');
    expect(response.providerRequestId).toBe('chatcmpl-1');
  });

  it('content_filter 结束原因被识别', async () => {
    const { provider } = createProvider(
      successResponse({ choices: [{ finish_reason: 'content_filter', message: { content: '' } }] }),
    );
    const response = await provider.call(createInvocation());
    expect(response.finishReason).toBe('content_filter');
  });

  it('非法 JSON 响应归类 invalid_response', async () => {
    const { provider } = createProvider({ status: 200, body: 'not-json' });
    await expect(provider.call(createInvocation())).rejects.toMatchObject({
      name: 'ProviderError',
      kind: 'invalid_response',
    });
  });

  it('缺少 choices 归类 invalid_response', async () => {
    const { provider } = createProvider(successResponse({ choices: [] }));
    await expect(provider.call(createInvocation())).rejects.toMatchObject({ kind: 'invalid_response' });
  });
});

describe('OpenAiCompatibleProvider 错误归类与脱敏', () => {
  it('401/403 → auth_error（不可重试）', async () => {
    const { provider } = createProvider({ status: 401, body: '{"error":{"code":"invalid_api_key"}}' });
    await expect(provider.call(createInvocation())).rejects.toMatchObject({
      kind: 'auth_error',
      retryable: false,
      statusCode: 401,
    });
  });

  it('429 → rate_limited（可重试）并解析 Retry-After', async () => {
    const { provider } = createProvider({ status: 429, headers: { 'Retry-After': '3' }, body: '{}' });
    try {
      await provider.call(createInvocation());
      throw new Error('应当抛出 ProviderError');
    } catch (error: unknown) {
      expect(error).toBeInstanceOf(ProviderError);
      const providerError = error as ProviderError;
      expect(providerError.kind).toBe('rate_limited');
      expect(providerError.retryable).toBe(true);
      expect(providerError.retryAfterMs).toBe(3_000);
    }
  });

  it('5xx → server_error（可重试），4xx 参数错误 → client_error（不可重试）', async () => {
    const server = createProvider({ status: 503, body: 'oops' });
    await expect(server.provider.call(createInvocation())).rejects.toMatchObject({
      kind: 'server_error',
      retryable: true,
    });
    const client = createProvider({ status: 400, body: '{"error":{"code":"invalid_request"}}' });
    await expect(client.provider.call(createInvocation())).rejects.toMatchObject({
      kind: 'client_error',
      retryable: false,
    });
  });

  it('内容策略错误体 → refusal（不重试、不触发回退）', async () => {
    const { provider } = createProvider({
      status: 400,
      body: '{"error":{"code":"content_filter","message":"blocked"}}',
    });
    await expect(provider.call(createInvocation())).rejects.toMatchObject({ kind: 'refusal', retryable: false });
  });

  it('传输层异常不透传原始 message（密钥/上游正文不进入错误）', async () => {
    const provider = createOpenAiCompatibleProvider({
      providerId: 'deepseek',
      baseUrl: 'https://provider.test/v1',
      apiKey: Secret.fromValue(TEST_API_KEY),
      transport: async () => {
        throw new Error(`network boom ${TEST_API_KEY} raw upstream body: {"secret":1}`);
      },
    });
    try {
      await provider.call(createInvocation());
      throw new Error('应当抛出 ProviderError');
    } catch (error: unknown) {
      expect(error).toBeInstanceOf(ProviderError);
      const providerError = error as ProviderError;
      expect(providerError.kind).toBe('network');
      expect(providerError.message).not.toContain(TEST_API_KEY);
      expect(JSON.stringify(providerError.message)).not.toContain('upstream body');
    }
  });

  it('取消信号已触发时不发起传输', async () => {
    let transportCalls = 0;
    const provider = createOpenAiCompatibleProvider({
      providerId: 'deepseek',
      baseUrl: 'https://provider.test/v1',
      apiKey: Secret.fromValue(TEST_API_KEY),
      transport: async () => {
        transportCalls += 1;
        return { status: 200, body: '{}' };
      },
    });
    const controller = new AbortController();
    controller.abort();
    await expect(
      provider.call(createInvocation({ signal: controller.signal })),
    ).rejects.toMatchObject({ kind: 'canceled' });
    expect(transportCalls).toBe(0);
  });
});

describe('createFetchTransport', () => {
  it('用 fetch 兼容函数发送请求并归一响应头为小写', async () => {
    const captured: { url: string; init: { method: string; headers: Record<string, string>; body: string } }[] = [];
    const transport = createFetchTransport(async (url, init) => {
      captured.push({ url, init });
      return {
        status: 201,
        headers: { forEach: (callback: (value: string, key: string) => void) => callback('req-1', 'X-Request-Id') },
        text: async () => '{"ok":true}',
      };
    });
    const response = await transport({
      url: 'https://provider.test/v1/chat/completions',
      method: 'POST',
      headers: { authorization: 'Bearer x' },
      body: '{}',
      signal: new AbortController().signal,
    });
    expect(response.status).toBe(201);
    expect(response.body).toBe('{"ok":true}');
    expect(response.headers?.['x-request-id']).toBe('req-1');
    expect(captured[0]?.init.method).toBe('POST');
  });
});
