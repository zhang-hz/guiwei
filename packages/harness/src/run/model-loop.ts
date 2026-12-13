/**
 * 模型执行循环：一次执行切片内的「模型调用 → 串行工具 → 上下文剪枝 → 校验输出」。
 *
 * 职责：驱动 Profile 的快照在 Run 内推进——调用网关、累计用量与预算、按白名单串行执行工具、
 * 记录 `run_steps`（仅生产）、按会话新旧剪枝工具结果、校验最终输出、进入人工闸门或返回终态。
 *
 * 权威文档：`docs/architecture/implementation/model-and-ai.md` §3.4「工具契约与结果栈」、
 * §3.5「Run 生命周期」；概念边界见 `docs/architecture/backend/ai-harness.md` §10.4「调用规则」。
 *
 * 关键不变量：
 * 1. 模型只能提议工具调用；命名空间、白名单、输入 schema、副作用与预算全部由 Harness 校验。
 * 2. 工具全部串行；每次调用有唯一 callId（恢复重放时幂等），超时按工具契约。
 * 3. 失败返回结构化分类，不假装成功；运行时 Run 不写 `run_steps`。
 * 4. 输出必须通过输出 schema（纯文本能力例外）；失败按预算做一次修复重试，仍失败则降级。
 *
 * 维护归属：AI Harness 与网关（backend-platform）。
 */
import type { LlmMessage } from '../contracts/call.js';
import type { RunFailure } from '../contracts/failure.js';
import { createFailure } from '../contracts/failure.js';
import type { HumanGateState, RunStepRecord } from '../contracts/run.js';
import type { ToolExecutionOutcome } from '../contracts/tool.js';
import { serializeToolErrorForModel, summarizeToolArgs } from '../contracts/tool.js';
import { pruneStaleToolResults } from '../context/prune.js';
import { resolveGateWaitReason } from '../contracts/profile.js';
import type { JsonValue } from '../schema/json-schema.js';
import { formatSchemaIssues, validateJsonSchema } from '../schema/json-schema.js';
import type { ToolCallRequest } from '../tools/tool-executor.js';
import { buildRunCheckpoint } from './context.js';
import type { RunExecutionContext } from './context.js';

/** 循环结果；由 RunEngine 转换为 Run 状态与存储更新。 */
export type LoopOutcome =
  | { readonly kind: 'done'; readonly output: JsonValue | null; readonly outputText: string | null }
  | { readonly kind: 'failed'; readonly failure: RunFailure }
  | { readonly kind: 'canceled' }
  | { readonly kind: 'waiting_human'; readonly gate: HumanGateState }
  | { readonly kind: 'paused' };

/** 执行切片限制。 */
export interface LoopOptions {
  /** 当前执行切片最多完成的模型回合数；`Infinity` 表示不限。 */
  readonly maxTurns: number;
}

/** 输出校验结果。 */
type OutputOutcome =
  | { readonly kind: 'ok'; readonly output: JsonValue | null; readonly outputText: string | null }
  | { readonly kind: 'repair' }
  | { readonly kind: 'failed'; readonly failure: RunFailure };

/** 读取当前毫秒时间戳。 */
function nowMs(context: RunExecutionContext): number {
  return context.deps.clock.now().getTime();
}

/** 写入 `run_steps`；运行时 Run 直接跳过（不写步骤的硬约束在此集中）。 */
async function recordStep(
  context: RunExecutionContext,
  step: Omit<RunStepRecord, 'runId' | 'seq'>,
): Promise<void> {
  if (context.kind !== 'production') {
    return;
  }
  await context.deps.store.appendStep({
    runId: context.runId,
    seq: context.stepSeq,
    ...step,
  });
  context.stepSeq += 1;
}

/** 构造模型声明列表。 */
function toolDeclarations(context: RunExecutionContext): {
  name: string;
  description: string;
  inputSchema: import('../schema/json-schema.js').JsonSchema;
}[] {
  return context.toolDefs.map((tool) => ({
    name: tool.name,
    description: tool.description,
    inputSchema: tool.inputSchema,
  }));
}

/** 构造当前模型调用的消息视图：应用陈旧工具结果分级剪枝（不修改 transcript）。 */
function buildModelMessages(context: RunExecutionContext): LlmMessage[] {
  return pruneStaleToolResults(context.transcript, context.deps.prunePolicy);
}

/** 追加 assistant 消息（思考模式响应同时保存思维链，供带 tools 的后续轮次原样回传）。 */
function appendAssistant(
  context: RunExecutionContext,
  text: string,
  toolCalls: LlmMessage['toolCalls'],
  reasoningContent: string | undefined,
): void {
  context.transcript.push({
    role: 'assistant',
    content: text,
    ...(toolCalls === undefined || toolCalls.length === 0 ? {} : { toolCalls }),
    ...(reasoningContent === undefined ? {} : { reasoningContent }),
  });
}

/** 追加 tool 结果消息。 */
function appendToolResult(context: RunExecutionContext, toolCallId: string, content: string): void {
  context.transcript.push({ role: 'tool', content, toolCallId });
}

/** 输出不符合 schema 时：预算内回填修复提示，否则返回失败。 */
function repairOrFail(context: RunExecutionContext, message: string, fieldPaths: readonly string[]): OutputOutcome {
  if (!context.budget.canRepairOutput()) {
    return {
      kind: 'failed',
      failure: createFailure('schema_invalid', message, {
        retryable: false,
        details: { fieldPaths: [...fieldPaths].slice(0, 10) },
      }),
    };
  }
  context.budget.recordRepairOutput();
  const pathText = fieldPaths.length === 0 ? '' : `（字段路径：${fieldPaths.slice(0, 5).join('、')}）`;
  context.transcript.push({
    role: 'user',
    content: `上一次输出未通过校验：${message}${pathText}。请只输出修正后的 JSON，不要解释。`,
  });
  return { kind: 'repair' };
}

/** 校验最终输出。 */
function finalizeOutput(context: RunExecutionContext, text: string): OutputOutcome {
  const schema = context.spec.outputSchema;
  if (schema === null) {
    const trimmed = text.trim();
    if (trimmed.length === 0) {
      return repairOrFail(context, '模型未返回文本输出', []);
    }
    return { kind: 'ok', output: null, outputText: trimmed };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text) as unknown;
  } catch {
    return repairOrFail(context, '模型输出不是合法 JSON', ['$']);
  }
  const validated = validateJsonSchema(schema, parsed);
  if (!validated.ok) {
    return repairOrFail(
      context,
      `模型输出不符合 output schema：${formatSchemaIssues(validated.issues)}`,
      validated.issues.map((issue) => issue.path),
    );
  }
  return { kind: 'ok', output: validated.value, outputText: null };
}

/** 构造工具步骤摘要。 */
function toolStepData(outcome: ToolExecutionOutcome, toolName: string, argsSummary: string): JsonValue {
  if (outcome.ok) {
    return {
      toolName,
      status: 'ok',
      durationMs: outcome.durationMs,
      attempts: outcome.attempts,
      artifactId: outcome.artifact.artifactId,
      omittedChars: outcome.omittedChars,
      argsSummary,
    };
  }
  return {
    toolName,
    status: 'error',
    durationMs: outcome.durationMs,
    attempts: outcome.attempts,
    errorCode: outcome.error.code,
    retryable: outcome.error.retryable,
    argsSummary,
  };
}

/** 执行一个工具调用回合：按模型提议顺序串行执行，结果写回会话。 */
async function executeToolCalls(
  context: RunExecutionContext,
  calls: NonNullable<LlmMessage['toolCalls']>,
): Promise<LoopOutcome | null> {
  const turnIndex = context.turnIndex - 1;
  for (const [index, call] of calls.entries()) {
    if (context.signal.aborted) {
      return { kind: 'canceled' };
    }
    const budgetFailure = context.budget.canCallTool(nowMs(context));
    if (budgetFailure !== null) {
      return { kind: 'failed', failure: budgetFailure };
    }
    const tool = context.toolDefs.find((candidate) => candidate.name === call.name);
    const stepStartedAt = context.deps.clock.now();
    if (tool === undefined) {
      const content = serializeToolErrorForModel({
        code: 'tool_error',
        message: '工具未授权或不存在，当前 Profile 不可调用',
        retryable: false,
      });
      appendToolResult(context, call.id, content);
      const usageFailure = context.budget.recordToolCall(nowMs(context));
      await recordStep(context, {
        type: 'tool',
        name: call.name,
        status: 'error',
        startedAt: stepStartedAt,
        finishedAt: context.deps.clock.now(),
        data: { toolName: call.name, status: 'denied', argsSummary: summarizeToolArgs(safeParseArgs(call.argumentsJson)) },
      });
      if (usageFailure !== null) {
        return { kind: 'failed', failure: usageFailure };
      }
      continue;
    }
    const request: ToolCallRequest = {
      callId: `${context.runId}:${String(turnIndex)}:${String(index)}`,
      runId: context.runId,
      runKind: context.host,
      scope: context.spec.scope,
      argumentsJson: call.argumentsJson,
      signal: context.signal,
    };
    const outcome = await context.deps.executor.execute(tool, request, {
      retryAttempts: context.snapshot.profile.toolRetryAttempts,
    });
    const toolUsageFailure = context.budget.recordToolCall(nowMs(context));
    const argsForSummary = safeParseArgs(call.argumentsJson);
    if (outcome.ok) {
      context.artifactRefs.push(outcome.artifact);
      context.resultStack.append({
        callId: request.callId,
        toolName: tool.name,
        ok: true,
        content: outcome.content,
        artifact: outcome.artifact,
        omittedChars: outcome.omittedChars,
        durationMs: outcome.durationMs,
        attempts: outcome.attempts,
        recordedAt: context.deps.clock.now(),
      });
      const artifactHint =
        outcome.omittedChars > 0
          ? `\n[完整结果可经 tool.result.read 读取（locator 是 UUID）：locator=${outcome.artifact.artifactId}]`
          : '';
      appendToolResult(context, call.id, `${outcome.content}${artifactHint}`);
      await recordStep(context, {
        type: 'tool',
        name: tool.name,
        status: 'ok',
        startedAt: stepStartedAt,
        finishedAt: context.deps.clock.now(),
        data: toolStepData(outcome, tool.name, summarizeToolArgs(argsForSummary)),
      });
    } else {
      context.resultStack.append({
        callId: request.callId,
        toolName: tool.name,
        ok: false,
        content: serializeToolErrorForModel(outcome.error),
        artifact: null,
        omittedChars: 0,
        durationMs: outcome.durationMs,
        attempts: outcome.attempts,
        recordedAt: context.deps.clock.now(),
      });
      appendToolResult(context, call.id, serializeToolErrorForModel(outcome.error));
      // 草稿写入失败：在输出修复预算内回送一次可行动的修正提示；仅一次，避免模型无限重试。
      if (tool.sideEffect === 'draft_write' && context.budget.canRepairOutput()) {
        context.budget.recordRepairOutput();
        context.transcript.push({
          role: 'user',
          content:
            `上一次 ${tool.name} 未通过校验：${outcome.error.message}。` +
            `请按错误中的字段路径修正 document 后再次调用 ${tool.name}（仅一次修复机会），不要改用 shape.lookup。`,
        });
      }
      await recordStep(context, {
        type: 'tool',
        name: tool.name,
        status: outcome.error.code === 'canceled' ? 'canceled' : 'error',
        startedAt: stepStartedAt,
        finishedAt: context.deps.clock.now(),
        data: toolStepData(outcome, tool.name, summarizeToolArgs(argsForSummary)),
      });
      if (outcome.error.code === 'canceled') {
        return { kind: 'canceled' };
      }
    }
    if (toolUsageFailure !== null) {
      return { kind: 'failed', failure: toolUsageFailure };
    }
  }
  return null;
}

/** 解析工具参数用于摘要；失败返回空对象。 */
function safeParseArgs(raw: string): JsonValue {
  try {
    const parsed = JSON.parse(raw) as unknown;
    return typeof parsed === 'object' && parsed !== null ? (parsed as JsonValue) : {};
  } catch {
    return {};
  }
}

/** 生产 Run 在每个回合结束后落检查点；运行时 Run 不落。 */
async function persistCheckpoint(context: RunExecutionContext): Promise<void> {
  if (context.kind !== 'production') {
    return;
  }
  await context.deps.store.saveCheckpoint(buildRunCheckpoint(context, context.deps.clock.now()));
}

/**
 * 执行模型循环（一次执行切片）。
 *
 * @param context 执行上下文。
 * @param options 执行切片限制。
 * @returns 循环结果：完成、失败、取消、等待人工或切片耗尽暂停。
 */
export async function executeModelLoop(
  context: RunExecutionContext,
  options: LoopOptions,
): Promise<LoopOutcome> {
  let turnsThisSlice = 0;
  while (true) {
    if (context.signal.aborted) {
      return { kind: 'canceled' };
    }
    const budgetFailure = context.budget.canCallModel(nowMs(context));
    if (budgetFailure !== null) {
      return { kind: 'failed', failure: budgetFailure };
    }
    if (turnsThisSlice >= options.maxTurns) {
      return { kind: 'paused' };
    }
    const modelStepStartedAt = context.deps.clock.now();
    const modelResult = await context.deps.gateway.call({
      capability: context.spec.capability,
      messages: buildModelMessages(context),
      tools: toolDeclarations(context),
      responseSchema: context.spec.outputSchema,
      promptVersion: context.spec.promptBinding.promptVersion,
      outputSchemaVersion: context.spec.promptBinding.outputSchemaVersion,
      generationParams: context.spec.promptBinding.generationParams,
      runId: context.runId,
      familyId: context.spec.scope.kind === 'family' ? context.spec.scope.familyId : null,
      requireNativeToolUpdate: context.snapshot.requiresNativeToolUpdate,
      callTimeoutMs: context.snapshot.profile.modelTimeoutMs,
      signal: context.signal,
    });
    if (!modelResult.ok) {
      if (modelResult.failure.code === 'canceled' || context.signal.aborted) {
        return { kind: 'canceled' };
      }
      await recordStep(context, {
        type: 'model',
        name: 'model.call',
        status: 'error',
        startedAt: modelStepStartedAt,
        finishedAt: context.deps.clock.now(),
        data: {
          errorCode: modelResult.failure.code,
          callsInSlice: turnsThisSlice,
        },
      });
      return { kind: 'failed', failure: modelResult.failure };
    }
    const response = modelResult.response;
    context.callVersion = modelResult.callVersion;
    context.fallbackUsed = context.fallbackUsed || modelResult.fallbackUsed;
    context.turnIndex += 1;
    turnsThisSlice += 1;
    const usageFailure = context.budget.recordModelCall(response.usage, modelResult.costMicros, nowMs(context));
    await recordStep(context, {
      type: 'model',
      name: 'model.call',
      status: 'ok',
      startedAt: modelStepStartedAt,
      finishedAt: context.deps.clock.now(),
      data: {
        callVersion: modelResult.callVersion,
        providerId: modelResult.providerId,
        model: modelResult.model,
        fallbackUsed: modelResult.fallbackUsed,
        attempts: modelResult.attempts.length,
        inputTokens: response.usage.inputTokens,
        outputTokens: response.usage.outputTokens,
        imageCount: response.usage.imageCount,
        costMicros: modelResult.costMicros,
        finishReason: response.finishReason,
        toolCallCount: response.toolCalls.length,
        textChars: response.text.length,
      },
    });
    appendAssistant(context, response.text, response.toolCalls, response.reasoningContent);
    if (usageFailure !== null) {
      return { kind: 'failed', failure: usageFailure };
    }
    if (response.finishReason === 'length') {
      return {
        kind: 'failed',
        failure: createFailure('provider_error', '模型输出被截断（finishReason=length）', {
          retryable: false,
          details: { finishReason: 'length' },
        }),
      };
    }
    if (response.finishReason === 'content_filter') {
      return {
        kind: 'failed',
        failure: createFailure('provider_refusal', '模型内容安全策略拒绝', { retryable: false }),
      };
    }
    if (response.toolCalls.length === 0) {
      const outputOutcome = finalizeOutput(context, response.text);
      if (outputOutcome.kind === 'repair') {
        await persistCheckpoint(context);
        continue;
      }
      if (outputOutcome.kind === 'failed') {
        return { kind: 'failed', failure: outputOutcome.failure };
      }
      context.output = outputOutcome.output;
      context.outputText = outputOutcome.outputText;
      const gate = resolveGateWaitReason(
        context.snapshot.profile.gate,
        context.spec.scope.kind,
      );
      if (context.kind === 'production' && gate !== null) {
        context.gate = {
          waitReason: gate,
          requestedAt: context.deps.clock.now().toISOString(),
          decisionId: null,
        };
        await persistCheckpoint(context);
        return { kind: 'waiting_human', gate: context.gate };
      }
      await persistCheckpoint(context);
      return { kind: 'done', output: context.output, outputText: context.outputText };
    }
    const toolOutcome = await executeToolCalls(context, response.toolCalls);
    if (toolOutcome !== null) {
      return toolOutcome;
    }
    await persistCheckpoint(context);
    if (context.signal.aborted) {
      return { kind: 'canceled' };
    }
  }
}
