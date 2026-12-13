/**
 * Run 预算跟踪器测试。
 *
 * 覆盖：模型/工具调用计数、成本与时长上限、输出修复与修订额度、检查点计数恢复。
 */
import { describe, expect, it } from 'vitest';

import { EMPTY_RUN_USAGE } from '../contracts/run.js';
import type { RunBudgetLimits } from '../contracts/profile.js';
import { RunBudgetTracker } from './budget.js';

/** 基础预算。 */
const LIMITS: RunBudgetLimits = {
  maxModelCalls: 2,
  maxToolCalls: 3,
  maxCostMicros: 100,
  maxDurationMs: 1_000,
  maxRevisions: 1,
  maxOutputRepairAttempts: 1,
};

/** 构造跟踪器。 */
function createTracker(overrides: Partial<RunBudgetLimits> = {}, startedAtMs = 0): RunBudgetTracker {
  return new RunBudgetTracker({ ...LIMITS, ...overrides }, EMPTY_RUN_USAGE, startedAtMs);
}

describe('RunBudgetTracker', () => {
  it('记录模型调用用量并按上限判断', () => {
    const tracker = createTracker();
    expect(tracker.canCallModel(0)).toBeNull();
    expect(tracker.recordModelCall({ inputTokens: 10, outputTokens: 5, imageCount: 0 }, 20, 10)).toBeNull();
    expect(tracker.usage).toMatchObject({ modelCalls: 1, inputTokens: 10, outputTokens: 5, costMicros: 20 });
    expect(tracker.recordModelCall({ inputTokens: 1, outputTokens: 1, imageCount: 0 }, 10, 20)).toBeNull();
    const failure = tracker.canCallModel(30);
    expect(failure?.code).toBe('budget_exceeded');
    expect(failure?.details).toMatchObject({ limit: 'maxModelCalls', max: 2, used: 2 });
  });

  it('成本超限在记录后立即失败', () => {
    const tracker = createTracker();
    const failure = tracker.recordModelCall({ inputTokens: 10, outputTokens: 5, imageCount: 0 }, 150, 10);
    expect(failure?.code).toBe('budget_exceeded');
    expect(failure?.details).toMatchObject({ limit: 'maxCostMicros' });
  });

  it('时长超限在调用前与记录后都会发现', () => {
    const tracker = createTracker();
    expect(tracker.canCallModel(1_500)?.code).toBe('budget_exceeded');
    const tracker2 = createTracker({ maxDurationMs: null });
    expect(tracker2.canCallModel(10 ** 9)).toBeNull();
  });

  it('工具调用计数与上限', () => {
    const tracker = createTracker();
    expect(tracker.recordToolCall(0)).toBeNull();
    expect(tracker.recordToolCall(0)).toBeNull();
    expect(tracker.recordToolCall(0)).toBeNull();
    expect(tracker.usage.toolCalls).toBe(3);
    const failure = tracker.canCallTool(0);
    expect(failure?.code).toBe('budget_exceeded');
    expect(failure?.details).toMatchObject({ limit: 'maxToolCalls' });
  });

  it('修订额度用完返回 revision_limit', () => {
    const tracker = createTracker();
    expect(tracker.beginRevision()).toBeNull();
    expect(tracker.revisionCount).toBe(1);
    const failure = tracker.beginRevision();
    expect(failure?.code).toBe('revision_limit');
    expect(failure?.retryable).toBe(false);
  });

  it('输出修复额度与检查点计数恢复', () => {
    const tracker = createTracker();
    expect(tracker.canRepairOutput()).toBe(true);
    tracker.recordRepairOutput();
    expect(tracker.canRepairOutput()).toBe(false);
    tracker.restoreCounters(1, 1);
    expect(tracker.revisionCount).toBe(1);
    expect(tracker.repairCount).toBe(1);
    expect(tracker.canRepairOutput()).toBe(false);
  });

  it('snapshotUsage 返回副本，外部修改不影响内部累计', () => {
    const tracker = createTracker();
    tracker.recordModelCall({ inputTokens: 1, outputTokens: 2, imageCount: 0 }, 3, 0);
    const snapshot = tracker.snapshotUsage();
    expect(snapshot).toEqual({ modelCalls: 1, toolCalls: 0, inputTokens: 1, outputTokens: 2, imageCount: 0, costMicros: 3 });
    const mutated = { ...snapshot, modelCalls: 99 };
    expect(tracker.usage.modelCalls).toBe(1);
    expect(mutated.modelCalls).toBe(99);
  });
});
