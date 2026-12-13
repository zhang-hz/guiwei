import { randomUUID } from 'node:crypto';

import type { QueryResultRow } from 'pg';

import { acquireTransactionAdvisoryLock } from '../db/advisory-lock.js';
import type { SqlExecutor } from '../db/query.js';
import type {
  EnqueueJobInput,
  JobDetailRow,
  JobErrorInfo,
  JobEventName,
  JobEventRow,
  JobRow,
} from './types.js';

/**
 * 任务仓储：`jobs` / `job_events` 的唯一 SQL 出口。
 *
 * 职责：封装任务队列的全部 SQL（入队、领取、进度、结算、取消、恢复、事件读写），
 * 供 task 基础设施与 API 路由共用；其他模块不得直接对这两张表写 SQL（BIM-4）。
 *
 * 约束：
 * - 所有写入在调用方事务内执行（入队与业务写同事务；Worker 每个副作用一个短事务）。
 * - 领取使用 `FOR UPDATE SKIP LOCKED`（backend.md §7.2），单 Worker 下天然串行。
 * - `job_events.seq` 在单任务内严格递增；SSE `id` 直接使用该 seq 支持断线续传。
 * - 跨家庭可见性由上层（API）用 `family_id` 过滤；仓储不返回「不存在」与「无权限」的区分信息。
 *
 * 权威文档：`docs/architecture/implementation/backend.md` §7.2、§8.1；DDL：data-and-api §4.7。
 */

/** 任务详情查询：任务行 + 最近一次生产 Run + 最近进度/终态事件。 */
const JOB_DETAIL_SELECT = `
  SELECT j.*,
         r.id AS run_id,
         r.status AS run_status,
         r.waiting_reason AS waiting_reason,
         p.data AS progress_data,
         d.data AS done_data
    FROM jobs j
    LEFT JOIN LATERAL (
      SELECT id, status, waiting_reason
        FROM runs
       WHERE runs.job_id = j.id AND runs.kind = 'production'
       ORDER BY runs.created_at DESC
       LIMIT 1
    ) r ON true
    LEFT JOIN LATERAL (
      SELECT data FROM job_events
       WHERE job_events.job_id = j.id AND job_events.event = 'progress'
       ORDER BY seq DESC LIMIT 1
    ) p ON true
    LEFT JOIN LATERAL (
      SELECT data FROM job_events
       WHERE job_events.job_id = j.id AND job_events.event = 'done'
       ORDER BY seq DESC LIMIT 1
    ) d ON true
`;

/**
 * 查询任务详情。
 *
 * @param executor 事务或连接执行器。
 * @param jobId 任务 ID。
 * @returns 详情行；不存在时 null。
 */
export async function selectJobDetail(
  executor: SqlExecutor,
  jobId: string,
): Promise<JobDetailRow | null> {
  const result = await executor.query<JobDetailRow>(`${JOB_DETAIL_SELECT} WHERE j.id = $1`, [jobId]);
  return result.rows[0] ?? null;
}

/**
 * 按 ID 查询任务行（不含 Run/事件；Worker/服务内部使用）。
 *
 * @param executor 事务或连接执行器。
 * @param jobId 任务 ID。
 * @returns 任务行；不存在时 null。
 */
export async function selectJobRow(executor: SqlExecutor, jobId: string): Promise<JobRow | null> {
  const result = await executor.query<JobRow>('SELECT * FROM jobs WHERE id = $1', [jobId]);
  return result.rows[0] ?? null;
}

/**
 * 查询某任务最近一次事件序号。
 *
 * @param executor 事务或连接执行器。
 * @param jobId 任务 ID。
 * @returns 最大 seq；无事件时为 0。
 */
export async function selectLatestEventSeq(executor: SqlExecutor, jobId: string): Promise<number> {
  const result = await executor.query<{ seq: string }>(
    'SELECT COALESCE(MAX(seq), 0)::text AS seq FROM job_events WHERE job_id = $1',
    [jobId],
  );
  return Number(result.rows[0]?.seq ?? '0');
}

/**
 * 查询幂等键对应的活跃任务（queued/running）。
 *
 * @param executor 事务或连接执行器。
 * @param familyId 家庭 ID；系统任务为 null。
 * @param idempotencyKey 幂等键。
 * @returns 任务行；不存在时 null。
 */
export async function selectActiveJobByIdempotencyKey(
  executor: SqlExecutor,
  familyId: string | null,
  idempotencyKey: string,
): Promise<JobRow | null> {
  const result = await executor.query<JobRow>(
    `SELECT * FROM jobs
      WHERE family_id IS NOT DISTINCT FROM $1
        AND idempotency_key = $2
        AND status IN ('queued', 'running')
      ORDER BY created_at ASC
      LIMIT 1`,
    [familyId, idempotencyKey],
  );
  return result.rows[0] ?? null;
}

/**
 * 入队任务（幂等）。
 *
 * @remarks 幂等语义：
 * - 家庭任务依赖部分唯一索引 `uq_jobs_idem_active(family_id, idempotency_key)` 保证活跃任务不重复；
 * - 系统任务（`family_id IS NULL`）的唯一索引对 NULL 家庭不生效，因此先用事务级 advisory lock
 *   串行化同一幂等键，再查询活跃任务，避免 Worker 定时器重复入队。
 *
 * @param tx 系统作用域事务。
 * @param input 入队参数。
 * @returns 新建或已存在的活跃任务行。
 */
export async function insertJob(tx: SqlExecutor, input: EnqueueJobInput): Promise<JobRow> {
  const familyId = input.familyId ?? null;
  const idempotencyKey = input.idempotencyKey ?? null;

  if (idempotencyKey !== null && familyId === null) {
    await acquireTransactionAdvisoryLock(tx, `guiwei:job-idem:${idempotencyKey}`);
    const existing = await selectActiveJobByIdempotencyKey(tx, null, idempotencyKey);
    if (existing !== null) {
      return existing;
    }
  }

  const result = await tx.query<JobRow>(
    `INSERT INTO jobs
       (id, family_id, type, payload, priority, run_at, max_attempts, idempotency_key)
     VALUES ($1, $2, $3, $4::jsonb, $5, COALESCE($6::timestamptz, now()), $7, $8)
     ON CONFLICT (family_id, idempotency_key)
       WHERE idempotency_key IS NOT NULL AND status IN ('queued', 'running')
       DO NOTHING
     RETURNING *`,
    [
      randomUUID(),
      familyId,
      input.type,
      JSON.stringify(input.payload),
      input.priority ?? 0,
      // 缺省由数据库 now() 决定：避免应用与数据库时钟偏差导致刚入队任务暂时不可领取。
      input.runAt ?? null,
      input.maxAttempts ?? 3,
      idempotencyKey,
    ],
  );

  const inserted = result.rows[0];
  if (inserted !== undefined) {
    return inserted;
  }
  if (idempotencyKey === null) {
    throw new Error('任务入队冲突但无幂等键，属于不可达状态');
  }
  const existing = await selectActiveJobByIdempotencyKey(tx, familyId, idempotencyKey);
  if (existing === null) {
    throw new Error(`任务入队幂等冲突但未找到活跃任务：${idempotencyKey}`);
  }
  return existing;
}

/**
 * 追加一条任务事件并返回自增 seq。
 *
 * @param tx 事务执行器。
 * @param jobId 任务 ID。
 * @param event 事件名。
 * @param data SSE 数据体（progress/done/error 的 data 字段）。
 * @returns 新事件序号。
 */
export async function insertJobEvent(
  tx: SqlExecutor,
  jobId: string,
  event: JobEventName,
  data: Readonly<Record<string, unknown>>,
): Promise<number> {
  const result = await tx.query<{ seq: string }>(
    `INSERT INTO job_events (job_id, seq, event, data)
     SELECT $1, COALESCE(MAX(seq), 0) + 1, $2, $3::jsonb
       FROM job_events
      WHERE job_id = $1
     RETURNING seq`,
    [jobId, event, JSON.stringify(data)],
  );
  return Number(result.rows[0]?.seq ?? '0');
}

/**
 * 读取任务事件（按 seq 升序）。
 *
 * @param executor 事务/连接执行器。
 * @param jobId 任务 ID。
 * @param afterSeq 只返回 seq 大于该值的事件（SSE `Last-Event-ID` 续传）。
 * @param limit 单批上限。
 * @returns 事件列表。
 */
export async function selectJobEvents(
  executor: SqlExecutor,
  jobId: string,
  afterSeq: number,
  limit = 100,
): Promise<JobEventRow[]> {
  const result = await executor.query<JobEventRow>(
    `SELECT id::text AS id, job_id, seq, event, data, created_at
       FROM job_events
      WHERE job_id = $1 AND seq > $2
      ORDER BY seq ASC
      LIMIT $3`,
    [jobId, afterSeq, limit],
  );
  return result.rows;
}

/**
 * 领取下一个可执行任务（`FOR UPDATE SKIP LOCKED`）。
 *
 * @remarks 同一事务内完成：任务置 running、attempts+1、stage=starting；关联生产 Run 由 queued
 * 置 running；追加 `progress` 事件（stage=starting）。这是 §7.2 的领取 SQL 实现。
 *
 * @param tx 系统作用域事务。
 * @returns 领取到的任务行；无任务时 null。
 */
export async function claimNextJob(tx: SqlExecutor): Promise<JobRow | null> {
  const result = await tx.query<JobRow>(
    `WITH picked AS (
       SELECT id FROM jobs
        WHERE status = 'queued' AND run_at <= now()
        ORDER BY priority DESC, run_at ASC, id ASC
        FOR UPDATE SKIP LOCKED
        LIMIT 1
     )
     UPDATE jobs j
        SET status = 'running', attempts = j.attempts + 1, stage = 'starting', updated_at = now()
       FROM picked
      WHERE j.id = picked.id
      RETURNING j.*`,
  );
  const claimed = result.rows[0];
  if (claimed === undefined) {
    return null;
  }

  await tx.query(
    `UPDATE runs
        SET status = 'running', updated_at = now()
      WHERE job_id = $1 AND kind = 'production' AND status = 'queued'`,
    [claimed.id],
  );
  await insertJobEvent(tx, claimed.id, 'progress', {
    jobId: claimed.id,
    status: 'running',
    stage: 'starting',
    progress: 0,
    message: '开始执行',
  });
  return claimed;
}

/**
 * 更新任务进度字段。
 *
 * @param tx 事务执行器。
 * @param jobId 任务 ID。
 * @param stage 展示阶段。
 * @param progress 进度（0–100）；null 表示不修改。
 */
export async function updateJobProgress(
  tx: SqlExecutor,
  jobId: string,
  stage: string,
  progress: number | null,
): Promise<number | null> {
  const updated = await tx.query<{ progress: number }>(
    `UPDATE jobs
        SET stage = $2,
            progress = COALESCE($3::int, progress),
            updated_at = now()
      WHERE id = $1 AND status = 'running'
      RETURNING progress`,
    [jobId, stage, progress],
  );
  return updated.rows[0]?.progress ?? null;
}

/**
 * 读取取消请求时间（Worker 检查点使用）。
 *
 * @param tx 事务执行器。
 * @param jobId 任务 ID。
 * @returns 取消请求时间；未请求时为 null。
 */
export async function selectCancelRequestedAt(
  tx: SqlExecutor,
  jobId: string,
): Promise<Date | null> {
  const result = await tx.query<{ cancel_requested_at: Date | null }>(
    'SELECT cancel_requested_at FROM jobs WHERE id = $1',
    [jobId],
  );
  return result.rows[0]?.cancel_requested_at ?? null;
}

/**
 * 任务完成结算：置 done、进度 100、finished_at，并追加 done 事件。
 *
 * @param tx 事务执行器。
 * @param jobId 任务 ID。
 * @param result 结果摘要。
 * @returns 更新后的任务行；状态不允许时为 null。
 */
export async function markJobDone(
  tx: SqlExecutor,
  jobId: string,
  result: Readonly<Record<string, unknown>> | undefined,
): Promise<JobRow | null> {
  const updated = await tx.query<JobRow>(
    `UPDATE jobs
        SET status = 'done', stage = 'done', progress = 100, updated_at = now(), finished_at = now()
      WHERE id = $1 AND status = 'running'
      RETURNING *`,
    [jobId],
  );
  const row = updated.rows[0];
  if (row === undefined) {
    return null;
  }
  await insertJobEvent(tx, jobId, 'done', {
    jobId,
    status: 'done',
    stage: 'done',
    progress: 100,
    ...(result === undefined ? {} : { result }),
  });
  return row;
}

/**
 * 任务失败结算：可重试且未达上限则回 queued（退避），否则进入 dead。
 *
 * @param tx 事务执行器。
 * @param jobId 任务 ID。
 * @param error 结构化错误。
 * @param retryAt 下次执行时间；仅可重试时使用。
 * @returns 结算结果与任务行。
 */
export async function markJobFailed(
  tx: SqlExecutor,
  jobId: string,
  error: JobErrorInfo,
  retryAt: Date | undefined,
): Promise<{ outcome: 'retried' | 'dead'; row: JobRow } | null> {
  const shouldRetry = error.retryable && retryAt !== undefined;
  const updated = shouldRetry
    ? await tx.query<JobRow>(
        `UPDATE jobs
            SET status = 'queued', stage = NULL, progress = 0, run_at = $2,
                last_error = $3::jsonb, updated_at = now()
          WHERE id = $1 AND status = 'running'
          RETURNING *`,
        [jobId, retryAt, JSON.stringify(error)],
      )
    : await tx.query<JobRow>(
        `UPDATE jobs
            SET status = 'dead', updated_at = now(), finished_at = now(),
                last_error = $2::jsonb
          WHERE id = $1 AND status = 'running'
          RETURNING *`,
        [jobId, JSON.stringify(error)],
      );
  const row = updated.rows[0];
  if (row === undefined) {
    return null;
  }

  if (shouldRetry) {
    await insertJobEvent(tx, jobId, 'progress', {
      jobId,
      status: 'queued',
      stage: null,
      progress: 0,
      message: `失败重试：${error.code}`,
    });
    return { outcome: 'retried', row };
  }

  await insertJobEvent(tx, jobId, 'error', {
    jobId,
    status: 'dead',
    stage: error.stage,
    code: error.code,
    message: error.message,
  });
  return { outcome: 'dead', row };
}

/**
 * 任务取消结算（Worker 检查点/排队期取消）。
 *
 * @param tx 事务执行器。
 * @param jobId 任务 ID。
 * @param fromStatus 允许取消的当前状态（queued 或 running）。
 * @returns 更新后的任务行；状态不允许时 null。
 */
export async function markJobCanceled(
  tx: SqlExecutor,
  jobId: string,
  fromStatus: 'queued' | 'running',
): Promise<JobRow | null> {
  const updated = await tx.query<JobRow>(
    `UPDATE jobs
        SET status = 'canceled', updated_at = now(), finished_at = now()
      WHERE id = $1 AND status = $2
      RETURNING *`,
    [jobId, fromStatus],
  );
  const row = updated.rows[0];
  if (row === undefined) {
    return null;
  }
  await insertJobEvent(tx, jobId, 'done', {
    jobId,
    status: 'canceled',
    stage: row.stage,
    progress: row.progress,
  });
  return row;
}

/**
 * 登记取消请求（running 任务）。
 *
 * @param tx 事务执行器。
 * @param jobId 任务 ID。
 * @returns 更新后的任务行；任务不是 running 时 null。
 */
export async function requestJobCancel(tx: SqlExecutor, jobId: string): Promise<JobRow | null> {
  const updated = await tx.query<JobRow>(
    `UPDATE jobs
        SET cancel_requested_at = now(), updated_at = now()
      WHERE id = $1 AND status = 'running' AND cancel_requested_at IS NULL
      RETURNING *`,
    [jobId],
  );
  return updated.rows[0] ?? null;
}

/**
 * 释放正在执行的任务回 queued（优雅停机/超时），attempts 回退 1（不增加尝试次数）。
 *
 * @param tx 事务执行器。
 * @param jobId 任务 ID。
 * @returns 是否释放成功。
 */
export async function releaseRunningJob(tx: SqlExecutor, jobId: string): Promise<boolean> {
  const updated = await tx.query(
    `UPDATE jobs
        SET status = 'queued', stage = NULL, progress = 0,
            attempts = GREATEST(attempts - 1, 0), updated_at = now()
      WHERE id = $1 AND status = 'running'`,
    [jobId],
  );
  return (updated.rowCount ?? 0) > 0;
}

/**
 * 启动恢复：把上次异常退出遗留的 running 任务放回 queued（单 Worker 无租约）。
 *
 * @param tx 事务执行器。
 * @returns 被恢复的任务数量与对应任务 ID。
 */
export async function recoverRunningJobs(tx: SqlExecutor): Promise<{ count: number; jobIds: string[] }> {
  const recovered = await tx.query<JobRow>(
    `UPDATE jobs
        SET status = 'queued', stage = NULL, updated_at = now()
      WHERE status = 'running'
      RETURNING *`,
  );
  for (const row of recovered.rows) {
    await insertJobEvent(tx, row.id, 'progress', {
      jobId: row.id,
      status: 'queued',
      stage: null,
      progress: 0,
      message: 'Worker 重启恢复排队',
    });
  }
  return { count: recovered.rows.length, jobIds: recovered.rows.map((row) => row.id) };
}

/**
 * 读取任务行并加行级锁（取消/重放等状态变更前使用）。
 *
 * @param tx 事务执行器。
 * @param jobId 任务 ID。
 * @returns 任务行；不存在时 null。
 */
export async function selectJobRowForUpdate(
  tx: SqlExecutor,
  jobId: string,
): Promise<JobRow | null> {
  const result = await tx.query<JobRow>('SELECT * FROM jobs WHERE id = $1 FOR UPDATE', [jobId]);
  return result.rows[0] ?? null;
}

/**
 * 泛型行查询辅助（仅本模块使用）。
 *
 * @param executor 执行器。
 * @param text SQL 文本。
 * @param values 参数。
 * @returns 结果行列表。
 */
export async function queryRows<Row extends QueryResultRow>(
  executor: SqlExecutor,
  text: string,
  values: readonly unknown[] = [],
): Promise<Row[]> {
  const result = await executor.query<Row>(text, values);
  return result.rows;
}
