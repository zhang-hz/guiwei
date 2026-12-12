/**
 * Clay 生成任务失败收敛测试：诊断详情持久化与终态顺序。
 *
 * 覆盖：
 * 1) 失败先追加阶段步骤/清理，再迁移 Run 终态，避免终态 Run 拒绝 appendStep；
 * 2) 墙钟预算详情归一为 usedMs/maxMs，并补阶段与任务尝试次数；
 * 3) 清理/步骤写入失败不阻断 Run 收敛；
 * 4) 取消路径仍只调用 cancel，不写 failed。
 *
 * 边界：只使用 fake deps/context，不连数据库、不调用模型、不执行真实清理。
 */
import { describe, expect, it } from 'vitest';

import { JobExecutionError } from '../../jobs/errors.js';
import type { JobHandlerContext } from '../../jobs/types.js';
import type { RunErrorInfo, RunRow } from '../../runs/types.js';
import type { ClayGenerationJobDeps } from './generation-deps.js';
import { failClayJob, type FailClayJobOptions } from './generation-support.js';

/** 最小 production Run 行（`failClayJob` 只读取 id）。 */
const RUN = { id: 'run-1' } as RunRow;

/** 构造记录调用顺序的 fake deps。 */
function makeDeps(options: { readonly appendFails?: boolean } = {}): {
  readonly deps: ClayGenerationJobDeps;
  readonly order: string[];
  readonly steps: { readonly type: string; readonly data: Readonly<Record<string, unknown>> }[];
  readonly failures: RunErrorInfo[];
  readonly canceled: string[];
  readonly cleared: string[];
  readonly workspaceCleared: string[];
} {
  const order: string[] = [];
  const steps: { readonly type: string; readonly data: Readonly<Record<string, unknown>> }[] = [];
  const failures: RunErrorInfo[] = [];
  const canceled: string[] = [];
  const cleared: string[] = [];
  const workspaceCleared: string[] = [];
  const deps = {
    runs: {
      async appendStep(_tx, _runId, input) {
        order.push('appendStep');
        if (options.appendFails === true) throw new Error('run 已终态');
        steps.push(input);
        return steps.length;
      },
      async clearCheckpoint(_tx, runId) {
        order.push('clearCheckpoint');
        cleared.push(runId);
        return {};
      },
      async fail(runId, error) {
        order.push('fail');
        failures.push(error);
        return {};
      },
      async cancel(runId) {
        order.push('cancel');
        canceled.push(runId);
        return {};
      },
    },
    workspace: {
      async clear(_tx, runId) {
        order.push('workspace.clear');
        workspaceCleared.push(runId);
      },
    },
  } as unknown as ClayGenerationJobDeps;
  return { deps, order, steps, failures, canceled, cleared, workspaceCleared };
}

/** 构造 Worker 任务上下文（attempts/maxAttempts 参与错误详情）。 */
function makeContext(attempts = 2, maxAttempts = 3): JobHandlerContext {
  return {
    job: {
      id: 'job-1',
      type: 'clay.generate',
      payload: {},
      familyId: 'fam-1',
      attempts,
      maxAttempts,
      idempotencyKey: null,
    },
    async withTransaction(work) {
      return work({} as never);
    },
  } as unknown as JobHandlerContext;
}

/** 墙钟预算失败参数。 */
const BUDGET_FAILURE: FailClayJobOptions = {
  code: 'MODEL_BUDGET_EXCEEDED',
  message: '执行墙钟预算耗尽',
  retryable: false,
  stage: 'rendering',
  details: { limit: 'maxDurationMs', max: 1_800_000, used: 2_079_854, modelCalls: 6, repairRounds: 0 },
};

describe('failClayJob 终态顺序与诊断详情', () => {
  it('先追加步骤/清理再置 failed，并把预算详情写入 Run/Job 错误与步骤', async () => {
    const { deps, order, steps, failures, cleared, workspaceCleared } = makeDeps();
    const context = makeContext(2, 3);

    const thrown = await failClayJob(deps, context, RUN, BUDGET_FAILURE).catch(
      (error: unknown) => error,
    );
    expect(thrown).toBeInstanceOf(JobExecutionError);
    expect(thrown).toMatchObject({ details: { usedMs: 2_079_854, attempts: 2, stage: 'rendering' } });

    expect(order).toEqual(['appendStep', 'clearCheckpoint', 'workspace.clear', 'fail']);
    expect(cleared).toEqual([RUN.id]);
    expect(workspaceCleared).toEqual([RUN.id]);

    expect(steps).toHaveLength(1);
    expect(steps[0]?.type).toBe('stage');
    expect(steps[0]?.data).toMatchObject({
      stage: 'rendering',
      code: 'MODEL_BUDGET_EXCEEDED',
      details: { usedMs: 2_079_854, maxMs: 1_800_000 },
    });

    expect(failures).toHaveLength(1);
    expect(failures[0]).toMatchObject({
      code: 'MODEL_BUDGET_EXCEEDED',
      message: '执行墙钟预算耗尽',
      retryable: false,
      details: {
        limit: 'maxDurationMs',
        max: 1_800_000,
        used: 2_079_854,
        usedMs: 2_079_854,
        maxMs: 1_800_000,
        stage: 'rendering',
        attempts: 2,
        maxAttempts: 3,
        modelCalls: 6,
        repairRounds: 0,
      },
    });
  });

  it('步骤/清理失败不阻断 Run 终态收敛', async () => {
    const { deps, order, failures } = makeDeps({ appendFails: true });
    await expect(failClayJob(deps, makeContext(1, 2), RUN, BUDGET_FAILURE)).rejects.toBeInstanceOf(
      JobExecutionError,
    );
    expect(order).toEqual(['appendStep', 'fail']);
    expect(failures).toHaveLength(1);
    expect(failures[0]).toMatchObject({ code: 'MODEL_BUDGET_EXCEEDED' });
  });

  it('取消路径只调用 cancel，不写 failed；详情仍保留阶段与尝试次数', async () => {
    const { deps, order, failures, canceled } = makeDeps();
    const thrown = await failClayJob(deps, makeContext(1, 2), RUN, {
      code: 'MODEL_CANCELED',
      message: '生成已取消',
      retryable: false,
      stage: 'authoring',
      canceled: true,
    }).catch((error: unknown) => error);

    expect(thrown).toBeInstanceOf(JobExecutionError);
    expect(thrown).toMatchObject({
      code: 'MODEL_CANCELED',
      details: { stage: 'authoring', attempts: 1, maxAttempts: 2 },
    });
    expect(order).toEqual(['appendStep', 'clearCheckpoint', 'workspace.clear', 'cancel']);
    expect(canceled).toEqual([RUN.id]);
    expect(failures).toHaveLength(0);
  });
});
