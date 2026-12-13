/**
 * Harness 单元测试夹具：确定性时钟/ID、内存端口、Mock Provider 与测试用工具。
 *
 * 职责：为内核测试提供一套「无网络、无数据库、可断言」的装配入口，覆盖运行时的完整链路
 * （注册表 → 网关 → 模型循环 → 工具 → 结果栈 → 摘要存储）。
 *
 * 权威文档：`docs/architecture/backend/testing-and-quality.md` §3（L1 纯函数与模块单测）、
 * §4「Mock 等价」（Mock 数据与真实契约使用同一 schema）。
 *
 * 约束：不得读取环境变量或仓库外文件；不得发起真实网络请求；测试并发保持保守。
 *
 * 维护归属：AI Harness 与网关（backend-platform）。
 */
import type { JsonSchema, JsonValue } from '../../schema/json-schema.js';
import type {
  ToolDefinition,
  ToolExecutionContext,
  ToolNamespace,
  ToolRetention,
  ToolSideEffect,
} from '../../contracts/tool.js';
import type { ProfileDefinition, SkillDefinition } from '../../contracts/profile.js';
import { DEFAULT_PRODUCTION_BUDGET, DEFAULT_RUNTIME_BUDGET } from '../../contracts/profile.js';
import type { PromptBinding } from '../../contracts/profile.js';
import type { ModelPricing } from '../../contracts/call.js';
import type { CapabilityRoute, CircuitBreakerPolicy, LlmProvider, ProviderEndpoint, RetryPolicy } from '../../providers/contracts.js';
import { createProviderGateway, ProviderGateway } from '../../providers/gateway.js';
import { MockProvider } from '../../providers/mock.js';
import type { MockProviderStep } from '../../providers/mock.js';
import { ManualKillSwitch, MemoryArtifactStore, MemoryRunStore, MemoryUsageSink, FixedClock, SequenceIdGenerator } from '../../store/memory.js';
import type { MemoryStores } from '../../store/memory.js';
import { ToolRegistry } from '../../tools/tool-registry.js';
import { ProfileRegistry } from '../../profiles/profile-registry.js';
import { RunEngine } from '../../run/engine.js';
import type { RunEngineOptions, StartRunRequest } from '../../run/engine.js';
import type { HarnessHost } from '../../contracts/tool.js';
import type { AiCapability } from '@guiwei/shared';

/** 测试默认单价：让 token 成本可手算断言。 */
export const TEST_PRICING: ModelPricing = Object.freeze({
  inputMicrosPerMillionTokens: 1_000_000,
  outputMicrosPerMillionTokens: 2_000_000,
  imageMicrosPerImage: 5_000,
});

/** 等待指定毫秒。 */
export function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

/** 测试工具选项。 */
export interface TestToolOptions {
  /** 工具名（默认 `family.lexicon`）。 */
  readonly name?: string;
  /** 命名空间（默认 `shared.read`）。 */
  readonly namespace?: ToolNamespace;
  /** 副作用等级（默认 `read`）。 */
  readonly sideEffect?: ToolSideEffect;
  /** retention（默认 `headTail` 20/10）。 */
  readonly retention?: ToolRetention;
  /** 超时毫秒（默认 1000）。 */
  readonly timeoutMs?: number;
  /** 输入 schema（默认接受任意对象）。 */
  readonly inputSchema?: JsonSchema;
  /** 输出 schema（默认接受任意对象）。 */
  readonly outputSchema?: JsonSchema;
  /** 固定 canonical value；默认 `{value: 'ok'}`。 */
  readonly outputValue?: JsonValue;
  /** 自定义执行函数；优先于 `outputValue`/`delayMs`/`throwError`。 */
  readonly execute?: (args: JsonValue, context: ToolExecutionContext) => Promise<JsonValue>;
  /** 执行延迟；用于串行与超时测试。 */
  readonly delayMs?: number;
  /** 执行时抛出的错误；用于重试测试。 */
  readonly throwError?: string;
  /** 大体积 render 内容长度；用于 retention 剪枝测试。 */
  readonly renderPadding?: number;
}

/** 可观察调用记录。 */
export interface TestToolCall {
  readonly args: JsonValue;
  readonly callId: string;
  readonly runKind: HarnessHost;
  readonly scopeKind: 'family' | 'system';
}

/** 构造测试工具。 */
export function createTestTool(options: TestToolOptions = {}): ToolDefinition & { readonly calls: TestToolCall[] } {
  const calls: TestToolCall[] = [];
  const name = options.name ?? 'family.lexicon';
  const inputSchema = options.inputSchema ?? {
    type: 'object',
    properties: { q: { type: 'string' } },
    additionalProperties: true,
  };
  const outputSchema = options.outputSchema ?? { type: 'object', additionalProperties: true };
  return {
    name,
    namespace: options.namespace ?? 'shared.read',
    description: `测试工具 ${name}：只读、确定性、无网络。`,
    inputSchema,
    outputSchema,
    sideEffect: options.sideEffect ?? 'read',
    timeoutMs: options.timeoutMs ?? 1_000,
    retention: options.retention ?? { mode: 'headTail', headChars: 20, tailChars: 10 },
    async execute(args, context): Promise<JsonValue> {
      calls.push({ args, callId: context.callId, runKind: context.runKind, scopeKind: context.scope.kind });
      if (options.throwError !== undefined) {
        throw new Error(options.throwError);
      }
      if (options.delayMs !== undefined && options.delayMs > 0) {
        await delay(options.delayMs);
      }
      return options.execute === undefined
        ? (options.outputValue ?? { value: 'ok' })
        : options.execute(args, context);
    },
    render(_args, value): string {
      const body = JSON.stringify(value);
      if (options.renderPadding === undefined || options.renderPadding <= body.length) {
        return body;
      }
      return body + 'x'.repeat(options.renderPadding - body.length);
    },
    presentationMeta(_args, value): JsonValue {
      return { tool: name, size: JSON.stringify(value).length };
    },
    calls,
  };
}

/** 构造测试 Profile。 */
export function createTestProfile(overrides: Partial<ProfileDefinition> = {}): ProfileDefinition {
  const host: HarnessHost = overrides.host ?? 'runtime';
  return {
    id: overrides.id ?? 'ai.add_item',
    version: overrides.version ?? '1',
    capability: (overrides.capability ?? 'add_item') as AiCapability,
    host,
    description: overrides.description ?? '测试用 Profile：验证 Harness 内核行为。',
    tools: overrides.tools ?? ['family.lexicon'],
    deferredSkills: overrides.deferredSkills ?? [],
    budget: overrides.budget ?? (host === 'runtime' ? DEFAULT_RUNTIME_BUDGET : DEFAULT_PRODUCTION_BUDGET),
    toolRetryAttempts: overrides.toolRetryAttempts ?? 0,
    modelTimeoutMs: overrides.modelTimeoutMs ?? 1_000,
    gate: overrides.gate ?? null,
    requiresNativeToolUpdate: overrides.requiresNativeToolUpdate ?? false,
  };
}

/** 构造测试 Skill。 */
export function createTestSkill(overrides: Partial<SkillDefinition> = {}): SkillDefinition {
  return {
    id: overrides.id ?? 'model.shape-gap',
    version: overrides.version ?? '1',
    host: 'production',
    description: overrides.description ?? '测试 Skill：延迟工具包。',
    tools: overrides.tools ?? ['shape.gap.report'],
    requiresNativeToolUpdate: overrides.requiresNativeToolUpdate ?? false,
  };
}

/** 测试 Harness 装配选项。 */
export interface TestHarnessOptions {
  /** 先注册的工具；默认注册一个 `family.lexicon`。 */
  readonly tools?: readonly ToolDefinition[];
  /** 注册的 Profile；省略时注册 {@link createTestProfile} 默认值。 */
  readonly profile?: ProfileDefinition;
  /** 注册的 Skill。 */
  readonly skills?: readonly SkillDefinition[];
  /** 主 Mock Provider 脚本。 */
  readonly mockSteps?: readonly MockProviderStep[];
  /** 主 Mock Provider 默认延迟。 */
  readonly mockDelayMs?: number;
  /** 主 Mock Provider 能力覆盖。 */
  readonly primaryCapabilities?: { vision?: boolean; nativeToolUpdate?: boolean };
  /** 回退 Mock Provider 脚本；配置后启用主/备路由。 */
  readonly fallbackMockSteps?: readonly MockProviderStep[];
  /** 回退 Mock Provider 能力覆盖。 */
  readonly fallbackCapabilities?: { vision?: boolean; nativeToolUpdate?: boolean };
  /** 重试策略。 */
  readonly retry?: RetryPolicy;
  /** 熔断策略。 */
  readonly breaker?: CircuitBreakerPolicy;
  /** 网关默认调用超时。 */
  readonly defaultCallTimeoutMs?: number;
  /** 单价；默认 {@link TEST_PRICING}。 */
  readonly pricing?: ModelPricing;
  /** 速率限制端口。 */
  readonly rateLimiter?: import('../../contracts/ports.js').RateLimiter;
  /** kill switch。 */
  readonly killSwitch?: ManualKillSwitch;
  /** 生产执行切片默认回合上限。 */
  readonly executionTurnLimit?: number;
  /** 时钟起始时刻。 */
  readonly clockStartIso?: string;
}

/** 测试 Harness 句柄。 */
export interface TestHarness {
  /** 工具注册表。 */
  readonly tools: ToolRegistry;
  /** Profile 注册表。 */
  readonly profiles: ProfileRegistry;
  /** 主 Provider。 */
  readonly mock: MockProvider;
  /** 回退 Provider（如配置）。 */
  readonly fallbackMock: MockProvider | null;
  /** Provider 网关。 */
  readonly gateway: ProviderGateway;
  /** 引擎。 */
  readonly engine: RunEngine;
  /** 内存端口。 */
  readonly stores: MemoryStores;
  /** 固定时钟。 */
  readonly clock: FixedClock;
  /** 产物存储。 */
  readonly artifacts: MemoryArtifactStore;
  /** Run 存储。 */
  readonly runStore: MemoryRunStore;
  /** 用量记录。 */
  readonly usageSink: MemoryUsageSink;
  /** 引擎构造参数（便于单独构造执行器）。 */
  readonly engineOptions: RunEngineOptions;
}

/** 构造一套测试 Harness（无网络、无数据库）。 */
export function createTestHarness(options: TestHarnessOptions = {}): TestHarness {
  const clock = new FixedClock(options.clockStartIso ?? '2026-01-01T00:00:00.000Z');
  const ids = new SequenceIdGenerator('run_');
  const runStore = new MemoryRunStore();
  const artifacts = new MemoryArtifactStore(new SequenceIdGenerator('artifact_'));
  const usageSink = new MemoryUsageSink();
  const stores: MemoryStores = { runStore, artifacts, usageSink };
  const tools = new ToolRegistry(artifacts);
  for (const tool of options.tools ?? [createTestTool()]) {
    tools.register(tool);
  }
  const profiles = new ProfileRegistry(tools);
  for (const skill of options.skills ?? []) {
    profiles.registerSkill(skill);
  }
  profiles.registerProfile(options.profile ?? createTestProfile());
  profiles.assertReady();
  const mock = new MockProvider({
    id: 'mock',
    ...(options.primaryCapabilities === undefined ? {} : { capabilities: options.primaryCapabilities }),
    steps: options.mockSteps ?? [{ text: 'ok' }],
    ...(options.mockDelayMs === undefined ? {} : { defaultDelayMs: options.mockDelayMs }),
  });
  const providers: LlmProvider[] = [mock];
  const endpoints: ProviderEndpoint[] = [
    { id: 'primary:chat', providerId: 'mock', model: 'mock-chat', pricing: options.pricing ?? TEST_PRICING },
  ];
  const profile = options.profile ?? createTestProfile();
  const routes: CapabilityRoute[] = [
    {
      capability: profile.capability,
      primaryEndpointId: 'primary:chat',
      fallbackEndpointId: options.fallbackMockSteps === undefined ? null : 'fallback:chat',
    },
  ];
  let fallbackMock: MockProvider | null = null;
  if (options.fallbackMockSteps !== undefined) {
    fallbackMock = new MockProvider({
      id: 'fallback-mock',
      ...(options.fallbackCapabilities === undefined ? {} : { capabilities: options.fallbackCapabilities }),
      steps: options.fallbackMockSteps,
    });
    providers.push(fallbackMock);
    endpoints.push({ id: 'fallback:chat', providerId: 'fallback-mock', model: 'fallback-chat', pricing: options.pricing ?? TEST_PRICING });
  }
  const gateway = createProviderGateway({
    environment: 'test',
    providers,
    endpoints,
    routes,
    clock,
    usageSink,
    ...(options.retry === undefined ? {} : { retry: options.retry }),
    ...(options.breaker === undefined ? {} : { breaker: options.breaker }),
    ...(options.defaultCallTimeoutMs === undefined ? {} : { defaultCallTimeoutMs: options.defaultCallTimeoutMs }),
    ...(options.rateLimiter === undefined ? {} : { rateLimiter: options.rateLimiter }),
    ...(options.killSwitch === undefined ? {} : { killSwitch: options.killSwitch }),
  });
  const engineOptions: RunEngineOptions = {
    tools,
    profiles,
    gateway,
    store: runStore,
    artifacts,
    clock,
    ids,
    ...(options.executionTurnLimit === undefined ? {} : { executionTurnLimit: options.executionTurnLimit }),
  };
  return {
    tools,
    profiles,
    mock,
    fallbackMock,
    gateway,
    engine: new RunEngine(engineOptions),
    stores,
    clock,
    artifacts,
    runStore,
    usageSink,
    engineOptions,
  };
}

/** 默认 Prompt 绑定。 */
export const TEST_PROMPT_BINDING: PromptBinding = Object.freeze({
  promptVersion: 'prompt-v1',
  outputSchemaVersion: 'schema-v1',
  generationParams: { temperature: 0.2, maxOutputTokens: 512 },
});

/**
 * 构造运行时 Run 请求。
 *
 * @param profileId Profile ID。
 * @param overrides 覆盖字段。
 * @returns 可直接传给 RunEngine 的请求。
 */
export function createRuntimeRequest(
  profileId: string,
  overrides: Partial<StartRunRequest> = {},
): StartRunRequest {
  return {
    profileId,
    scope: { kind: 'family', familyId: 'fam-1' },
    messages: [
      { role: 'system', content: '你是家庭收纳助手。' },
      { role: 'user', content: '帮我把这盒药归类。' },
    ],
    promptBinding: TEST_PROMPT_BINDING,
    ...overrides,
  };
}

/** 构造生产 Run 请求。 */
export function createProductionRequest(
  profileId: string,
  overrides: Partial<StartRunRequest> = {},
): StartRunRequest {
  return createRuntimeRequest(profileId, overrides);
}

/** 构造脚本化 HTTP 传输：记录请求并返回预设响应。 */
export interface ScriptedTransport {
  (request: import('../../providers/openai-compatible.js').HttpRequest): Promise<import('../../providers/openai-compatible.js').HttpResponse>;
}

/** 创建记录请求的传输函数。 */
export function createRecordingTransport(
  handler: (request: import('../../providers/openai-compatible.js').HttpRequest) => import('../../providers/openai-compatible.js').HttpResponse,
): { transport: ScriptedTransport; requests: import('../../providers/openai-compatible.js').HttpRequest[] } {
  const requests: import('../../providers/openai-compatible.js').HttpRequest[] = [];
  return {
    transport: async (request) => {
      requests.push(request);
      return handler(request);
    },
    requests,
  };
}

/** 构造 OpenAI 兼容成功响应体。 */
export function chatCompletionBody(options: {
  readonly content?: string;
  readonly toolCalls?: readonly { name: string; arguments: string; id?: string }[];
  readonly finishReason?: string;
  readonly usage?: { prompt_tokens?: number; completion_tokens?: number };
  readonly model?: string;
}): string {
  return JSON.stringify({
    id: 'chatcmpl-test',
    model: options.model ?? 'mock-chat',
    choices: [
      {
        finish_reason: options.finishReason ?? (options.toolCalls === undefined || options.toolCalls.length === 0 ? 'stop' : 'tool_calls'),
        message: {
          role: 'assistant',
          content: options.content ?? '',
          ...(options.toolCalls === undefined
            ? {}
            : {
                tool_calls: options.toolCalls.map((call, index) => ({
                  id: call.id ?? `call-${String(index)}`,
                  type: 'function',
                  function: { name: call.name, arguments: call.arguments },
                })),
              }),
        },
      },
    ],
    usage: {
      prompt_tokens: options.usage?.prompt_tokens ?? 12,
      completion_tokens: options.usage?.completion_tokens ?? 7,
    },
  });
}

/** 断言辅助：读取 `runs` 更新历史中的最后状态。 */
export function lastRunStatus(store: MemoryRunStore, runId: string): string | undefined {
  const history = store.getPatchHistory(runId);
  return history.length === 0 ? undefined : history[history.length - 1]?.status;
}
