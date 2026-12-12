/**
 * RunEngine：Harness 执行引擎，一个内核服务两个宿主。
 *
 * 职责：
 * - 运行时 Run：API 请求内内存执行，结束后只写一行 `runs` 摘要（`kind='runtime'`，不写 `run_steps`）；
 * - 生产 Run：Worker 持久执行，按回合落检查点、可写 `run_steps`、可停在人工闸门 `waiting_human`，
 *   闸门决定由上层 service 注入后恢复；支持取消与执行切片（崩溃恢复/优雅停机）。
 *
 * 权威文档：`docs/architecture/backend/ai-harness.md` §4「宿主与进程」、§7–§9；
 * `docs/architecture/implementation/model-and-ai.md` §3.5「Run 生命周期」、§8.5「闸门决定 API 与 Run 恢复」。
 *
 * 关键不变量：
 * 1. 存储通过 {@link RunStore} 注入，内核不依赖 PostgreSQL；运行时 Run 只写摘要。
 * 2. Profile/工具版本在 Run 启动时冻结；运行中不升级、不改开关。
 * 3. 人工闸门只暴露 `waiting_human` 状态；拒绝/要求修订/通过由上注入的决定驱动。
 * 4. 取消失败不产生新的外部费用；终态不可逆；失败不假装成功。
 *
 * 维护归属：AI Harness 与网关（backend-platform）。
 */
import type { RunStatus } from '@guiwei/shared';

import type { LlmMessage } from '../contracts/call.js';
import { createFailure } from '../contracts/failure.js';
import type { ProfileSnapshot, PromptBinding, RunBudgetLimits, ToolSwitchConfig } from '../contracts/profile.js';
import type {
  HumanGateDecision,
  ProductionRunResult,
  RunCheckpoint,
  RunSpec,
  RuntimeRunResult,
} from '../contracts/run.js';
import type { RunScope, ToolDefinition } from '../contracts/tool.js';
import type { ArtifactStore, Clock, IdGenerator, RunStore } from '../contracts/ports.js';
import type { JsonSchema, JsonValue } from '../schema/json-schema.js';
import { assertSupportedJsonSchema } from '../schema/json-schema.js';
import type { LlmGateway } from '../providers/contracts.js';
import { sanitizeErrorMessage } from '../providers/errors.js';
import type { ProfileRegistry } from '../profiles/profile-registry.js';
import type { ToolRegistry } from '../tools/tool-registry.js';
import { TOOL_RESULT_READ_NAME } from '../tools/tool-registry.js';
import { ToolExecutor } from '../tools/tool-executor.js';
import type { ToolResultPrunePolicy } from '../context/prune.js';
import { DEFAULT_TOOL_RESULT_PRUNE_POLICY } from '../context/prune.js';
import { isTerminalRunStatus, assertRunTransition } from './state.js';
import { buildRunCheckpoint, createRunExecutionContext } from './context.js';
import type { RunEngineDeps, RunExecutionContext } from './context.js';
import { executeModelLoop } from './model-loop.js';
import type { LoopOutcome } from './model-loop.js';
import {
  recordHumanDecisionStep,
  settleProductionRun,
  settleRuntimeRun,
  summarizeOutput,
  toProductionResult,
} from './settlement.js';

/** Harness 运行期错误（调用方用错 API 或状态不允许），不进入对外响应。 */
export type HarnessRunErrorCode =
  | 'run_not_found'
  | 'checkpoint_missing'
  | 'run_terminal'
  | 'run_not_waiting_human'
  | 'profile_host_mismatch'
  | 'invalid_request';

/** Harness 运行期错误；Host 应映射为 500/409 或记录告警，不应把 message 直接透给前端。 */
export class HarnessRunError extends Error {
  /** 错误分类。 */
  public readonly code: HarnessRunErrorCode;

  /**
   * @param code 错误分类。
   * @param message 中文原因；只含状态/ID 摘要。
   */
  public constructor(code: HarnessRunErrorCode, message: string) {
    super(message);
    this.name = 'HarnessRunError';
    this.code = code;
  }
}

/** RunEngine 构造选项。 */
export interface RunEngineOptions {
  /** 工具注册表。 */
  readonly tools: ToolRegistry;
  /** Profile/Skill 注册表。 */
  readonly profiles: ProfileRegistry;
  /** Provider 网关。 */
  readonly gateway: LlmGateway;
  /** Run 存储端口。 */
  readonly store: RunStore;
  /** 工具产物存储端口。 */
  readonly artifacts: ArtifactStore;
  /** 时钟。 */
  readonly clock: Clock;
  /** ID 生成器。 */
  readonly ids: IdGenerator;
  /** 工具执行器；省略时用默认执行器（同一端口装配）。 */
  readonly executor?: ToolExecutor;
  /** 陈旧工具结果剪枝策略；省略使用 DSH 默认量级。 */
  readonly prunePolicy?: ToolResultPrunePolicy;
  /** 生产 Run 单次执行切片的默认回合上限；省略为不限（Worker 可用请求参数收紧）。 */
  readonly executionTurnLimit?: number;
}

/**
 * Run 启动请求；运行时与生产共用。
 *
 * @remarks 输入消息由宿主装配（Prompt 模板由 `ai` 模块版本化维护），Harness 只记录版本并负责执行。
 */
export interface StartRunRequest {
  /** Profile ID；运行时入口自动选择，生产基础 Profile 自动激活。 */
  readonly profileId: string;
  /** Run 作用域；家庭作用域由 Harness 注入工具。 */
  readonly scope: RunScope;
  /** 初始会话消息（系统提示 + 用户输入）。 */
  readonly messages: readonly LlmMessage[];
  /** Prompt/Schema 版本与生成参数。 */
  readonly promptBinding: PromptBinding;
  /** 输出 schema；省略或 `null` 表示纯文本输出。 */
  readonly outputSchema?: JsonSchema | null;
  /** 管理端工具开关快照；Run 内不变。 */
  readonly toolSwitches?: ToolSwitchConfig;
  /** 已加载的延迟 Skill ID；运行时 Run 必须为空。 */
  readonly skillIds?: readonly string[];
  /** 预算收紧（只能少于或等于 Profile 上限，由 Host 负责）；省略使用 Profile 预算。 */
  readonly budget?: Partial<RunBudgetLimits>;
  /** 输入摘要覆盖；省略时由 Harness 生成只含计数的摘要。 */
  readonly inputSummary?: JsonValue;
}

/** 执行切片选项。 */
export interface ExecutionSliceOptions {
  /** 单次执行最多完成的模型回合数；省略使用引擎默认。 */
  readonly maxTurns?: number;
}

/** 生成默认输入摘要：只含计数与版本，不含消息正文。 */
function summarizeInput(request: StartRunRequest, spec: RunSpec): JsonValue {
  if (request.inputSummary !== undefined) {
    return request.inputSummary;
  }
  return {
    profileId: spec.profileId,
    profileVersion: spec.profileVersion,
    capability: spec.capability,
    messageCount: request.messages.length,
    scopeKind: spec.scope.kind,
    promptVersion: spec.promptBinding.promptVersion,
    outputSchemaVersion: spec.promptBinding.outputSchemaVersion,
    hasOutputSchema: spec.outputSchema !== null,
    skillCount: spec.skillIds.length,
  };
}

/** 合并 Profile 预算与调用方收紧值；调用方负责不放大上限。 */
function mergeBudget(profileBudget: RunBudgetLimits, override: Partial<RunBudgetLimits> | undefined): RunBudgetLimits {
  return { ...profileBudget, ...override };
}

/** 校验 Prompt/Schema 版本字段，避免调用版本字符串含糊。 */
function assertPromptBinding(binding: PromptBinding): void {
  for (const [field, value] of [
    ['promptVersion', binding.promptVersion],
    ['outputSchemaVersion', binding.outputSchemaVersion],
  ] as const) {
    if (value.length === 0 || /\s/.test(value)) {
      throw new HarnessRunError('invalid_request', `Prompt 绑定字段 ${field} 必须非空且不含空白`);
    }
  }
  for (const [field, value] of Object.entries(binding.generationParams)) {
    if (typeof value === 'number' && !Number.isFinite(value)) {
      throw new HarnessRunError('invalid_request', `生成参数 ${field} 必须是有限数字`);
    }
  }
}

/**
 * Run 执行引擎；一个进程内可承载多个并发运行时 Run 与单并发生产 Run。
 */
export class RunEngine {
  private readonly deps: RunEngineDeps;
  private readonly activeControllers = new Map<string, AbortController>();
  private readonly executionTurnLimit: number;

  /**
   * @param options 端口与执行策略。
   */
  public constructor(options: RunEngineOptions) {
    this.deps = {
      tools: options.tools,
      profiles: options.profiles,
      gateway: options.gateway,
      store: options.store,
      artifacts: options.artifacts,
      clock: options.clock,
      ids: options.ids,
      executor: options.executor ?? new ToolExecutor({ artifacts: options.artifacts, clock: options.clock }),
      prunePolicy: options.prunePolicy ?? DEFAULT_TOOL_RESULT_PRUNE_POLICY,
    };
    this.executionTurnLimit = options.executionTurnLimit ?? Number.POSITIVE_INFINITY;
  }

  /**
   * 执行运行时 Run（API 内存执行）。
   *
   * @param request 启动请求。
   * @param options 外部取消信号（HTTP 请求中断）。
   * @returns 终态结果与用量摘要；失败/取消不抛异常。
   */
  public async runRuntime(
    request: StartRunRequest,
    options: { readonly signal?: AbortSignal } = {},
  ): Promise<RuntimeRunResult> {
    const prepared = this.prepare(request, 'runtime');
    const runId = this.deps.ids.next('run_');
    const controller = new AbortController();
    const signal =
      options.signal === undefined ? controller.signal : AbortSignal.any([options.signal, controller.signal]);
    const createdAt = this.deps.clock.now();
    await this.deps.store.createRun({
      runId,
      kind: 'runtime',
      status: 'running',
      capability: prepared.spec.capability,
      profileId: prepared.spec.profileId,
      profileVersion: prepared.spec.profileVersion,
      inputSummary: summarizeInput(request, prepared.spec),
      createdAt,
    });
    this.activeControllers.set(runId, controller);
    let context: RunExecutionContext;
    try {
      context = createRunExecutionContext(this.deps, {
        runId,
        kind: 'runtime',
        host: 'runtime',
        spec: prepared.spec,
        snapshot: prepared.snapshot,
        toolDefs: prepared.toolDefs,
        messages: request.messages,
        controller,
        signal,
        startedAtMs: createdAt.getTime(),
      });
    } catch (error: unknown) {
      this.activeControllers.delete(runId);
      await this.deps.store.updateRun(runId, {
        status: 'failed',
        finishedAt: this.deps.clock.now(),
        failure: createFailure('validation_failed', 'Run 配置非法，无法执行', {
          retryable: false,
          details: { reason: error instanceof Error ? sanitizeErrorMessage(error.message, 120) : 'unknown' },
        }),
      });
      throw error;
    }
    try {
      const outcome = await this.runLoopSafely(context, Number.POSITIVE_INFINITY);
      return await settleRuntimeRun(this.deps, context, outcome);
    } finally {
      this.activeControllers.delete(runId);
    }
  }

  /**
   * 创建生产 Run（queued）并写入初始检查点；Worker 随后调用 {@link RunEngine.executeProductionRun}。
   *
   * @param request 启动请求。
   * @returns Run ID 与初始检查点；生产 Run 与 `jobs` 同事务创建由 Host 负责。
   */
  public async createProductionRun(request: StartRunRequest): Promise<{ runId: string; checkpoint: RunCheckpoint }> {
    const prepared = this.prepare(request, 'production');
    const runId = this.deps.ids.next('run_');
    const controller = new AbortController();
    const context = createRunExecutionContext(this.deps, {
      runId,
      kind: 'production',
      host: 'production',
      spec: prepared.spec,
      snapshot: prepared.snapshot,
      toolDefs: prepared.toolDefs,
      messages: request.messages,
      controller,
      signal: controller.signal,
      startedAtMs: this.deps.clock.now().getTime(),
    });
    const checkpoint = buildRunCheckpoint(context, this.deps.clock.now());
    await this.deps.store.createRun({
      runId,
      kind: 'production',
      status: 'queued',
      capability: prepared.spec.capability,
      profileId: prepared.spec.profileId,
      profileVersion: prepared.spec.profileVersion,
      inputSummary: summarizeInput(request, prepared.spec),
      createdAt: this.deps.clock.now(),
    });
    await this.deps.store.saveCheckpoint(checkpoint);
    return { runId, checkpoint };
  }

  /**
   * 执行（或续跑）生产 Run 的一个执行切片。
   *
   * @param runId Run ID。
   * @param options 执行切片选项。
   * @returns 当前 Run 状态与检查点；切片耗尽时返回 `status='running'`，调用方可再次续跑。
   */
  public async executeProductionRun(
    runId: string,
    options: ExecutionSliceOptions = {},
  ): Promise<ProductionRunResult> {
    return this.continueProductionRun(runId, options);
  }

  /**
   * 从检查点续跑生产 Run（Worker 崩溃恢复/优雅停机使用）。
   *
   * @param runId Run ID。
   * @param options 执行切片选项。
   * @returns 当前 Run 状态；若仍在闸门则原样返回 `waiting_human`。
   */
  public async continueProductionRun(
    runId: string,
    options: ExecutionSliceOptions = {},
  ): Promise<ProductionRunResult> {
    const run = await this.requireRun(runId);
    const checkpoint = await this.requireCheckpoint(runId);
    if (isTerminalRunStatus(run.status)) {
      return toProductionResult(runId, run.status, checkpoint, null);
    }
    if (run.status === 'waiting_human' || checkpoint.gate !== null) {
      return toProductionResult(runId, 'waiting_human', checkpoint, null);
    }
    if (run.status === 'queued') {
      assertRunTransition('production', 'queued', 'running');
      await this.deps.store.updateRun(runId, { status: 'running' });
    }
    const prepared = this.prepareFromCheckpoint(checkpoint);
    const controller = new AbortController();
    this.activeControllers.set(runId, controller);
    const context = createRunExecutionContext(this.deps, {
      runId,
      kind: 'production',
      host: 'production',
      spec: prepared.spec,
      snapshot: prepared.snapshot,
      toolDefs: prepared.toolDefs,
      messages: checkpoint.engine.transcript,
      controller,
      signal: controller.signal,
      startedAtMs: this.deps.clock.now().getTime(),
      restored: {
        turnIndex: checkpoint.engine.turnIndex,
        usage: checkpoint.engine.usage,
        artifactRefs: checkpoint.engine.artifactRefs,
        output: checkpoint.engine.output,
        outputText: checkpoint.engine.outputText,
        stage: checkpoint.stage,
        callVersion: checkpoint.engine.callVersion,
        fallbackUsed: checkpoint.engine.fallbackUsed,
        stepSeq: checkpoint.engine.stepSeq,
        revisionCount: checkpoint.engine.revisionCount,
        repairCount: checkpoint.engine.repairCount,
      },
    });
    try {
      const outcome = await this.runLoopSafely(
        context,
        options.maxTurns ?? this.executionTurnLimit,
      );
      return await settleProductionRun(this.deps, context, outcome);
    } finally {
      this.activeControllers.delete(runId);
    }
  }

  /**
   * 注入人工闸门决定并恢复生产 Run。
   *
   * @param runId Run ID。
   * @param decision 上层 service 校验权限与状态后的决定。
   * @returns 决定后的 Run 状态（继续迭代可能再次进入 `waiting_human`）。
   * @throws {@link HarnessRunError} Run 不在 `waiting_human`、已有不同决定或已终态时抛出。
   */
  public async resumeProductionRun(runId: string, decision: HumanGateDecision): Promise<ProductionRunResult> {
    const run = await this.requireRun(runId);
    const checkpoint = await this.requireCheckpoint(runId);
    if (isTerminalRunStatus(run.status)) {
      // 同一决定的幂等重放：返回已有终态结果，不重复写状态或发布。
      if (checkpoint.gate !== null && checkpoint.gate.decisionId === decision.decisionId) {
        return toProductionResult(runId, run.status, checkpoint, null);
      }
      throw new HarnessRunError('run_terminal', `Run ${runId} 已终态：${run.status}`);
    }
    const gate = checkpoint.gate;
    if (gate === null || run.status !== 'waiting_human') {
      throw new HarnessRunError('run_not_waiting_human', `Run ${runId} 不在 waiting_human`);
    }
    if (gate.decisionId !== null) {
      if (gate.decisionId === decision.decisionId) {
        return toProductionResult(runId, run.status, checkpoint, null);
      }
      throw new HarnessRunError('run_not_waiting_human', `Run ${runId} 已有不同闸门决定，拒绝重复注入`);
    }
    const prepared = this.prepareFromCheckpoint(checkpoint);
    const controller = new AbortController();
    this.activeControllers.set(runId, controller);
    const context = createRunExecutionContext(this.deps, {
      runId,
      kind: 'production',
      host: 'production',
      spec: prepared.spec,
      snapshot: prepared.snapshot,
      toolDefs: prepared.toolDefs,
      messages: checkpoint.engine.transcript,
      controller,
      signal: controller.signal,
      startedAtMs: this.deps.clock.now().getTime(),
      restored: {
        turnIndex: checkpoint.engine.turnIndex,
        usage: checkpoint.engine.usage,
        artifactRefs: checkpoint.engine.artifactRefs,
        output: checkpoint.engine.output,
        outputText: checkpoint.engine.outputText,
        gate,
        stage: checkpoint.stage,
        callVersion: checkpoint.engine.callVersion,
        fallbackUsed: checkpoint.engine.fallbackUsed,
        stepSeq: checkpoint.engine.stepSeq,
        revisionCount: checkpoint.engine.revisionCount,
        repairCount: checkpoint.engine.repairCount,
      },
    });
    try {
      context.gate = { ...gate, decisionId: decision.decisionId };
      await recordHumanDecisionStep(this.deps, context, decision);
      const decidedCheckpoint = buildRunCheckpoint(context, this.deps.clock.now());
      if (decision.decision === 'rejected') {
        assertRunTransition('production', 'waiting_human', 'failed');
        const failure = createFailure('review_rejected', '人工/家庭拒绝，Run 失败且不发布', {
          retryable: false,
          details: { waitReason: gate.waitReason },
        });
        await this.deps.store.updateRun(runId, {
          status: 'failed',
          finishedAt: this.deps.clock.now(),
          failure,
          usage: context.budget.snapshotUsage(),
          ...(context.callVersion === null ? {} : { callVersion: context.callVersion }),
          fallbackUsed: context.fallbackUsed,
        });
        await this.deps.store.saveCheckpoint(decidedCheckpoint);
        return toProductionResult(runId, 'failed', decidedCheckpoint, failure);
      }
      if (decision.decision === 'approved') {
        assertRunTransition('production', 'waiting_human', 'done');
        await this.deps.store.updateRun(runId, {
          status: 'done',
          finishedAt: this.deps.clock.now(),
          usage: context.budget.snapshotUsage(),
          ...(context.callVersion === null ? {} : { callVersion: context.callVersion }),
          fallbackUsed: context.fallbackUsed,
          outputSummary: summarizeOutput(context),
        });
        await this.deps.store.saveCheckpoint(decidedCheckpoint);
        return toProductionResult(runId, 'done', decidedCheckpoint, null);
      }
      const revisionFailure = context.budget.beginRevision();
      if (revisionFailure !== null) {
        assertRunTransition('production', 'waiting_human', 'failed');
        await this.deps.store.updateRun(runId, {
          status: 'failed',
          finishedAt: this.deps.clock.now(),
          failure: revisionFailure,
          usage: context.budget.snapshotUsage(),
        });
        await this.deps.store.saveCheckpoint(decidedCheckpoint);
        return toProductionResult(runId, 'failed', decidedCheckpoint, revisionFailure);
      }
      context.gate = null;
      context.transcript.push({
        role: 'user',
        content: buildRevisionFeedback(decision),
      });
      assertRunTransition('production', 'waiting_human', 'running');
      await this.deps.store.updateRun(runId, {
        status: 'running',
        usage: context.budget.snapshotUsage(),
      });
      await this.deps.store.saveCheckpoint(buildRunCheckpoint(context, this.deps.clock.now()));
      const outcome = await this.runLoopSafely(context, this.executionTurnLimit);
      return await settleProductionRun(this.deps, context, outcome);
    } finally {
      this.activeControllers.delete(runId);
    }
  }

  /**
   * 取消 Run。
   *
   * @param runId Run ID。
   * @param reason 取消原因摘要（只记录字符数，不记录全文）。
   * @returns 取消后的状态；已终态时返回原状态。
   */
  public async cancelRun(runId: string, reason?: string): Promise<RunStatus> {
    const active = this.activeControllers.get(runId);
    if (active !== undefined) {
      active.abort();
      return 'canceled';
    }
    const run = await this.requireRun(runId);
    if (isTerminalRunStatus(run.status)) {
      return run.status;
    }
    const previousStatus = run.status;
    assertRunTransition(run.kind, run.status, 'canceled');
    const finishedAt = this.deps.clock.now();
    await this.deps.store.updateRun(runId, { status: 'canceled', finishedAt });
    if (run.kind === 'production') {
      const checkpoint = await this.deps.store.loadCheckpoint(runId);
      if (checkpoint !== null) {
        await this.deps.store.saveCheckpoint({
          ...checkpoint,
          savedAt: finishedAt.toISOString(),
        });
        // 排队期取消：Run 与 job 同事务置 canceled，不写 run_steps。
        if (previousStatus !== 'queued') {
          await this.deps.store.appendStep({
            runId,
            seq: checkpoint.engine.stepSeq,
            type: 'stage',
            name: 'run.cancel',
            status: 'canceled',
            startedAt: finishedAt,
            finishedAt,
            data: { reasonChars: reason === undefined ? 0 : [...reason].length, previousStatus },
          });
        }
      }
    }
    return 'canceled';
  }

  /** 执行模型循环并兜底未知异常（转为结构化失败，避免半途状态）。 */
  private async runLoopSafely(context: RunExecutionContext, maxTurns: number): Promise<LoopOutcome> {
    try {
      return await executeModelLoop(context, { maxTurns });
    } catch (error: unknown) {
      return {
        kind: 'failed',
        failure: createFailure('provider_error', 'Harness 执行异常', {
          retryable: false,
          details: {
            reason: 'harness_exception',
            message: error instanceof Error ? sanitizeErrorMessage(error.message, 120) : 'unknown',
          },
        }),
      };
    }
  }

  /** 解析 Run 启动快照与工具集合。 */
  private prepare(
    request: StartRunRequest,
    kind: 'runtime' | 'production',
  ): { spec: RunSpec; snapshot: ProfileSnapshot; toolDefs: readonly ToolDefinition[] } {
    assertPromptBinding(request.promptBinding);
    const snapshot = this.deps.profiles.resolve(request.profileId, {
      ...(request.toolSwitches === undefined ? {} : { toolSwitches: request.toolSwitches }),
      ...(request.skillIds === undefined ? {} : { skillIds: request.skillIds }),
    });
    if (kind === 'runtime' && snapshot.profile.host !== 'runtime') {
      throw new HarnessRunError(
        'profile_host_mismatch',
        `Profile ${snapshot.profile.id} 不是运行时 Profile，不能由 API 同步执行`,
      );
    }
    if (kind === 'production' && snapshot.profile.host !== 'production') {
      throw new HarnessRunError(
        'profile_host_mismatch',
        `Profile ${snapshot.profile.id} 不是生产 Profile，不能由 Worker 持久执行`,
      );
    }
    if (kind === 'runtime' && request.scope.kind !== 'family') {
      throw new HarnessRunError('invalid_request', '运行时 Run 必须使用家庭作用域');
    }
    const outputSchema = request.outputSchema ?? null;
    if (outputSchema !== null) {
      try {
        assertSupportedJsonSchema(outputSchema);
      } catch (error: unknown) {
        throw new HarnessRunError(
          'invalid_request',
          `输出 schema 不受支持：${error instanceof Error ? error.message : 'unknown'}`,
        );
      }
    }
    const spec: RunSpec = {
      capability: snapshot.profile.capability,
      profileId: snapshot.profile.id,
      profileVersion: snapshot.profile.version,
      promptBinding: request.promptBinding,
      outputSchema,
      toolSwitches: request.toolSwitches ?? {},
      skillIds: request.skillIds ?? [],
      scope: request.scope,
      budget: mergeBudget(snapshot.profile.budget, request.budget),
    };
    return { spec, snapshot, toolDefs: this.resolveToolDefinitions(snapshot) };
  }

  /** 从检查点恢复快照与工具集合（版本随 Run 固定）。 */
  private prepareFromCheckpoint(checkpoint: RunCheckpoint): {
    spec: RunSpec;
    snapshot: ProfileSnapshot;
    toolDefs: readonly ToolDefinition[];
  } {
    const spec = checkpoint.engine.spec;
    const snapshot = this.deps.profiles.resolve(spec.profileId, {
      toolSwitches: spec.toolSwitches,
      skillIds: checkpoint.engine.loadedSkillIds,
    });
    return { spec, snapshot, toolDefs: this.resolveToolDefinitions(snapshot) };
  }

  /** 解析可见工具定义，并保证会话级 `tool.result.read` 始终可用。 */
  private resolveToolDefinitions(snapshot: ProfileSnapshot): readonly ToolDefinition[] {
    const visible = this.deps.tools.resolveVisible(snapshot.visibleToolNames, snapshot.profile.host);
    if (visible.some((tool) => tool.name === TOOL_RESULT_READ_NAME)) {
      return visible;
    }
    return [...visible, this.deps.tools.get(TOOL_RESULT_READ_NAME)];
  }

  /** 读取 Run 状态；不存在抛错。 */
  private async requireRun(runId: string) {
    const run = await this.deps.store.loadRun(runId);
    if (run === null) {
      throw new HarnessRunError('run_not_found', `Run 不存在：${runId}`);
    }
    return run;
  }

  /** 读取检查点；不存在抛错。 */
  private async requireCheckpoint(runId: string): Promise<RunCheckpoint> {
    const checkpoint = await this.deps.store.loadCheckpoint(runId);
    if (checkpoint === null) {
      throw new HarnessRunError('checkpoint_missing', `Run 检查点不存在：${runId}`);
    }
    return checkpoint;
  }

}

/** 构造要求修订的反馈消息；只回填结构化意见摘要，不含敏感全文。 */
function buildRevisionFeedback(decision: HumanGateDecision): string {
  const notes = decision.notes === undefined ? '' : sanitizeErrorMessage(decision.notes, 1_500);
  const issues = Array.isArray(decision.issues)
    ? `\n结构化问题：${JSON.stringify(decision.issues).slice(0, 1_000)}`
    : '';
  return `人工要求修订（decisionId=${decision.decisionId}）。意见：${
    notes.length === 0 ? '未提供文字意见，请按结构化问题修正。' : notes
  }${issues}\n请输出修正后的完整结果。`;
}
