import { randomUUID } from 'node:crypto';

import type { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import type { UnitOfWork } from '../../src/db/uow';
import { createUnitOfWork } from '../../src/db/uow';
import { JobExecutionError } from '../../src/jobs/errors';
import { JobsService } from '../../src/jobs/service';
import type { JobHandler, JobHandlerContext } from '../../src/jobs/types';
import { WorkerRuntime } from '../../src/jobs/worker';
import { createSilentLogger } from '../../src/observability/logger';
import { RunsService } from '../../src/runs/service';
import type { JobType } from '@guiwei/shared';
import {
  cleanJobTables,
  closeTestPool,
  createFamilyFixture,
  prepareMigratedDatabase,
} from '../support/database-fixture';

/**
 * Worker 运行时集成测试（L2）：任务分派、进度、完成、失败死信、超时、取消与优雅停机释放。
 *
 * 使用真实数据库与真实 WorkerRuntime（`runOnce` 单步执行保证确定性），不启动轮询循环；
 * 时间相关场景通过运行参数显式收紧（如 jobTimeoutMs=100）。
 */

interface Deferred<T> {
  readonly promise: Promise<T>;
  resolve(value: T): void;
}

/** 创建可手动结算的 Promise（用于同步 handler 与测试）。 */
function createDeferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}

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

/** 可配置的最小 handler 集合。 */
function createHandlers(overrides: Partial<Record<JobType, JobHandler>> = {}): ReadonlyMap<JobType, JobHandler> {
  const handlers = new Map<JobType, JobHandler>();
  handlers.set('ops.cleanup', async (context: JobHandlerContext) => {
    await context.progress({ stage: 'scanning', progress: 40, message: '扫描' });
    return { result: { cleaned: 2 } };
  });
  for (const [type, handler] of Object.entries(overrides) as Array<[JobType, JobHandler]>) {
    handlers.set(type, handler);
  }
  return handlers;
}

/** 创建 WorkerRuntime（测试默认参数：不启轮询定时器）。 */
function createRuntime(handlers: ReadonlyMap<JobType, JobHandler>, options: {
  jobTimeoutMs?: number;
  shutdownGraceMs?: number;
} = {}): WorkerRuntime {
  return new WorkerRuntime({
    jobs,
    runs,
    uow,
    handlers,
    logger: createSilentLogger(),
    jobTimeoutMs: options.jobTimeoutMs ?? 10_000,
    shutdownGraceMs: options.shutdownGraceMs ?? 1_000,
    pollIntervalMs: 50,
    schedulers: [],
  });
}

describe('Worker 任务分派', () => {
  it('执行已注册 handler：进度可见、任务完成、统计正确', async () => {
    const enqueued = await uow.runSystem({ requestId: 'worker-dispatch' }, (tx) =>
      jobs.enqueue(tx, { type: 'ops.cleanup', payload: { targets: [] } }),
    );
    const runtime = createRuntime(createHandlers());

    expect(await runtime.runOnce()).toBe(true);

    const row = await jobs.getRow(enqueued.id);
    expect(row?.status).toBe('done');
    expect(row?.progress).toBe(100);
    expect(runtime.stats().processed).toBe(1);

    const events = await jobs.listEvents(enqueued.id, 0);
    expect(events.map((event) => event.event)).toEqual(['progress', 'progress', 'done']);
    expect(events[2]?.data).toMatchObject({ result: { cleaned: 2 } });
  });

  it('未注册 handler 的任务显式进入死信（JOB_HANDLER_MISSING）', async () => {
    const enqueued = await uow.runSystem({ requestId: 'worker-missing-handler' }, (tx) =>
      jobs.enqueue(tx, { type: 'clay.render', payload: {} }),
    );
    const runtime = createRuntime(createHandlers());

    expect(await runtime.runOnce()).toBe(true);

    const row = await jobs.getRow(enqueued.id);
    expect(row?.status).toBe('dead');
    expect(row?.last_error?.code).toBe('JOB_HANDLER_MISSING');
    expect(runtime.stats().failed).toBe(1);
  });

  it('可重试失败在达到 max_attempts 后进入死信', async () => {
    const enqueued = await uow.runSystem({ requestId: 'worker-fail' }, (tx) =>
      jobs.enqueue(tx, { type: 'ops.cleanup', payload: {}, maxAttempts: 1 }),
    );
    const runtime = createRuntime(
      createHandlers({
        'ops.cleanup': async () => {
          throw new JobExecutionError({ code: 'TEMPORARY', message: '临时失败', retryable: true });
        },
      }),
    );

    await runtime.runOnce();

    const row = await jobs.getRow(enqueued.id);
    expect(row?.status).toBe('dead');
    expect(row?.last_error?.code).toBe('TEMPORARY');
  });

  it('handler 超时后任务按可重试错误结算', async () => {
    const enqueued = await uow.runSystem({ requestId: 'worker-timeout' }, (tx) =>
      jobs.enqueue(tx, { type: 'ops.cleanup', payload: {}, maxAttempts: 1 }),
    );
    const runtime = createRuntime(
      createHandlers({
        'ops.cleanup': async (context) => {
          await new Promise<void>((resolve) => {
            context.signal.addEventListener('abort', () => resolve(), { once: true });
          });
        },
      }),
      { jobTimeoutMs: 100 },
    );

    await runtime.runOnce();

    const row = await jobs.getRow(enqueued.id);
    expect(row?.status).toBe('dead');
    expect(row?.last_error?.code).toBe('JOB_TIMEOUT');
  });
});

describe('Worker 取消与停机', () => {
  it('运行中取消：handler 检查点抛取消信号后任务结算 canceled', async () => {
    const family = await createFamilyFixture(pool);
    const enqueued = await uow.runSystem({ requestId: 'worker-cancel' }, (tx) =>
      jobs.enqueue(tx, {
        type: 'ops.cleanup',
        payload: {},
        familyId: family.familyId,
      }),
    );
    const started = createDeferred<void>();
    const release = createDeferred<void>();

    const runtime = createRuntime(
      createHandlers({
        'ops.cleanup': async (context) => {
          started.resolve();
          await release.promise;
          await context.progress({ stage: 'persisting', progress: 90 });
          return { result: { ok: true } };
        },
      }),
    );

    const runPromise = runtime.runOnce();
    await started.promise;
    const cancelResult = await jobs.cancel(enqueued.id, family.familyId);
    expect(cancelResult.action).toBe('cancel_requested');
    release.resolve();

    expect(await runPromise).toBe(true);
    const row = await jobs.getRow(enqueued.id);
    expect(row?.status).toBe('canceled');
  });

  it('优雅停机 abort 在途任务并释放回队列（attempts 不增加）', async () => {
    const enqueued = await uow.runSystem({ requestId: 'worker-shutdown' }, (tx) =>
      jobs.enqueue(tx, { type: 'ops.cleanup', payload: {} }),
    );
    const started = createDeferred<void>();

    const runtime = createRuntime(
      createHandlers({
        'ops.cleanup': async (context) => {
          started.resolve();
          await new Promise<void>((resolve) => {
            context.signal.addEventListener('abort', () => resolve(), { once: true });
          });
        },
      }),
      { shutdownGraceMs: 500 },
    );

    const runPromise = runtime.runOnce();
    await started.promise;
    const stats = await runtime.stop();
    await runPromise;

    const row = await jobs.getRow(enqueued.id);
    expect(row?.status).toBe('queued');
    expect(row?.attempts).toBe(0);
    expect(stats.released).toBe(1);
  });
});

describe('Worker 家庭作用域事务（withFamilyTransaction）', () => {
  it('家庭任务可用 owner 作用域写业务行', async () => {
    const family = await createFamilyFixture(pool);
    const enqueued = await uow.runSystem({ requestId: 'worker-family-tx' }, (tx) =>
      jobs.enqueue(tx, { type: 'ops.cleanup', payload: {}, familyId: family.familyId }),
    );
    const auditId = randomUUID();
    const runtime = createRuntime(
      createHandlers({
        'ops.cleanup': async (context) => {
          const familyId = context.job.familyId;
          if (familyId === null) {
            throw new Error('测试任务应带家庭');
          }
          await context.withFamilyTransaction(familyId, async (tx) => {
            await tx.query(
              `INSERT INTO audit_logs (id, family_id, actor_user_id, action, result, summary, created_at)
               VALUES ($1, $2, $3, $4, 'success', '{}'::jsonb, now())`,
              [auditId, familyId, family.userId, 'worker.test.family_write'],
            );
          });
          return { result: { ok: true } };
        },
      }),
    );

    expect(await runtime.runOnce()).toBe(true);
    const row = await jobs.getRow(enqueued.id);
    expect(row?.status).toBe('done');
    const audit = await pool.query<{ count: number }>(
      'SELECT count(*)::int AS count FROM audit_logs WHERE id = $1',
      [auditId],
    );
    expect(audit.rows[0]?.count).toBe(1);
  });

  it('跨家庭事务写被拒绝并进入死信（JOB_FAMILY_CROSS_ACCESS）', async () => {
    const family = await createFamilyFixture(pool);
    const enqueued = await uow.runSystem({ requestId: 'worker-family-cross' }, (tx) =>
      jobs.enqueue(tx, { type: 'ops.cleanup', payload: {}, familyId: family.familyId }),
    );
    const runtime = createRuntime(
      createHandlers({
        'ops.cleanup': async (context) => {
          await context.withFamilyTransaction(randomUUID(), async () => undefined);
        },
      }),
    );

    expect(await runtime.runOnce()).toBe(true);
    const row = await jobs.getRow(enqueued.id);
    expect(row?.status).toBe('dead');
    expect(row?.last_error?.code).toBe('JOB_FAMILY_CROSS_ACCESS');
    expect(runtime.stats().failed).toBe(1);
  });

  it('系统任务（family_id=NULL）不可开启家庭事务并进入死信', async () => {
    const enqueued = await uow.runSystem({ requestId: 'worker-family-null' }, (tx) =>
      jobs.enqueue(tx, { type: 'ops.cleanup', payload: {} }),
    );
    const runtime = createRuntime(
      createHandlers({
        'ops.cleanup': async (context) => {
          await context.withFamilyTransaction(randomUUID(), async () => undefined);
        },
      }),
    );

    expect(await runtime.runOnce()).toBe(true);
    const row = await jobs.getRow(enqueued.id);
    expect(row?.status).toBe('dead');
    expect(row?.last_error?.code).toBe('JOB_FAMILY_SCOPE_UNAVAILABLE');
  });
});
