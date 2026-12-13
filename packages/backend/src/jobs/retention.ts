/**
 * 任务保留策略清理（jobs / job_events / idempotency_keys）。
 *
 * 职责：为 `ops.cleanup` 的 `jobs-retention` / `idempotency-retention` 目标提供**分批、条件删除**：
 * - jobs：仅删除终结态（`done`/`dead`/`canceled`）且 `COALESCE(finished_at, updated_at)` 超保留期的行；
 *   `job_events` 与由该 job 创建的生产 Run 通过外键 `ON DELETE CASCADE` 一并清理（`fk_job_events_job`/
 *   `fk_runs_job`）；进行中（queued/running）与未过期任务永不删除；
 * - 人工闸门豁免：仍挂着 `waiting_human` Run 的 job 永不清理（job 级联会删掉待确认 Run 与工作区，
 *   导致"完成未确认"的任务被静默删除）；Run 必须先由用户确认/取消结算后才进入年龄清理；
 * - idempotency_keys：仅删除 `expires_at` 已过的记录，未过期键保留（重放语义不受影响）。
 *
 * 约束：单次调用只删一批（`LIMIT`），由调用方循环并上报进度；重复执行幂等（条件删除天然可重试）；
 * 不删除 audit_logs（审计按独立策略保留）、不触碰业务表。
 *
 * 权威文档：`docs/architecture/backend/jobs-and-events.md` §6；`data-and-api.md` §4.7/§6.7；
 * `backend.md` §7.5–§7.6（`ops.cleanup`）。
 *
 * 维护归属：平台域后端（backend-platform）。
 */
import type { SqlExecutor } from '../db/query.js';

/** jobs 默认保留期（天）：终结态任务与级联事件/Run。 */
export const DEFAULT_JOBS_RETENTION_DAYS = 30;
/** 幂等键默认保留期（天）：远小于任务保留期，仅按 `expires_at` 清理。 */
export const DEFAULT_IDEMPOTENCY_RETENTION_DAYS = 7;
/** 单批删除上限（避免长事务）。 */
export const RETENTION_BATCH_LIMIT = 500;

/** 计算保留期截止时刻。 */
export function retentionCutoff(now: Date, days: number): Date {
  return new Date(now.getTime() - days * 24 * 60 * 60 * 1_000);
}

/**
 * 删除一批超期终结态任务（级联 job_events 与 job 关联 Run）。
 *
 * @param executor 事务/连接执行器。
 * @param cutoffBefore 截止时刻（`finished_at/updated_at` 早于该时刻才删除）。
 * @param limit 单批上限。
 * @returns 实际删除行数。
 */
export async function deleteTerminalJobs(
  executor: SqlExecutor,
  cutoffBefore: Date,
  limit: number = RETENTION_BATCH_LIMIT,
): Promise<number> {
  const result = await executor.query(
    `DELETE FROM jobs
      WHERE id IN (
        SELECT id FROM jobs
         WHERE status IN ('done', 'dead', 'canceled')
           AND COALESCE(finished_at, updated_at) < $1
           AND NOT EXISTS (
             SELECT 1 FROM runs r
              WHERE r.job_id = jobs.id AND r.status = 'waiting_human'
           )
         ORDER BY COALESCE(finished_at, updated_at) ASC, id ASC
         LIMIT $2
      )
      RETURNING id`,
    [cutoffBefore, limit],
  );
  return result.rowCount ?? 0;
}

/**
 * 删除一批应清理的幂等键：`expires_at` 已过，或创建时间超过安全保留期（防止异常 TTL/时钟导致永久堆积）。
 *
 * @param executor 事务/连接执行器。
 * @param now 当前时刻（`expires_at < now` 才删除）。
 * @param maxAgeCutoff 安全保留期截止（`created_at < cutoff` 也删除；通常远大于幂等 TTL）。
 * @param limit 单批上限。
 * @returns 实际删除行数。
 */
export async function deleteExpiredIdempotencyKeys(
  executor: SqlExecutor,
  now: Date,
  maxAgeCutoff: Date,
  limit: number = RETENTION_BATCH_LIMIT,
): Promise<number> {
  const result = await executor.query(
    `DELETE FROM idempotency_keys
      WHERE id IN (
        SELECT id FROM idempotency_keys
         WHERE expires_at < $1 OR created_at < $2
         ORDER BY expires_at ASC, id ASC
         LIMIT $3
      )
      RETURNING id`,
    [now, maxAgeCutoff, limit],
  );
  return result.rowCount ?? 0;
}
