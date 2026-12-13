import type { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import type { UnitOfWork } from '../../src/db/uow';
import { createUnitOfWork } from '../../src/db/uow';
import { JobCanceledSignal } from '../../src/jobs/errors';
import { JobsService } from '../../src/jobs/service';
import { isTerminalJobStatus } from '../../src/jobs/types';
import {
  cleanJobTables,
  closeTestPool,
  createFamilyFixture,
  prepareMigratedDatabase,
} from '../support/database-fixture';

/**
 * 任务队列集成测试（L2）：入队/幂等/领取/进度/完成/重试退避/死信/取消/释放/启动恢复。
 *
 * 数据库：`guiwei_test` 空库全量迁移后的真实 schema（串行、连接 ≤4）；时间与抖动注入固定值，
 * 断言可复现。API 层映射（DTO/SSE）在 `apps/api` 测试覆盖。
 */

let pool: Pool;
let uow: UnitOfWork;
let jobs: JobsService;

/** 固定时钟：让退避时间可精确断言。 */
const FIXED_NOW = new Date('2026-11-09T08:00:00.000Z');

beforeAll(async () => {
  pool = await prepareMigratedDatabase();
  uow = createUnitOfWork({ pool });
  jobs = new JobsService({
    pool,
    uow,
    now: () => FIXED_NOW,
    random: () => 0,
  });
});

afterAll(async () => {
  await closeTestPool(pool);
});

beforeEach(async () => {
  await cleanJobTables(pool);
});

describe('任务入队与领取', () => {
  it('入队后处于 queued，领取后进入 running 并写 starting 事件', async () => {
    const enqueued = await uow.runSystem({ requestId: 'test-enqueue' }, (tx) =>
      jobs.enqueue(tx, { type: 'ops.cleanup', payload: { targets: [] } }),
    );
    expect(enqueued.status).toBe('queued');

    const claimed = await jobs.claim();
    expect(claimed).not.toBeNull();
    expect(claimed?.id).toBe(enqueued.id);
    expect(claimed?.attempts).toBe(1);

    const row = await pool.query<{ status: string; stage: string }>(
      'SELECT status, stage FROM jobs WHERE id = $1',
      [enqueued.id],
    );
    expect(row.rows[0]).toEqual({ status: 'running', stage: 'starting' });

    const events = await jobs.listEvents(enqueued.id, 0);
    expect(events.map((event) => event.event)).toEqual(['progress']);
    expect(events[0]?.data).toMatchObject({ stage: 'starting' });
  });

  it('相同幂等键的重复入队返回同一活跃任务', async () => {
    const first = await uow.runSystem({ requestId: 'test-idem-1' }, (tx) =>
      jobs.enqueue(tx, {
        type: 'ops.cleanup',
        payload: { targets: ['a'] },
        idempotencyKey: 'idem-key-0000000001',
      }),
    );
    const second = await uow.runSystem({ requestId: 'test-idem-2' }, (tx) =>
      jobs.enqueue(tx, {
        type: 'ops.cleanup',
        payload: { targets: ['b'] },
        idempotencyKey: 'idem-key-0000000001',
      }),
    );

    expect(second.id).toBe(first.id);
    const count = await pool.query<{ count: string }>('SELECT count(*)::text AS count FROM jobs');
    expect(count.rows[0]?.count).toBe('1');
  });
});

describe('进度与完成', () => {
  it('进度上报追加事件，完成后任务进入 done 且 DTO 携带结果', async () => {
    const enqueued = await uow.runSystem({ requestId: 'test-done' }, (tx) =>
      jobs.enqueue(tx, { type: 'ops.cleanup', payload: {} }),
    );
    await jobs.claim();

    await jobs.progress(enqueued.id, { stage: 'scanning', progress: 50, message: '扫描中' });
    await jobs.complete(enqueued.id, { result: { cleaned: 3 } });

    const row = await jobs.getRow(enqueued.id);
    expect(row?.status).toBe('done');
    expect(row?.progress).toBe(100);
    expect(row?.finished_at).not.toBeNull();
    expect(isTerminalJobStatus(row?.status ?? 'queued')).toBe(true);

    const dto = await jobs.getJobDto(enqueued.id, null);
    expect(dto?.message).toBe('扫描中');
    expect(dto?.result).toEqual({ cleaned: 3 });
    expect(dto?.stage).toBe('done');

    const events = await jobs.listEvents(enqueued.id, 0);
    expect(events.map((event) => `${event.event}:${event.seq}`)).toEqual([
      'progress:1',
      'progress:2',
      'done:3',
    ]);
  });

  it('进度事件序号在任务内严格递增，断线续传按 seq 过滤', async () => {
    const enqueued = await uow.runSystem({ requestId: 'test-seq' }, (tx) =>
      jobs.enqueue(tx, { type: 'ops.cleanup', payload: {} }),
    );
    await jobs.claim();
    await jobs.progress(enqueued.id, { stage: 'scanning', progress: 10 });
    const firstBatch = await jobs.listEvents(enqueued.id, 0);
    const afterSeq = firstBatch.at(-1)?.seq ?? 0;

    await jobs.progress(enqueued.id, { stage: 'persisting', progress: 80 });
    const resumed = await jobs.listEvents(enqueued.id, afterSeq);
    expect(resumed).toHaveLength(1);
    expect(resumed[0]?.data).toMatchObject({ stage: 'persisting' });
  });
});

describe('失败、重试与死信', () => {
  it('可重试失败按指数退避回到 queued，超过上限进入 dead', async () => {
    const enqueued = await uow.runSystem({ requestId: 'test-retry' }, (tx) =>
      jobs.enqueue(tx, {
        type: 'search.index.item',
        payload: { itemId: 'item-1' },
        maxAttempts: 2,
      }),
    );

    await jobs.claim();
    const firstFail = await jobs.fail(enqueued.id, {
      code: 'TEMPORARY',
      message: '临时错误',
      stage: 'indexing',
      retryable: true,
    });
    // search.index.item 退避基数 2s，随机源为 0 → run_at = now + 2000ms
    expect(firstFail?.outcome).toBe('retried');
    expect(firstFail?.retryAt?.toISOString()).toBe('2026-11-09T08:00:02.000Z');

    const retried = await jobs.getRow(enqueued.id);
    expect(retried?.status).toBe('queued');
    expect(retried?.attempts).toBe(1);
    expect(retried?.last_error?.code).toBe('TEMPORARY');

    // 退避时间基于注入的固定时钟，测试里把 run_at 拉回数据库当前时间以便再次领取。
    await pool.query('UPDATE jobs SET run_at = now() WHERE id = $1', [enqueued.id]);
    await jobs.claim();
    const secondFail = await jobs.fail(enqueued.id, {
      code: 'TEMPORARY',
      message: '仍然失败',
      stage: 'indexing',
      retryable: true,
    });
    expect(secondFail?.outcome).toBe('dead');

    const dead = await jobs.getRow(enqueued.id);
    expect(dead?.status).toBe('dead');
    expect(dead?.finished_at).not.toBeNull();
    const events = await jobs.listEvents(enqueued.id, 0);
    expect(events.map((event) => event.event)).toContain('error');
  });

  it('不可重试失败直接进入 dead', async () => {
    const enqueued = await uow.runSystem({ requestId: 'test-dead' }, (tx) =>
      jobs.enqueue(tx, { type: 'ops.cleanup', payload: {}, maxAttempts: 3 }),
    );
    await jobs.claim();
    const result = await jobs.fail(enqueued.id, {
      code: 'MODEL_VALIDATION_FAILED',
      message: '非法模型',
      stage: 'validating',
      retryable: false,
    });

    expect(result?.outcome).toBe('dead');
    const row = await jobs.getRow(enqueued.id);
    expect(row?.status).toBe('dead');
  });
});

describe('取消语义', () => {
  it('排队期取消直接置 canceled；终态再取消返回 409 错误码', async () => {
    const family = await createFamilyFixture(pool);
    const enqueued = await uow.runSystem({ requestId: 'test-cancel-queued' }, (tx) =>
      jobs.enqueue(tx, { type: 'ops.cleanup', payload: {}, familyId: family.familyId }),
    );

    const canceled = await jobs.cancel(enqueued.id, family.familyId);
    expect(canceled.action).toBe('canceled');
    expect(canceled.job.status).toBe('canceled');

    await expect(jobs.cancel(enqueued.id, family.familyId)).rejects.toMatchObject({
      code: 'JOB_NOT_CANCELABLE',
      statusCode: 409,
    });
  });

  it('运行期取消只登记请求，检查点抛 JobCanceledSignal 后结算 canceled', async () => {
    const family = await createFamilyFixture(pool);
    const enqueued = await uow.runSystem({ requestId: 'test-cancel-running' }, (tx) =>
      jobs.enqueue(tx, { type: 'ops.cleanup', payload: {}, familyId: family.familyId }),
    );
    await jobs.claim();

    const requested = await jobs.cancel(enqueued.id, family.familyId);
    expect(requested.action).toBe('cancel_requested');
    expect(requested.job.cancelRequestedAt).not.toBeNull();

    await expect(jobs.progress(enqueued.id, { stage: 'scanning', progress: 10 })).rejects.toBeInstanceOf(
      JobCanceledSignal,
    );

    const settled = await jobs.settleCanceled(enqueued.id);
    expect(settled).toBe(true);
    const row = await jobs.getRow(enqueued.id);
    expect(row?.status).toBe('canceled');
  });

  it('跨家庭取消按不存在处理（统一 404）', async () => {
    const family = await createFamilyFixture(pool);
    const otherFamily = await createFamilyFixture(pool);
    const enqueued = await uow.runSystem({ requestId: 'test-cross-family' }, (tx) =>
      jobs.enqueue(tx, { type: 'ops.cleanup', payload: {}, familyId: family.familyId }),
    );

    await expect(jobs.cancel(enqueued.id, otherFamily.familyId)).rejects.toMatchObject({
      code: 'NOT_FOUND',
      statusCode: 404,
    });
  });
});

describe('启动恢复与优雅停机释放', () => {
  it('release 把运行中任务放回 queued 且 attempts 回退', async () => {
    const enqueued = await uow.runSystem({ requestId: 'test-release' }, (tx) =>
      jobs.enqueue(tx, { type: 'ops.cleanup', payload: {} }),
    );
    await jobs.claim();
    expect(await jobs.release(enqueued.id)).toBe(true);

    const row = await jobs.getRow(enqueued.id);
    expect(row?.status).toBe('queued');
    expect(row?.attempts).toBe(0);
  });

  it('recover 把遗留 running 任务恢复为 queued', async () => {
    const enqueued = await uow.runSystem({ requestId: 'test-recover' }, (tx) =>
      jobs.enqueue(tx, { type: 'ops.cleanup', payload: {} }),
    );
    await jobs.claim();

    const recovered = await jobs.recover();
    expect(recovered).toBe(1);

    const row = await jobs.getRow(enqueued.id);
    expect(row?.status).toBe('queued');
    expect(row?.stage).toBeNull();
  });
});
