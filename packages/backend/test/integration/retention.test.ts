/**
 * 保留策略清理集成测试（L2）：终结态任务/Run、job_events/run_steps 级联、幂等键过期与安全保留期、
 * 分批与重复执行幂等、进行中/未过期/人工闸门永久保留、等待人工 Run 的 job 不被级联清理。
 */
import { randomUUID } from 'node:crypto';

import type { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import type { SqlExecutor } from '../../src/db/query';
import {
  deleteExpiredIdempotencyKeys,
  deleteTerminalJobs,
  retentionCutoff,
} from '../../src/jobs/retention';
import { deleteTerminalRuns, runsRetentionCutoff } from '../../src/runs/retention';
import { cleanJobTables, closeTestPool, prepareMigratedDatabase } from '../support/database-fixture';

let pool: Pool;
let executor: SqlExecutor;

const DAY_MS = 24 * 60 * 60 * 1_000;

/** 相对当前时刻的日期。 */
function daysAgo(days: number): Date {
  return new Date(Date.now() - days * DAY_MS);
}

/** 插入任务（返回 id）。 */
async function insertJob(status: string, finishedDaysAgo: number): Promise<string> {
  const id = randomUUID();
  const finishedAt = status === 'queued' || status === 'running' ? null : daysAgo(finishedDaysAgo);
  await pool.query(
    `INSERT INTO jobs (id, type, payload, status, max_attempts, created_at, updated_at, finished_at)
     VALUES ($1, 'ops.cleanup', '{}'::jsonb, $2, 3, $3, $3, $4)`,
    [id, status, daysAgo(finishedDaysAgo), finishedAt],
  );
  return id;
}

/** 插入任务事件。 */
async function insertJobEvent(jobId: string, seq: number): Promise<void> {
  await pool.query(
    "INSERT INTO job_events (job_id, seq, event, data) VALUES ($1, $2, 'done', '{}'::jsonb)",
    [jobId, seq],
  );
}

/** 插入 Run。 */
async function insertRun(status: string, finishedDaysAgo: number): Promise<string> {
  const id = randomUUID();
  const finishedAt = status === 'queued' || status === 'running' || status === 'waiting_human' ? null : daysAgo(finishedDaysAgo);
  await pool.query(
    `INSERT INTO runs (id, kind, profile, status, input, created_at, updated_at, finished_at)
     VALUES ($1, 'runtime', 'test', $2, '{}'::jsonb, $3, $3, $4)`,
    [id, status, daysAgo(finishedDaysAgo), finishedAt],
  );
  return id;
}

/** 插入 Run 步骤。 */
async function insertRunStep(runId: string, seq: number): Promise<void> {
  await pool.query(
    "INSERT INTO run_steps (id, run_id, seq, type, data) VALUES ($1, $2, $3, 'stage', '{}'::jsonb)",
    [randomUUID(), runId, seq],
  );
}

/** 插入幂等键。 */
async function insertIdempotencyKey(expiresDaysFromNow: number, createdDaysAgo: number): Promise<string> {
  const id = randomUUID();
  await pool.query(
    `INSERT INTO idempotency_keys
       (id, endpoint, key, request_hash, status_code, response_body, created_at, expires_at)
     VALUES ($1, 'POST /x', $2, $3, 200, '{}'::jsonb, $4, $5)`,
    [
      id,
      `key-${id}`,
      Buffer.from('hash'),
      daysAgo(createdDaysAgo),
      new Date(Date.now() + expiresDaysFromNow * DAY_MS),
    ],
  );
  return id;
}

/** 读取剩余任务 id。 */
async function remainingJobIds(table = 'jobs'): Promise<Set<string>> {
  const result = await pool.query<{ id: string }>(`SELECT id FROM ${table}`);
  return new Set(result.rows.map((row) => row.id));
}

beforeAll(async () => {
  pool = await prepareMigratedDatabase();
  executor = { query: pool.query.bind(pool) };
});

beforeEach(async () => {
  await cleanJobTables(pool);
});

afterAll(async () => {
  await closeTestPool(pool);
});

describe('jobs 保留清理', () => {
  it('只删除超期终结态任务；进行中/未过期保留；分批且重复执行幂等', async () => {
    const oldDone = await insertJob('done', 40);
    const oldDead = await insertJob('dead', 41);
    const oldCanceled = await insertJob('canceled', 45);
    const recentDone = await insertJob('done', 1);
    const queuedOld = await insertJob('queued', 50);
    const runningOld = await insertJob('running', 50);
    await insertJobEvent(oldDone, 1);
    await insertJobEvent(recentDone, 1);
    await insertJobEvent(queuedOld, 1);

    const cutoff = retentionCutoff(new Date(), 30);
    expect(await deleteTerminalJobs(executor, cutoff, 2)).toBe(2);
    expect(await deleteTerminalJobs(executor, cutoff, 2)).toBe(1);
    expect(await deleteTerminalJobs(executor, cutoff, 2)).toBe(0);

    const remaining = await remainingJobIds();
    expect(remaining).toEqual(new Set([recentDone, queuedOld, runningOld]));
    const events = await pool.query<{ job_id: string }>('SELECT job_id FROM job_events');
    expect(new Set(events.rows.map((row) => row.job_id))).toEqual(new Set([recentDone, queuedOld]));
    void oldDead;
    void oldCanceled;
  });
});

describe('jobs 人工闸门豁免', () => {
  it('仍挂着 waiting_human Run 的终结 job 不被清理；已结算 Run 的 job 可正常清理', async () => {
    const waitingJob = await insertJob('done', 40);
    const settledJob = await insertJob('done', 41);
    await pool.query(
      `INSERT INTO runs (id, job_id, kind, profile, status, input)
       VALUES ($1, $2, 'runtime', 'test', 'waiting_human', '{}'::jsonb)`,
      [randomUUID(), waitingJob],
    );
    await pool.query(
      `INSERT INTO runs (id, job_id, kind, profile, status, input)
       VALUES ($1, $2, 'runtime', 'test', 'done', '{}'::jsonb)`,
      [randomUUID(), settledJob],
    );

    const cutoff = retentionCutoff(new Date(), 30);
    expect(await deleteTerminalJobs(executor, cutoff, 10)).toBe(1);
    const remaining = await remainingJobIds();
    expect(remaining.has(waitingJob)).toBe(true);
    expect(remaining.has(settledJob)).toBe(false);
  });
});

describe('runs 保留清理', () => {
  it('只删除超期终结态 Run；waiting_human/进行中/未过期保留；run_steps 级联', async () => {
    const oldDone = await insertRun('done', 100);
    const oldFailed = await insertRun('failed', 120);
    const oldCanceled = await insertRun('canceled', 130);
    const recentDone = await insertRun('done', 2);
    const waiting = await insertRun('waiting_human', 200);
    const running = await insertRun('running', 200);
    await insertRunStep(oldDone, 1);
    await insertRunStep(recentDone, 1);
    await insertRunStep(waiting, 1);

    const cutoff = runsRetentionCutoff(new Date(), 90);
    expect(await deleteTerminalRuns(executor, cutoff, 2)).toBe(2);
    expect(await deleteTerminalRuns(executor, cutoff, 2)).toBe(1);
    expect(await deleteTerminalRuns(executor, cutoff, 2)).toBe(0);

    const remaining = await remainingJobIds('runs');
    expect(remaining).toEqual(new Set([recentDone, waiting, running]));
    const steps = await pool.query<{ run_id: string }>('SELECT run_id FROM run_steps');
    expect(new Set(steps.rows.map((row) => row.run_id))).toEqual(new Set([recentDone, waiting]));
    void oldFailed;
    void oldCanceled;
  });
});

describe('幂等键保留清理', () => {
  it('过期键与超过安全保留期的键删除；未过期且新鲜的键保留；重复执行幂等', async () => {
    const expired = await insertIdempotencyKey(-1, 5);
    const ancientFuture = await insertIdempotencyKey(30, 40);
    const freshFuture = await insertIdempotencyKey(1, 1);

    const now = new Date();
    const maxAgeCutoff = new Date(now.getTime() - 7 * DAY_MS);
    expect(await deleteExpiredIdempotencyKeys(executor, now, maxAgeCutoff, 10)).toBe(2);
    expect(await deleteExpiredIdempotencyKeys(executor, now, maxAgeCutoff, 10)).toBe(0);

    const remaining = await remainingJobIds('idempotency_keys');
    expect(remaining).toEqual(new Set([freshFuture]));
    void expired;
    void ancientFuture;
  });
});
