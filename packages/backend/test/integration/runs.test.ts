import type { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import type { UnitOfWork } from '../../src/db/uow';
import { createUnitOfWork } from '../../src/db/uow';
import { JobsService } from '../../src/jobs/service';
import { RunStateError } from '../../src/runs/errors';
import { RunsService } from '../../src/runs/service';
import {
  cleanJobTables,
  closeTestPool,
  prepareMigratedDatabase,
} from '../support/database-fixture';

/**
 * Run 基础设施集成测试（L2）：生产 Run 与 job 同事务、状态机与步骤、检查点、
 * 人工闸门迁移规则、运行时 Run 限制与启动恢复。
 *
 * 数据库：`guiwei_test` 全量迁移后的真实 schema；串行、连接 ≤4。
 */

let pool: Pool;
let uow: UnitOfWork;
let jobs: JobsService;
let runs: RunsService;

beforeAll(async () => {
  pool = await prepareMigratedDatabase();
  uow = createUnitOfWork({ pool });
  jobs = new JobsService({ pool, uow });
  runs = new RunsService({ pool, uow });
});

afterAll(async () => {
  await closeTestPool(pool);
});

beforeEach(async () => {
  await cleanJobTables(pool);
});

/** 入队一个系统任务并创建生产 Run（同事务）。 */
async function createJobWithProductionRun(): Promise<{ jobId: string; runId: string }> {
  return uow.runSystem({ requestId: 'test-production-run' }, async (tx) => {
    const job = await jobs.enqueue(tx, { type: 'clay.generate', payload: { entryId: 'entry-1' } });
    const run = await runs.createProductionRun(tx, {
      jobId: job.id,
      familyId: null,
      capability: 'model.author',
      profile: 'model.author',
      profileVersion: 1,
    });
    return { jobId: job.id, runId: run.id };
  });
}

describe('生产 Run 生命周期', () => {
  it('与 job 同事务创建（queued），claim 后变 running，步骤 seq 递增', async () => {
    const { jobId, runId } = await createJobWithProductionRun();

    const created = await runs.getById(runId);
    expect(created?.status).toBe('queued');
    expect(created?.kind).toBe('production');

    await jobs.claim();
    const running = await runs.getById(runId);
    expect(running?.status).toBe('running');

    await uow.runSystem({ requestId: 'test-steps' }, async (tx) => {
      await runs.appendStep(tx, runId, { type: 'stage', data: { stage: 'authoring' } });
      await runs.appendStep(tx, runId, { type: 'model', data: { model: 'deepseek-chat' } });
    });
    const steps = await runs.listSteps(runId);
    expect(steps.map((step) => step.seq)).toEqual([1, 2]);
    expect(steps.map((step) => step.type)).toEqual(['stage', 'model']);

    expect(await runs.getByJobId(jobId)).not.toBeNull();
  });

  it('保存检查点不改变状态', async () => {
    const { runId } = await createJobWithProductionRun();
    await jobs.claim();

    await uow.runSystem({ requestId: 'test-checkpoint' }, (tx) =>
      runs.saveCheckpoint(tx, runId, { phase: 'rendering', attempt: 1 }),
    );
    const run = await runs.getById(runId);
    expect(run?.status).toBe('running');
    expect(run?.checkpoint).toEqual({ phase: 'rendering', attempt: 1 });
  });

  it('启动恢复把 running 生产 Run 置 failed（WORKER_RESTART）', async () => {
    const { runId } = await createJobWithProductionRun();
    await jobs.claim();

    const failedCount = await runs.failRunningProductionRuns();
    expect(failedCount).toBe(1);

    const run = await runs.getById(runId);
    expect(run?.status).toBe('failed');
    expect(run?.error?.code).toBe('WORKER_RESTART');
  });
});

describe('人工闸门', () => {
  it('running → waiting_human → done（不需要继续修订）', async () => {
    const { runId } = await createJobWithProductionRun();
    await jobs.claim();

    await uow.runSystem({ requestId: 'test-gate-request' }, (tx) =>
      runs.requestHumanGate(tx, runId, {
        reason: 'family_preview',
        checkpoint: { phase: 'awaiting_preview' },
      }),
    );
    const waiting = await runs.getById(runId);
    expect(waiting?.status).toBe('waiting_human');
    expect(waiting?.waiting_reason).toBe('family_preview');

    const resolution = await uow.runSystem({ requestId: 'test-gate-resolve' }, (tx) =>
      runs.resolveHumanGate(tx, runId, { decision: 'approved', needsContinue: false }),
    );
    expect(resolution).toEqual({ nextStatus: 'done', requiresContinueJob: false });

    const done = await runs.getById(runId);
    expect(done?.status).toBe('done');
    expect(done?.output).toMatchObject({ decision: 'approved', needsContinue: false });
    expect(done?.finished_at).not.toBeNull();

    const steps = await runs.listSteps(runId);
    expect(steps.some((step) => (step.data as { event?: string }).event === 'gate_requested')).toBe(true);
    expect(steps.some((step) => (step.data as { event?: string }).event === 'gate_resolved')).toBe(true);

    await expect(
      uow.runSystem({ requestId: 'test-gate-again' }, (tx) =>
        runs.resolveHumanGate(tx, runId, { decision: 'approved', needsContinue: false }),
      ),
    ).rejects.toMatchObject({ code: 'RUN_NOT_WAITING_HUMAN', statusCode: 409 });
  });

  it('需要继续修订时回到 running 并提示入队 clay.continue', async () => {
    const { runId } = await createJobWithProductionRun();
    await jobs.claim();
    await uow.runSystem({ requestId: 'test-gate-request-2' }, (tx) =>
      runs.requestHumanGate(tx, runId, { reason: 'human_approval' }),
    );

    const resolution = await uow.runSystem({ requestId: 'test-gate-resolve-2' }, (tx) =>
      runs.resolveHumanGate(tx, runId, {
        decision: 'changes_requested',
        needsContinue: true,
        notes: '补充细节',
      }),
    );
    expect(resolution).toEqual({ nextStatus: 'running', requiresContinueJob: true });

    const run = await runs.getById(runId);
    expect(run?.status).toBe('running');
    expect(run?.waiting_reason).toBeNull();
  });

  it('非 waiting_human 的 Run 不能执行人工闸门动作', async () => {
    const { runId } = await createJobWithProductionRun();
    await jobs.claim();

    await expect(
      uow.runSystem({ requestId: 'test-gate-invalid' }, (tx) =>
        runs.resolveHumanGate(tx, runId, { decision: 'approved', needsContinue: false }),
      ),
    ).rejects.toMatchObject({ code: 'RUN_NOT_WAITING_HUMAN' });
  });
});

describe('运行时 Run', () => {
  it('只写摘要行：可结束为 done 且不写 run_steps', async () => {
    const created = await uow.runSystem({ requestId: 'test-runtime' }, (tx) =>
      runs.createRuntimeRun(tx, {
        familyId: null,
        capability: 'find.parse',
        profile: 'find.parse',
        callVersion: 'v1',
        input: { queryLength: 12 },
      }),
    );
    expect(created.kind).toBe('runtime');
    expect(created.status).toBe('running');

    const finished = await runs.finishRuntime(created.id, {
      status: 'done',
      output: { mode: 'keyword' },
    });
    expect(finished.status).toBe('done');
    expect(finished.output).toEqual({ mode: 'keyword' });

    await expect(
      uow.runSystem({ requestId: 'test-runtime-step' }, (tx) =>
        runs.appendStep(tx, created.id, { type: 'stage', data: {} }),
      ),
    ).rejects.toBeInstanceOf(RunStateError);
  });

  it('运行时 Run 不进入人工闸门', async () => {
    const created = await uow.runSystem({ requestId: 'test-runtime-gate' }, (tx) =>
      runs.createRuntimeRun(tx, {
        familyId: null,
        capability: 'storage_advice',
        profile: 'storage_advice',
      }),
    );

    await expect(
      uow.runSystem({ requestId: 'test-runtime-gate-2' }, (tx) =>
        runs.requestHumanGate(tx, created.id, { reason: 'human_approval' }),
      ),
    ).rejects.toBeInstanceOf(RunStateError);
  });
});
