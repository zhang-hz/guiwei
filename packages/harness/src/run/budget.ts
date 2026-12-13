/**
 * Run 预算跟踪：模型/工具调用次数、成本、时长、输出修复与修订次数。
 *
 * 职责：在 Run 内累计用量并在越限时返回结构化 `budget_exceeded` / `revision_limit` 失败；
 * 上限来自 Profile（可被 Host 收紧），参与检查点持久化，恢复后继续累计而不重复计费。
 *
 * 权威文档：`docs/architecture/implementation/model-and-ai.md` §4.2「修订有界」、§10.3「部署预算」；
 * 概念边界见 `docs/architecture/backend/ai-usage.md` §10「成本、配额与预算」。
 *
 * 约束：预算检查发生在每次外部调用之前与成本累加之后；超限立即终止，不产生新的外部费用。
 *
 * 维护归属：AI Harness 与网关（backend-platform）。
 */
import type { LlmUsage } from '../contracts/call.js';
import type { RunFailure } from '../contracts/failure.js';
import { createFailure } from '../contracts/failure.js';
import type { RunBudgetLimits } from '../contracts/profile.js';
import type { RunUsage } from '../contracts/run.js';

/** 校验预算上限；非法配置在 Run 启动时失败。 */
function assertLimits(limits: RunBudgetLimits): void {
  if (!Number.isInteger(limits.maxModelCalls) || limits.maxModelCalls < 1) {
    throw new Error('Run 预算 maxModelCalls 必须是 ≥1 的整数');
  }
  if (!Number.isInteger(limits.maxToolCalls) || limits.maxToolCalls < 1) {
    throw new Error('Run 预算 maxToolCalls 必须是 ≥1 的整数');
  }
  if (limits.maxCostMicros !== null && (!Number.isInteger(limits.maxCostMicros) || limits.maxCostMicros < 0)) {
    throw new Error('Run 预算 maxCostMicros 必须是非负整数或 null');
  }
  if (limits.maxDurationMs !== null && (!Number.isInteger(limits.maxDurationMs) || limits.maxDurationMs < 1)) {
    throw new Error('Run 预算 maxDurationMs 必须是正整数或 null');
  }
  if (!Number.isInteger(limits.maxRevisions) || limits.maxRevisions < 0) {
    throw new Error('Run 预算 maxRevisions 必须是非负整数');
  }
  if (!Number.isInteger(limits.maxOutputRepairAttempts) || limits.maxOutputRepairAttempts < 0) {
    throw new Error('Run 预算 maxOutputRepairAttempts 必须是非负整数');
  }
}

/**
 * Run 预算跟踪器；一次执行切片一个实例。
 *
 * @remarks 恢复执行时以检查点中的累计用量作为初始值，`startedAtMs` 取当前切片开始时间：
 * 人工闸门等待不计入时长预算，符合「闸门期间不占用 Worker」的设计。
 */
export class RunBudgetTracker {
  /** 预算上限（只读）。 */
  public readonly limits: RunBudgetLimits;

  private usageValue: RunUsage;
  private readonly startedAtMs: number;
  private revisions = 0;
  private repairs = 0;

  /**
   * @param limits 预算上限。
   * @param initialUsage 恢复时的累计用量；新 Run 使用零用量。
   * @param startedAtMs 当前执行切片开始时刻（毫秒时间戳）。
   */
  public constructor(limits: RunBudgetLimits, initialUsage: RunUsage, startedAtMs: number) {
    assertLimits(limits);
    this.limits = limits;
    this.usageValue = initialUsage;
    this.startedAtMs = startedAtMs;
  }

  /** 当前累计用量。 */
  public get usage(): RunUsage {
    return this.usageValue;
  }

  /** 已使用修订次数。 */
  public get revisionCount(): number {
    return this.revisions;
  }

  /** 已使用输出修复次数。 */
  public get repairCount(): number {
    return this.repairs;
  }

  /**
   * 恢复检查点中的修订/修复计数。
   *
   * @param revisions 已使用修订次数。
   * @param repairs 已使用输出修复次数。
   */
  public restoreCounters(revisions: number, repairs: number): void {
    this.revisions = Math.max(0, revisions);
    this.repairs = Math.max(0, repairs);
  }

  /** 当前执行切片已耗时，毫秒。 */
  public elapsedMs(nowMs: number): number {
    return Math.max(0, nowMs - this.startedAtMs);
  }

  /**
   * 模型调用前检查。
   *
   * @param nowMs 当前时刻毫秒时间戳。
   * @returns 预算耗尽时返回结构化失败；否则 `null`。
   */
  public canCallModel(nowMs: number): RunFailure | null {
    if (this.usageValue.modelCalls >= this.limits.maxModelCalls) {
      return this.budgetFailure('maxModelCalls', this.limits.maxModelCalls, this.usageValue.modelCalls);
    }
    return this.checkDuration(nowMs);
  }

  /**
   * 工具调用前检查。
   *
   * @param nowMs 当前时刻毫秒时间戳。
   * @returns 预算耗尽时返回结构化失败；否则 `null`。
   */
  public canCallTool(nowMs: number): RunFailure | null {
    if (this.usageValue.toolCalls >= this.limits.maxToolCalls) {
      return this.budgetFailure('maxToolCalls', this.limits.maxToolCalls, this.usageValue.toolCalls);
    }
    return this.checkDuration(nowMs);
  }

  /**
   * 记录一次成功的模型调用。
   *
   * @param usage 该次调用 token/图片用量。
   * @param costMicros 该次估算成本，微单位。
   * @param nowMs 当前时刻毫秒时间戳。
   * @returns 成本或时长超限时返回结构化失败；否则 `null`。
   */
  public recordModelCall(usage: LlmUsage, costMicros: number, nowMs: number): RunFailure | null {
    const current = this.usageValue;
    this.usageValue = {
      modelCalls: current.modelCalls + 1,
      toolCalls: current.toolCalls,
      inputTokens: current.inputTokens + usage.inputTokens,
      outputTokens: current.outputTokens + usage.outputTokens,
      imageCount: current.imageCount + usage.imageCount,
      costMicros: current.costMicros + costMicros,
    };
    if (this.limits.maxCostMicros !== null && this.usageValue.costMicros > this.limits.maxCostMicros) {
      return this.budgetFailure('maxCostMicros', this.limits.maxCostMicros, this.usageValue.costMicros);
    }
    return this.checkDuration(nowMs);
  }

  /**
   * 记录一次工具调用。
   *
   * @param nowMs 当前时刻毫秒时间戳。
   * @returns 时长超限时返回结构化失败；否则 `null`。
   */
  public recordToolCall(nowMs: number): RunFailure | null {
    const current = this.usageValue;
    this.usageValue = { ...current, toolCalls: current.toolCalls + 1 };
    return this.checkDuration(nowMs);
  }

  /** 是否还有输出修复重试额度。 */
  public canRepairOutput(): boolean {
    return this.repairs < this.limits.maxOutputRepairAttempts;
  }

  /** 记一次输出修复重试。 */
  public recordRepairOutput(): void {
    this.repairs += 1;
  }

  /**
   * 申请一次修订额度（人工要求修订后继续 AI 迭代）。
   *
   * @returns 超过修订上限时返回 `revision_limit` 失败；否则 `null` 并消耗一次额度。
   */
  public beginRevision(): RunFailure | null {
    if (this.revisions >= this.limits.maxRevisions) {
      return createFailure('revision_limit', '超过有界修订次数上限，终止并记录缺口', {
        retryable: false,
        details: { limit: this.limits.maxRevisions, used: this.revisions },
      });
    }
    this.revisions += 1;
    return null;
  }

  /** 复制当前累计用量（写入检查点/摘要）。 */
  public snapshotUsage(): RunUsage {
    return { ...this.usageValue };
  }

  /** 检查时长预算。 */
  private checkDuration(nowMs: number): RunFailure | null {
    if (this.limits.maxDurationMs === null) {
      return null;
    }
    const elapsed = this.elapsedMs(nowMs);
    if (elapsed > this.limits.maxDurationMs) {
      return this.budgetFailure('maxDurationMs', this.limits.maxDurationMs, elapsed);
    }
    return null;
  }

  /** 构造预算失败（details 只含数字摘要）。 */
  private budgetFailure(limitName: string, limit: number, used: number): RunFailure {
    return createFailure('budget_exceeded', `超出 Run 预算：${limitName}`, {
      retryable: false,
      details: { limit: limitName, max: limit, used },
    });
  }
}
