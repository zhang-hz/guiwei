/**
 * 作者模型回合端口测试：只声明 5 工具、一次网关调用、分阶段思考策略、失败/截断不伪造。
 *
 * 覆盖：规划轮与工具结果后调用均 `reasoning_effort=max` 且 thinking 保持开启；
 * 调用版本的生成参数（`e=`/`th=`）与 `ai_usage` 可区分轮次；截断错误保留阶段/强度证据；
 * 依赖覆盖与无网关显式失败。全部使用 Mock Provider/假网关，不访问网络。
 */
import { describe, expect, it } from 'vitest';

import {
  createProviderGateway,
  FixedClock,
  MemoryUsageSink,
  MockProvider,
  type LlmCallRequest,
  type LlmCallResult,
  type LlmGateway,
} from '@guiwei/harness';

import { createClayAuthorModelPort } from './author-model-port.js';
import { CLAY_AUTHOR_SYSTEM_PROMPT, CLAY_AUTHOR_USER_PROMPT_TEMPLATE } from './authoring/profile.js';
import { CLAY_AUTHOR_TOOL_NAMES } from './authoring/tool-schemas.js';
import type { ClayModelTurnRequest } from './authoring/run-types.js';

/** 工具声明。 */
const TOOLS = CLAY_AUTHOR_TOOL_NAMES.map((name) => ({
  name,
  description: name,
  inputSchema: { type: 'object', additionalProperties: false, properties: {} } as const,
}));

/** turn 请求（phase 决定端口选择的思考强度）。 */
function turnRequest(phase: ClayModelTurnRequest['phase'] = 'plan'): ClayModelTurnRequest {
  const transcript: ClayModelTurnRequest['transcript'][number][] = [
    { role: 'system', content: CLAY_AUTHOR_SYSTEM_PROMPT },
    { role: 'user', content: CLAY_AUTHOR_USER_PROMPT_TEMPLATE.replaceAll('{{entryId}}', 'model-1') },
  ];
  if (phase === 'tool') {
    transcript.push(
      { role: 'assistant', content: '', toolCalls: [{ id: 'call-docs', name: 'clay.docs.read', argumentsJson: '{}' }] },
      { role: 'tool', content: '{"ok":true}', toolCallId: 'call-docs' },
    );
  }
  return {
    transcript,
    round: phase === 'plan' ? 1 : 2,
    phase,
    tools: TOOLS,
  };
}

/** 成功网关。 */
function gatewayWith(result: LlmCallResult): LlmGateway & { readonly requests: LlmCallRequest[] } {
  const requests: LlmCallRequest[] = [];
  return {
    requests,
    async call(request) {
      requests.push(request);
      return result;
    },
  };
}

/** 成功响应。 */
function successResult(finishReason: 'stop' | 'tool_calls' | 'length' = 'tool_calls'): LlmCallResult {
  return {
    ok: true,
    callVersion: 'cv1:test/model#p=clay-author/18#s=clay-author-tools/1#g=m=384000,t=0.2',
    providerId: 'test',
    model: 'test-model',
    fallbackUsed: false,
    costMicros: 12,
    latencyMs: 5,
    attempts: [],
    response: {
      text: '',
      toolCalls: [
        { id: 'call-1', name: 'clay.docs.read', argumentsJson: '{}' },
        { id: 'call-2', name: 'clay.source.read', argumentsJson: '{}' },
      ],
      finishReason,
      usage: { inputTokens: 100, outputTokens: 20, imageCount: 0 },
      model: 'test-model',
      ...(finishReason === 'tool_calls' ? { reasoningContent: '先读文档再决定源码结构。' } : {}),
    },
  };
}

/**
 * 真实网关 + Mock Provider：记录 ProviderInvocation 与 `ai_usage`（每次尝试一行）。
 *
 * @returns 网关、Mock Provider 与用量记录端口。
 */
function auditedGateway(): {
  readonly gateway: LlmGateway;
  readonly provider: MockProvider;
  readonly usageSink: MemoryUsageSink;
} {
  const provider = new MockProvider({
    id: 'mock',
    capabilities: { reasoning: true },
    steps: [{ text: '已读取文档' }, { text: '已提交源码' }],
  });
  const usageSink = new MemoryUsageSink();
  const gateway = createProviderGateway({
    environment: 'test',
    providers: [provider],
    endpoints: [
      {
        id: 'mock:author',
        providerId: 'mock',
        model: 'deepseek-flash',
        pricing: { inputMicrosPerMillionTokens: 0, outputMicrosPerMillionTokens: 0, imageMicrosPerImage: 0 },
      },
    ],
    routes: [{ capability: 'model.author', primaryEndpointId: 'mock:author', fallbackEndpointId: null }],
    clock: new FixedClock(),
    usageSink,
    retry: { maxAttemptsPerEndpoint: 1, baseDelayMs: 0, maxDelayMs: 0 },
  });
  return { gateway, provider, usageSink };
}

describe('作者模型回合端口', () => {
  it('只声明 4 个作者工具并原样返回工具调用/用量', async () => {
    const gateway = gatewayWith(successResult());
    const port = createClayAuthorModelPort({ gateway, runId: 'run-1', familyId: 'fam-1' });
    const turn = await port.turn(turnRequest());
    expect(turn.toolCalls.map((call) => call.name)).toEqual(['clay.docs.read', 'clay.source.read']);
    expect(turn.usage).toEqual({ inputTokens: 100, outputTokens: 20, costMicros: 12 });
    expect(turn.reasoningContent).toBe('先读文档再决定源码结构。');
    expect(gateway.requests).toHaveLength(1);
    const request = gateway.requests[0];
    expect(request?.capability).toBe('model.author');
    expect(request?.tools.map((tool) => tool.name)).toEqual([...CLAY_AUTHOR_TOOL_NAMES]);
    expect(request?.responseSchema).toBeNull();
    expect(request?.requireNativeToolUpdate).toBe(false);
    // 作者版本含 `/`，必须原样进入网关请求（callVersion 序列化不 sanitize）。
    expect(request?.promptVersion).toBe('clay-author/18');
    expect(request?.outputSchemaVersion).toBe('clay-author-tools/1');
    expect(request?.callTimeoutMs).toBe(600_000);
    // 规划轮用 max 且显式开启思考模式；Provider 不支持时由适配器按能力丢弃。
    expect(request?.generationParams).toEqual({
      temperature: 0.2,
      maxOutputTokens: 384_000,
      topP: 0.95,
      reasoningEffort: 'max',
      thinkingEnabled: true,
    });
    const system = request?.messages[0]?.content ?? '';
    expect(system).not.toContain('baselineSource');
    expect(system).not.toContain('@clay-meta');
  });

  it('工具结果后的调用仍为 max，thinking 保持开启（Provider 请求与 ai_usage 均记录实际强度）', async () => {
    const { gateway, provider, usageSink } = auditedGateway();
    const port = createClayAuthorModelPort({ gateway, runId: 'run-1', familyId: null });
    await port.turn(turnRequest('plan'));
    await port.turn(turnRequest('tool'));

    // Mock Provider 边界：两次请求的实参都携带 max，且都显式开启 thinking。
    expect(provider.invocations).toHaveLength(2);
    expect(provider.invocations[0]?.generationParams).toMatchObject({
      reasoningEffort: 'max',
      thinkingEnabled: true,
      maxOutputTokens: 384_000,
    });
    expect(provider.invocations[1]?.generationParams).toMatchObject({
      reasoningEffort: 'max',
      thinkingEnabled: true,
      maxOutputTokens: 384_000,
    });

    // ai_usage 每次尝试一行：两行均为 `e=max`/`m=384000`/`th=1`，轮次由日志 phase 区分。
    const versions = usageSink.all().map((record) => record.callVersion);
    expect(versions).toEqual([
      'cv1:mock/deepseek-flash#p=clay-author/18#s=clay-author-tools/1#g=e=max,m=384000,p=0.95,t=0.2,th=1',
      'cv1:mock/deepseek-flash#p=clay-author/18#s=clay-author-tools/1#g=e=max,m=384000,p=0.95,t=0.2,th=1',
    ]);
  });

  it('思考强度/输出上限可由依赖覆盖（部署 env 覆盖入口），默认 plan/tool 均为 max', async () => {
    const gateway = gatewayWith(successResult());
    const port = createClayAuthorModelPort({
      gateway,
      runId: 'run-1',
      familyId: null,
      planReasoningEffort: 'low',
      toolReasoningEffort: 'high',
      maxOutputTokens: 16_384,
    });
    await port.turn(turnRequest('plan'));
    await port.turn(turnRequest('tool'));
    expect(gateway.requests[0]?.generationParams.reasoningEffort).toBe('low');
    expect(gateway.requests[1]?.generationParams.reasoningEffort).toBe('high');
    expect(gateway.requests[0]?.generationParams.thinkingEnabled).toBe(true);
    expect(gateway.requests[1]?.generationParams.thinkingEnabled).toBe(true);
    expect(gateway.requests[0]?.generationParams.maxOutputTokens).toBe(16_384);
    expect(gateway.requests[1]?.generationParams.maxOutputTokens).toBe(16_384);
  });

  it('网关失败/截断返回结构化错误，不自动重试或伪造成功', async () => {
    const failure: LlmCallResult = {
      ok: false,
      failure: { code: 'provider_timeout', message: '超时', retryable: true },
      callVersion: null,
      latencyMs: 120_000,
      attempts: [],
    };
    const port = createClayAuthorModelPort({
      gateway: gatewayWith(failure),
      runId: 'run-1',
      familyId: null,
    });
    await expect(port.turn(turnRequest())).rejects.toMatchObject({
      code: 'MODEL_GENERATION_FAILED',
      retryable: true,
    });

    const truncated = createClayAuthorModelPort({
      gateway: gatewayWith(successResult('length')),
      runId: 'run-1',
      familyId: null,
      maxOutputTokens: 384_000,
    });
    await expect(truncated.turn(turnRequest('tool'))).rejects.toMatchObject({
      code: 'AUTHOR_OUTPUT_TRUNCATED',
      retryable: false,
      message: expect.stringContaining('output=20/384000'),
      details: expect.objectContaining({
        failureReason: 'AUTHOR_OUTPUT_TRUNCATED',
        finishReason: 'length',
        phase: 'tool',
        reasoningEffort: 'max',
        maxOutputTokens: 384_000,
        outputTokens: 20,
        attemptCount: 0,
        callVersion: 'cv1:test/model#p=clay-author/18#s=clay-author-tools/1#g=m=384000,t=0.2',
      }),
    });
  });

  it('无网关显式失败（不降级）', async () => {
    const port = createClayAuthorModelPort({ gateway: null, runId: 'run-1', familyId: null });
    await expect(port.turn(turnRequest())).rejects.toMatchObject({
      code: 'MODEL_GENERATION_FAILED',
      retryable: false,
    });
  });
});
