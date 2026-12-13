/**
 * `ClayAuthorModelPort` 生产实现：Harness `LlmGateway` → 一次作者模型回合。
 *
 * 职责：把六阶段运行流程的会话与 5 个工具声明转发给网关（`model.author`），返回文本与
 * 工具调用提议；工具执行、预算、阶段推进与检查点由运行流程负责。本模块不执行工具、
 * 不解析源码、不在本地重试或伪造工具结果。
 *
 * 约束：
 * - 只走 `model.author` 纯文本 + 原生工具调用；`responseSchema=null`；
 * - 工具声明只能来自运行流程（固定 5 个），本模块不增删；
 * - Provider 失败/超时/截断/内容拒绝映射为结构化 {@link ClayAuthoringError}，不自动换 Provider；
 *   `finishReason=length` 使用 `AUTHOR_OUTPUT_TRUNCATED` 并保留 usage/attempt 证据，不静默重试；
 * - 思考强度全流程固定 `max`（规划与工具轮一致，不按阶段降档），并原样带回 `reasoningContent`
 *   供下一轮 tools 请求回传；`phase` 只用于审计与错误证据，不改变 effort；
 * - 日志只记长度/工具名/错误码，不记录 Prompt、源码或思维链正文。
 *
 * 权威设计：`docs/architecture/implementation/model-harness.md` §4/§10、
 * `docs/architecture/implementation/model-and-ai.md` §9。
 */
import type { LlmCallRequest, LlmCallResult, LlmGateway, LlmReasoningEffort, LlmToolCall } from '@guiwei/harness';

import type { AppLogger } from '../../observability/logger.js';
import {
  CLAY_AUTHOR_GENERATION_PARAMS,
  CLAY_AUTHOR_PROMPT_VERSION,
} from './authoring/profile.js';
import { ClayAuthoringError } from './authoring/errors.js';
import type {
  ClayAuthorModelPort,
  ClayModelTurn,
  ClayModelTurnRequest,
} from './authoring/run-types.js';

/** 作者输出 Schema 版本（工具调用协议；进 callVersion）。 */
export const CLAY_AUTHOR_OUTPUT_SCHEMA_VERSION = 'clay-author-tools/1';

/**
 * 截断专用错误码：输出预算被思考与正文共同耗尽（`finishReason=length`）。
 *
 * @remarks 该错误码写入 Run/Job 错误摘要；公开 HTTP 错误仍按模型生成失败语义处理。
 */
export const CLAY_AUTHOR_OUTPUT_TRUNCATED_ERROR_CODE = 'AUTHOR_OUTPUT_TRUNCATED';

/** 默认单次输出 token 上限（与作者 Profile 常量同源，避免两处漂移）。 */
export const CLAY_AUTHOR_DEFAULT_MAX_OUTPUT_TOKENS = CLAY_AUTHOR_GENERATION_PARAMS.maxOutputTokens;

/** 模型端口依赖。 */
export interface ClayAuthorModelPortDeps {
  /** Harness 网关；`null` 表示部署未启用 AI。 */
  readonly gateway: LlmGateway | null;
  /** 生产 Run id（`ai_usage.run_id` 归因）。 */
  readonly runId: string;
  /** 家庭作用域；系统级为 null。 */
  readonly familyId: string | null;
  /** 期望模型名（仅日志/审计；实际路由由网关按能力决定）。 */
  readonly model?: string;
  /** 采样温度（默认 0.2）。 */
  readonly temperature?: number;
  /** 单次输出 token 上限。 */
  readonly maxOutputTokens?: number;
  /** 首次作者调用（`phase=plan`）的思考强度覆盖（默认作者 Profile 的 `max`）。 */
  readonly planReasoningEffort?: LlmReasoningEffort;
  /** 工具结果后的作者调用（`phase=tool`）的思考强度覆盖（默认作者 Profile 的 `max`）。 */
  readonly toolReasoningEffort?: LlmReasoningEffort;
  /** 思考模式开关覆盖（默认作者 Profile 的 `true`）。 */
  readonly thinkingEnabled?: boolean;
  /** 单次模型调用超时（毫秒）。 */
  readonly timeoutMs?: number;
  /** 取消信号。 */
  readonly signal?: AbortSignal;
  /** 日志（不记录 Prompt/源码正文）。 */
  readonly logger?: AppLogger;
}

/** 把网关失败映射为领域错误。 */
function providerFailure(result: Extract<LlmCallResult, { ok: false }>): ClayAuthoringError {
  const message = `模型调用失败：${result.failure.code}`;
  return new ClayAuthoringError('MODEL_GENERATION_FAILED', message, {
    retryable: result.failure.retryable,
    details: {
      failureCode: result.failure.code,
      stage: result.failure.stage ?? 'authoring',
      latencyMs: result.latencyMs,
      callVersion: result.callVersion,
    },
  });
}

/**
 * 选择本轮思考强度。
 *
 * @param deps 端口依赖（含部署覆盖）。
 * @param phase 本轮阶段；`plan` 与 `tool` 默认都用 `max`（phase 只用于审计）。
 * @returns 实际写入生成参数的强度；Provider 不支持思考协议时由适配器按能力丢弃。
 */
function resolveReasoningEffort(
  deps: ClayAuthorModelPortDeps,
  phase: ClayModelTurnRequest['phase'],
): LlmReasoningEffort {
  if (phase === 'plan') {
    return deps.planReasoningEffort ?? CLAY_AUTHOR_GENERATION_PARAMS.planReasoningEffort;
  }
  return deps.toolReasoningEffort ?? CLAY_AUTHOR_GENERATION_PARAMS.toolReasoningEffort;
}

/** 构造网关请求。 */
function toGatewayRequest(
  deps: ClayAuthorModelPortDeps,
  input: ClayModelTurnRequest,
  reasoningEffort: LlmReasoningEffort,
): LlmCallRequest {
  return {
    capability: 'model.author',
    messages: input.transcript,
    tools: input.tools,
    responseSchema: null,
    promptVersion: CLAY_AUTHOR_PROMPT_VERSION,
    outputSchemaVersion: CLAY_AUTHOR_OUTPUT_SCHEMA_VERSION,
    generationParams: {
      temperature: deps.temperature ?? CLAY_AUTHOR_GENERATION_PARAMS.temperature,
      maxOutputTokens: deps.maxOutputTokens ?? CLAY_AUTHOR_DEFAULT_MAX_OUTPUT_TOKENS,
      topP: CLAY_AUTHOR_GENERATION_PARAMS.topP,
      reasoningEffort,
      thinkingEnabled: deps.thinkingEnabled ?? CLAY_AUTHOR_GENERATION_PARAMS.thinkingEnabled,
    },
    runId: deps.runId,
    familyId: deps.familyId,
    requireNativeToolUpdate: false,
    callTimeoutMs: deps.timeoutMs ?? CLAY_AUTHOR_GENERATION_PARAMS.timeoutMs,
    ...(deps.signal === undefined ? {} : { signal: deps.signal }),
  };
}

/**
 * 创建生产模型回合端口。
 *
 * @param deps 网关、Run/家庭作用域、生成参数、取消与日志。
 * @returns `ClayAuthorModelPort`；每次 `turn` 恰好一次网关调用。
 * @throws {@link ClayAuthoringError} 未配置网关、Provider 失败/超时/截断/拒绝时抛出。
 */
export function createClayAuthorModelPort(deps: ClayAuthorModelPortDeps): ClayAuthorModelPort {
  return {
    async turn(input: ClayModelTurnRequest): Promise<ClayModelTurn> {
      const gateway = deps.gateway;
      if (gateway === null) {
        throw new ClayAuthoringError('MODEL_GENERATION_FAILED', '部署未启用 AI 生成（无网关）', {
          retryable: false,
        });
      }
      const reasoningEffort = resolveReasoningEffort(deps, input.phase);
      const startedAt = Date.now();
      let result: LlmCallResult;
      try {
        result = await gateway.call(toGatewayRequest(deps, input, reasoningEffort));
      } catch (error: unknown) {
        throw new ClayAuthoringError(
          'MODEL_GENERATION_FAILED',
          error instanceof Error ? error.message.slice(0, 200) : '模型调用异常',
          { retryable: true },
        );
      }
      if (!result.ok) {
        throw providerFailure(result);
      }
      if (result.response.finishReason === 'length') {
        const usage = result.response.usage;
        const maxOutputTokens = deps.maxOutputTokens ?? CLAY_AUTHOR_DEFAULT_MAX_OUTPUT_TOKENS;
        const model = result.response.model.length > 0 ? result.response.model : result.model;
        const evidence = {
          failureReason: CLAY_AUTHOR_OUTPUT_TRUNCATED_ERROR_CODE,
          finishReason: 'length',
          phase: input.phase,
          reasoningEffort,
          model,
          maxOutputTokens,
          inputTokens: usage.inputTokens,
          outputTokens: usage.outputTokens,
          latencyMs: result.latencyMs,
          attemptCount: result.attempts.length,
          fallbackUsed: result.fallbackUsed,
          callVersion: result.callVersion,
        } as const;
        deps.logger?.warn(
          { runId: deps.runId, round: input.round, ...evidence },
          'clay-author 模型输出被截断（输出预算被思考与正文共同耗尽）',
        );
        throw new ClayAuthoringError(
          CLAY_AUTHOR_OUTPUT_TRUNCATED_ERROR_CODE,
          `模型输出被截断（finishReason=length）：输出预算 ${maxOutputTokens} tokens 被思考与正文共同耗尽（output=${usage.outputTokens}/${maxOutputTokens}，attempts=${result.attempts.length}，phase=${input.phase}，effort=${reasoningEffort}）；作者全流程固定 max，请提高 AI_AUTHOR_MAX_OUTPUT_TOKENS 或检查模型输出上限`,
          { retryable: false, details: evidence },
        );
      }
      if (result.response.finishReason === 'content_filter') {
        throw new ClayAuthoringError('MODEL_GENERATION_FAILED', '模型拒绝生成（content_filter）', {
          retryable: false,
          details: { callVersion: result.callVersion, model: result.response.model },
        });
      }
      const model = result.response.model.length > 0 ? result.response.model : result.model;
      deps.logger?.info(
        {
          runId: deps.runId,
          round: input.round,
          phase: input.phase,
          reasoningEffort,
          requestedModel: deps.model ?? null,
          model,
          callVersion: result.callVersion,
          toolCalls: result.response.toolCalls.length,
          textChars: result.response.text.length,
          reasoningChars: result.response.reasoningContent?.length ?? 0,
          durationMs: Date.now() - startedAt,
        },
        'clay-author 模型回合完成',
      );
      return {
        text: result.response.text,
        toolCalls: result.response.toolCalls as readonly LlmToolCall[],
        ...(result.response.reasoningContent === undefined
          ? {}
          : { reasoningContent: result.response.reasoningContent }),
        usage: {
          inputTokens: result.response.usage.inputTokens,
          outputTokens: result.response.usage.outputTokens,
          costMicros: result.costMicros,
        },
      };
    },
  };
}
