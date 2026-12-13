/**
 * Run 终态落库与结果组装：把循环结果转换为 `runs` 更新、`run_steps` 记录与 Result 对象。
 *
 * 职责：集中处理运行时摘要与生产 Run 的状态迁移、检查点保存、人工闸门/决定步骤记录，
 * 让 RunEngine 只负责编排而不膨胀为超级文件。
 *
 * 权威文档：`docs/architecture/implementation/model-and-ai.md` §3.5「Run 生命周期」；
 * 概念边界见 `docs/architecture/backend/ai-harness.md` §9「Run、Job 与会话」。
 *
 * 约束：
 * - 运行时 Run 只写 `runs` 摘要，绝不调用 `appendStep`；
 * - 生产 Run 的终态与闸门迁移必须通过共享状态机校验后再落库；
 * - 结果对象只含摘要与 canonical output，不包含 Provider 原始响应。
 *
 * 维护归属：AI Harness 与网关（backend-platform）。
 */
import type { RunStatus } from '@guiwei/shared';

import { createFailure } from '../contracts/failure.js';
import type { RunFailure } from '../contracts/failure.js';
import type { HumanGateDecision, HumanGateState, ProductionRunResult, RunCheckpoint, RunRecordPatch, RuntimeRunResult } from '../contracts/run.js';
import type { JsonValue } from '../schema/json-schema.js';
import type { RunEngineDeps, RunExecutionContext } from './context.js';
import { buildRunCheckpoint } from './context.js';
import type { LoopOutcome } from './model-loop.js';
import { assertRunTransition } from './state.js';

/** 产物摘要：运行时 Run 只写计数与字段，不写正文。 */
export function summarizeOutput(context: RunExecutionContext): JsonValue {
  const usage = context.budget.snapshotUsage();
  return {
    hasStructuredOutput: context.output !== null,
    outputTextChars: context.outputText === null ? 0 : [...context.outputText].length,
    modelCalls: usage.modelCalls,
    toolCalls: usage.toolCalls,
    artifactCount: context.artifactRefs.length,
  };
}

/** 记录进入人工闸门的步骤（仅生产调用方保证）。 */
export async function recordHumanGateStep(
  deps: RunEngineDeps,
  context: RunExecutionContext,
  gate: HumanGateState,
): Promise<void> {
  await deps.store.appendStep({
    runId: context.runId,
    seq: context.stepSeq,
    type: 'human',
    name: 'awaiting_gate',
    status: 'waiting',
    startedAt: deps.clock.now(),
    data: { waitReason: gate.waitReason, requestedAt: gate.requestedAt },
  });
  context.stepSeq += 1;
}

/** 记录闸门决定步骤（仅生产）；意见全文进入会话，不进入步骤记录。 */
export async function recordHumanDecisionStep(
  deps: RunEngineDeps,
  context: RunExecutionContext,
  decision: HumanGateDecision,
): Promise<void> {
  await deps.store.appendStep({
    runId: context.runId,
    seq: context.stepSeq,
    type: 'human',
    name: 'gate.decision',
    status: 'ok',
    startedAt: deps.clock.now(),
    finishedAt: deps.clock.now(),
    data: {
      decision: decision.decision,
      decisionId: decision.decisionId,
      notesChars: decision.notes === undefined ? 0 : [...decision.notes].length,
      issuesCount: Array.isArray(decision.issues) ? decision.issues.length : 0,
      ...(decision.actorId === undefined ? {} : { actorId: decision.actorId }),
    },
  });
  context.stepSeq += 1;
}

/** 落运行时 Run 摘要并返回结果。 */
export async function settleRuntimeRun(
  deps: RunEngineDeps,
  context: RunExecutionContext,
  outcome: LoopOutcome,
): Promise<RuntimeRunResult> {
  const finishedAt = deps.clock.now();
  const usage = context.budget.snapshotUsage();
  let status: RuntimeRunResult['status'];
  let failure: RunFailure | null = null;
  let output: JsonValue | null = null;
  let outputText: string | null = null;
  switch (outcome.kind) {
    case 'done':
      status = 'done';
      output = context.output;
      outputText = context.outputText;
      break;
    case 'failed':
      status = 'failed';
      failure = outcome.failure;
      break;
    case 'canceled':
      status = 'canceled';
      break;
    case 'waiting_human':
    case 'paused':
      status = 'failed';
      failure = createFailure('provider_error', '运行时 Run 不允许人工闸门或执行切片暂停', {
        retryable: false,
        details: { reason: 'invalid_runtime_outcome' },
      });
      break;
  }
  const patch: RunRecordPatch = {
    status,
    finishedAt,
    usage,
    outputSummary: summarizeOutput(context),
    fallbackUsed: context.fallbackUsed,
    ...(failure === null ? {} : { failure }),
    ...(context.callVersion === null ? {} : { callVersion: context.callVersion }),
  };
  await deps.store.updateRun(context.runId, patch);
  return {
    runId: context.runId,
    status,
    output,
    outputText,
    failure,
    usage,
    callVersion: context.callVersion,
    fallbackUsed: context.fallbackUsed,
    finishedAt,
  };
}

/** 落生产 Run 状态、闸门步骤与检查点，并返回结果。 */
export async function settleProductionRun(
  deps: RunEngineDeps,
  context: RunExecutionContext,
  outcome: LoopOutcome,
): Promise<ProductionRunResult> {
  const finishedAt = deps.clock.now();
  const usage = context.budget.snapshotUsage();
  let failure: RunFailure | null = null;
  switch (outcome.kind) {
    case 'done':
    case 'canceled':
      assertRunTransition('production', 'running', outcome.kind);
      break;
    case 'failed':
      failure = outcome.failure;
      assertRunTransition('production', 'running', 'failed');
      break;
    case 'waiting_human':
      assertRunTransition('production', 'running', 'waiting_human');
      break;
    case 'paused':
      break;
  }
  const basePatch: Omit<RunRecordPatch, 'status'> = {
    usage,
    fallbackUsed: context.fallbackUsed,
    ...(context.callVersion === null ? {} : { callVersion: context.callVersion }),
  };
  if (outcome.kind === 'done') {
    await deps.store.updateRun(context.runId, {
      ...basePatch,
      status: 'done',
      finishedAt,
      outputSummary: summarizeOutput(context),
    });
  } else if (outcome.kind === 'failed') {
    await deps.store.updateRun(context.runId, {
      ...basePatch,
      status: 'failed',
      finishedAt,
      ...(failure === null ? {} : { failure }),
    });
  } else if (outcome.kind === 'canceled') {
    await deps.store.updateRun(context.runId, { ...basePatch, status: 'canceled', finishedAt });
  } else if (outcome.kind === 'waiting_human') {
    await recordHumanGateStep(deps, context, outcome.gate);
    await deps.store.updateRun(context.runId, { ...basePatch, status: 'waiting_human' });
  }
  const checkpoint = buildRunCheckpoint(context, finishedAt);
  await deps.store.saveCheckpoint(checkpoint);
  if (outcome.kind === 'waiting_human') {
    return toProductionResult(context.runId, 'waiting_human', checkpoint, null);
  }
  if (outcome.kind === 'paused') {
    return toProductionResult(context.runId, 'running', checkpoint, null);
  }
  const status: RunStatus =
    outcome.kind === 'done' ? 'done' : outcome.kind === 'failed' ? 'failed' : 'canceled';
  return toProductionResult(context.runId, status, checkpoint, failure);
}

/** 组装生产 Run 结果。 */
export function toProductionResult(
  runId: string,
  status: RunStatus,
  checkpoint: RunCheckpoint,
  failure: RunFailure | null,
): ProductionRunResult {
  return {
    runId,
    status,
    waitingHuman: status === 'waiting_human',
    gate: checkpoint.gate,
    output: checkpoint.engine.output,
    outputText: checkpoint.engine.outputText,
    failure,
    usage: checkpoint.engine.usage,
    callVersion: checkpoint.engine.callVersion,
    fallbackUsed: checkpoint.engine.fallbackUsed,
    checkpoint,
  };
}
