/**
 * AI Provider 适配器：Harness 网关端口 + 生产装配 + 确定性 Mock（测试/开发无网络）。
 *
 * 职责：把共享 AI 契约的 Provider 端口映射到 Harness `LlmGateway`（复用重试/熔断/计量），
 * 把失败归一为可映射错误分类；`createDefaultAiProvider` 从后端 `AiConfig` 惰性装配生产网关，
 * 缺少配置/非生产环境下显式返回 null（由服务返回 503，不伪造成功）。生产环境禁止 Mock。
 * 运行时 AI 禁用自动 Provider 回退：失败必须显式暴露，不得用另一个 Provider 掩盖。
 *
 * 权威文档：`docs/architecture/backend/ai-integration.md` §8；ADR-126/133；`docs/architecture/backend/ai-usage.md`。
 *
 * 约束：密钥只从配置对象读取，不打印；请求/响应正文不写日志；Mock Provider 只在非生产装配。
 */
import {
  createAiGatewayFromEnv,
  createDefaultWebSearchPort,
  createFetchTransport,
  createSystemClock,
  executeWebSearch,
  renderWebSearchToolResult,
  WEB_SEARCH_TOOL_NAME,
  type LlmGateway,
  type LlmMessage,
  type LlmToolCall,
  type WebSearchPort,
  type WebSearchToolOutput,
} from '@guiwei/harness';

import type { AiConfig } from '../../config.js';
import type { AiProviderFailure, AiProviderPort, AiProviderRequest, AiProviderResult } from './types.js';

/** 运行环境（与 Harness 网关一致）。 */
export type AiRuntimeEnvironment = 'development' | 'test' | 'production';

/** 把 `AiConfig` 映射为 Harness 网关读取的环境变量形态（只读、不落盘、不打印值）。 */
function toGatewayEnv(config: AiConfig): Readonly<Record<string, string | undefined>> {
  return {
    AI_ENABLED: config.enabled ? '1' : '0',
    AI_PROVIDER_PRIMARY: config.providerPrimary,
    AI_PROVIDER_FALLBACK: config.providerFallback,
    AI_BASE_URL: config.baseUrl,
    AI_FALLBACK_BASE_URL: config.fallbackBaseUrl,
    AI_PRIMARY_API_KEY: config.primaryApiKey,
    AI_FALLBACK_API_KEY: config.fallbackApiKey,
    AI_MODEL_CHAT: config.models.chat,
    AI_MODEL_AUTHOR: config.models.author,
    AI_MODEL_VISION: config.models.vision,
  };
}

/** 从失败结果提取分类（Harness 失败对象字段保持防御式读取）。 */
function classifyFailure(result: unknown): AiProviderResult {
  const failure = result as {
    readonly ok?: false;
    readonly failure?: {
      readonly code?: string;
      readonly kind?: string;
      readonly message?: string;
      readonly details?: unknown;
    };
    readonly error?: {
      readonly code?: string;
      readonly kind?: string;
      readonly message?: string;
      readonly details?: unknown;
    };
    readonly latencyMs?: number;
    readonly callVersion?: string | null;
    readonly attempts?: readonly unknown[];
  };
  const detail = failure.failure ?? failure.error;
  const classified = classifyFailureCode(readFailureCode(detail));
  const attempt = readLastAttempt(failure.attempts);
  return {
    ok: false,
    kind: classified,
    message: detail?.message ?? 'AI Provider 调用失败',
    // 网关总耗时是实际值；尝试摘要只在总耗时缺失时兜底（均为毫秒）。
    latencyMs: readFailureLatency(failure.latencyMs, failure.attempts),
    // Provider/模型来自最近一次尝试；未发生尝试时退回失败详情里的 Provider 标识。
    provider: attempt?.providerId ?? readDetailProvider(detail?.details) ?? null,
    model: attempt?.model ?? null,
    callVersion: failure.callVersion ?? null,
  };
}

/** 读取 Harness 失败对象的分类码；兼容历史字段 `kind`。 */
function readFailureCode(detail: unknown): string | null {
  if (typeof detail !== 'object' || detail === null) {
    return null;
  }
  const record = detail as Record<string, unknown>;
  const code = record['code'] ?? record['kind'];
  return typeof code === 'string' ? code : null;
}

/** Harness 统一失败分类码 → 运行时 AI 失败分类。 */
function classifyFailureCode(code: string | null): AiProviderFailure['kind'] {
  switch (code) {
    case 'rate_limited':
      return 'rate_limited';
    case 'schema_invalid':
    case 'provider_refusal':
      return 'invalid_response';
    case 'config_disabled':
      return 'unavailable';
    default:
      return 'provider_error';
  }
}

/** 最近一次尝试摘要（含回退后的实际 Provider/模型）。 */
function readLastAttempt(
  attempts: readonly unknown[] | undefined,
): { readonly providerId: string; readonly model: string } | null {
  if (!Array.isArray(attempts) || attempts.length === 0) {
    return null;
  }
  const last = attempts[attempts.length - 1];
  if (typeof last !== 'object' || last === null) {
    return null;
  }
  const record = last as Record<string, unknown>;
  const providerId = typeof record['providerId'] === 'string' ? record['providerId'] : '';
  const model = typeof record['model'] === 'string' ? record['model'] : '';
  return providerId.length === 0 ? null : { providerId, model };
}

/** 失败耗时：优先网关总耗时，缺失时累加各次尝试。 */
function readFailureLatency(latencyMs: number | undefined, attempts: readonly unknown[] | undefined): number {
  if (typeof latencyMs === 'number' && Number.isFinite(latencyMs) && latencyMs >= 0) {
    return Math.round(latencyMs);
  }
  if (!Array.isArray(attempts)) {
    return 0;
  }
  let total = 0;
  for (const attempt of attempts) {
    if (typeof attempt === 'object' && attempt !== null) {
      const value = (attempt as Record<string, unknown>)['latencyMs'];
      if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
        total += value;
      }
    }
  }
  return Math.round(total);
}

/** 读取失败详情中的 Provider 标识（未发生尝试的快速失败仍可归因）。 */
function readDetailProvider(details: unknown): string | null {
  if (typeof details !== 'object' || details === null) {
    return null;
  }
  const provider = (details as Record<string, unknown>)['provider'];
  return typeof provider === 'string' && provider.length > 0 ? provider : null;
}

/** 运行时 AI 的默认工具循环上限（web.search 只读参考，一轮足够；避免工具风暴）。 */
const MAX_RUNTIME_TOOL_ROUNDS = 1;

/**
 * 工具 handler 异常时回填给模型的结构化消息。
 *
 * @param toolName 工具名（只用于定位，不含参数与内部错误）。
 * @returns JSON 文本；模型可据此换查询或结束，不中断整个工具循环。
 */
function renderToolExecutionError(toolName: string): string {
  return JSON.stringify({
    error: {
      code: 'TOOL_EXECUTION_FAILED',
      message: `工具「${toolName}」执行失败，请更换参数或结束本轮`,
    },
  });
}

/** 运行时 Harness Provider 装配选项。 */
export interface HarnessAiProviderOptions {
  /** 联网搜索端口（ADR-137）；省略时从部署 env 装配（未配置/网络受限则降级跳过）。 */
  readonly webSearch?: WebSearchPort;
}

/**
 * 创建 Harness 网关适配器（含可配置轮次的只读工具循环）。
 *
 * @param gateway 已装配的 Harness LlmGateway（含主/备路由、重试、熔断）。
 * @param options 联网搜索端口（可选）。
 * @returns Provider 端口。
 * @remarks 工具循环默认 1 轮，可由请求 `maxToolRounds` 提高；总调用不超过 `maxToolRounds + 1`。
 * 只有声明在 `tools` 中的工具才允许执行：`web.search` 由内置端口执行，其余工具只执行请求
 * `toolHandlers` 中登记的同名 handler。未知/未声明工具或缺少 handler 的调用不执行、不进入上下文
 * （模型不可越权）；handler 异常返回结构化 tool 消息，不阻塞最终结构化输出。最后一轮模型调用
 * 只接收输出，不再执行工具。
 */
export function createHarnessAiProvider(
  gateway: LlmGateway,
  options: HarnessAiProviderOptions = {},
): AiProviderPort {
  const webSearch = options.webSearch ?? createDefaultWebSearchPort();
  /** 成功结果映射（两处返回共用）。 */
  const toSuccess = (result: {
    readonly response: {
      readonly text: string;
      readonly finishReason?: string;
      readonly usage: { readonly inputTokens: number; readonly outputTokens: number; readonly imageCount: number };
    };
    readonly providerId: string;
    readonly model: string;
    readonly callVersion: string;
    readonly costMicros: number;
    readonly latencyMs: number;
    readonly fallbackUsed: boolean;
  }): AiProviderResult => ({
    ok: true,
    text: result.response.text,
    provider: result.providerId,
    model: result.model,
    callVersion: result.callVersion,
    // 结束原因透传给能力服务：`length` 是「预算截断」的可观测信号，不能只表现为解析失败。
    finishReason: result.response.finishReason ?? 'stop',
    usage: result.response.usage,
    costMicros: result.costMicros,
    latencyMs: result.latencyMs,
    fallbackUsed: result.fallbackUsed,
  });
  return {
    async complete(request: AiProviderRequest): Promise<AiProviderResult> {
      let messages: LlmMessage[] = request.messages.map((message) => ({
        role: message.role,
        content: message.content,
        ...(message.parts === undefined ? {} : { parts: message.parts }),
      }));
      // 工具轮次上限：默认 1 轮（web.search 只读参考），模型建议等能力显式提高；总调用次数
      // 不超过 maxToolRounds + 1（最后一轮只接收最终输出，不再执行工具）。
      const maxToolRounds =
        request.maxToolRounds === undefined
          ? MAX_RUNTIME_TOOL_ROUNDS
          : Math.max(0, Math.trunc(request.maxToolRounds));
      // 只有本次请求声明过的工具才允许执行：模型幻觉出的未声明工具（包括 web.search）
      // 一律不执行、不进入上下文。
      const declaredToolNames = new Set((request.tools ?? []).map((tool) => tool.name));
      for (let round = 0; round <= maxToolRounds; round += 1) {
        const result = await gateway.call({
          capability: request.capability,
          messages,
          tools: request.tools ?? [],
          responseSchema: request.responseSchema,
          promptVersion: request.promptVersion,
          outputSchemaVersion: request.outputSchemaVersion,
          generationParams: request.generationParams,
          runId: `ai.${request.capability}`,
          familyId: request.familyId,
          requireNativeToolUpdate: false,
        });
        if (result.ok === false) {
          return classifyFailure(result);
        }
        const toolCalls = result.response.toolCalls;
        if (toolCalls.length === 0 || round === maxToolRounds) {
          return toSuccess(result);
        }
        const toolMessages: LlmMessage[] = [];
        // 只把真正执行过的调用回填给模型：未知工具/无 handler 的调用不执行，也不进入
        // assistant 的 tool_calls，避免后续轮次出现没有对应 tool 消息的悬空调用。
        const executedCalls: LlmToolCall[] = [];
        for (const call of toolCalls) {
          if (!declaredToolNames.has(call.name)) {
            continue;
          }
          if (call.name === WEB_SEARCH_TOOL_NAME) {
            let output: WebSearchToolOutput;
            try {
              const args: unknown = JSON.parse(call.argumentsJson);
              output = await executeWebSearch(webSearch, args);
            } catch {
              output = {
                query: '',
                summary: '',
                citations: [],
                degraded: true,
                reason: 'WEB_SEARCH_INVALID_ARGUMENTS',
              };
            }
            executedCalls.push(call);
            toolMessages.push({
              role: 'tool',
              toolCallId: call.id,
              content: renderWebSearchToolResult(output),
            });
            continue;
          }
          const handler = request.toolHandlers?.[call.name];
          if (typeof handler !== 'function') {
            continue;
          }
          let content: string;
          try {
            content = await handler(call.argumentsJson);
          } catch {
            // handler 异常不泄露内部错误与参数；模型看到结构化错误后可换查询或结束。
            content = renderToolExecutionError(call.name);
          }
          executedCalls.push(call);
          toolMessages.push({ role: 'tool', toolCallId: call.id, content });
        }
        if (toolMessages.length === 0) {
          return toSuccess(result);
        }
        messages = [
          ...messages,
          {
            role: 'assistant',
            content: result.response.text,
            toolCalls: executedCalls,
            // 思考模式 + tools 的后续轮次必须回传思维链；运行时 AI 当前不启用思考参数，保留契约一致性。
            ...(result.response.reasoningContent === undefined
              ? {}
              : { reasoningContent: result.response.reasoningContent }),
          },
          ...toolMessages,
        ];
      }
      return {
        ok: false,
        kind: 'invalid_response',
        message: 'AI 工具轮次超限',
        latencyMs: 0,
        provider: null,
        model: null,
        callVersion: null,
      };
    },
  };
}

/**
 * 从部署配置装配默认 Provider。
 *
 * @param config AI 配置。
 * @param environment 运行环境；生产禁止 Mock。
 * @returns Provider 端口；AI 关闭或配置不完整时返回 null（调用方返回明确 503，不降级）。
 */
export function createDefaultAiProvider(
  config: AiConfig,
  environment: AiRuntimeEnvironment,
  options: HarnessAiProviderOptions = {},
): AiProviderPort | null {
  if (!config.enabled) {
    return null;
  }
  try {
    const gateway = createAiGatewayFromEnv({
      env: toGatewayEnv(config),
      primaryTransport: createFetchTransport(globalThis.fetch),
      clock: createSystemClock(),
      environment,
      chatPricing: config.prices,
      visionPricing: config.prices,
      // 运行时 AI 禁止自动 Provider 回退：失败必须显式返回 Problem，不得用另一个 Provider
      // 掩盖失败。未来启用需用户明确批准 + 更新 AI 结果契约/ADR，并在日志标注实际 Provider。
      disableFallback: true,
    });
    return gateway === null ? null : createHarnessAiProvider(gateway, options);
  } catch {
    // 配置不完整/非法：返回 null 由端点显式降级（不打印配置值）。
    return null;
  }
}

/** Mock Provider 选项。 */
export interface MockAiProviderOptions {
  /** 强制失败（测试失败分支）。 */
  readonly failWith?: 'provider_error' | 'rate_limited';
  /** 输出非法 JSON（测试输出校验失败分支）。 */
  readonly invalidOutput?: boolean;
}

/**
 * 创建确定性 Mock Provider（仅测试/开发；生产装配路径不会使用）。
 *
 * @param options 失败/非法输出注入。
 * @returns Provider 端口。
 */
export function createMockAiProvider(options: MockAiProviderOptions = {}): AiProviderPort {
  return {
    async complete(request: AiProviderRequest): Promise<AiProviderResult> {
      if (options.failWith !== undefined) {
        return {
          ok: false,
          kind: options.failWith,
          message: '模拟 Provider 失败',
          latencyMs: 3,
          provider: 'mock',
          model: 'mock-model',
          callVersion: 'cv1:mock',
        };
      }
      if (options.invalidOutput === true) {
        return {
          ok: true,
          text: '{invalid json',
          provider: 'mock',
          model: 'mock-model',
          callVersion: 'cv1:mock',
          finishReason: 'stop',
          usage: { inputTokens: 5, outputTokens: 3, imageCount: 0 },
          costMicros: 0,
          latencyMs: 2,
          fallbackUsed: false,
        };
      }
      let text: string;
      if (request.capability === 'add_item') {
        text = JSON.stringify({
          name: '测试收纳盒',
          category: '收纳',
          color: '米白',
          sizeCm: [30, 20, 15],
          specs: [{ label: '材质', value: 'PP' }],
          packaging: null,
          tags: ['收纳', '测试'],
          confidence: 0.92,
          locationSuggestion: null,
          warnings: [],
        });
      } else if (request.capability === 'find.parse') {
        text = JSON.stringify({
          intent: '查找物品',
          keywords: ['充电线'],
          filters: {},
          confidence: 0.88,
        });
      } else {
        text = '在客厅电视柜第二层找到「充电线」。';
      }
      return {
        ok: true,
        text,
        provider: 'mock',
        model: 'mock-model',
        callVersion: 'cv1:mock/mock-model#p=v1#s=v1',
        finishReason: 'stop',
        usage: { inputTokens: 20, outputTokens: 15, imageCount: request.capability === 'add_item' ? 1 : 0 },
        costMicros: 0,
        latencyMs: 5,
        fallbackUsed: false,
      };
    },
  };
}
