/**
 * Run 保留策略清理（runs / run_steps）。
 *
 * 职责：为 `ops.cleanup` 的 `runs-retention` 目标提供分批条件删除：仅终结态
 * （`done`/`failed`/`canceled`）且 `COALESCE(finished_at, updated_at)` 超保留期的 Run；
 * `waiting_human`（人工闸门）、`queued`/`running` 永久保留；`run_steps` 由外键级联删除。
 *
 * 约束：与 jobs 保留的关系——`runs.job_id` 外键为 `ON DELETE CASCADE`，故随任务创建的生产 Run
 * 会在 jobs 保留清理时一并删除（jobs 默认 30 天）；本函数覆盖**孤儿/运行时 Run**（`job_id IS NULL`）
 * 与晚于任务保留期的 Run；单次只删一批，调用方循环上报进度。
 *
 * 权威文档：`docs/architecture/implementation/backend.md` §8；`data-and-api.md` §4.7。
 *
 * 维护归属：平台域后端（backend-platform）。
 */
import type { SqlExecutor } from '../db/query.js';

/** Run 默认保留期（天）：仅终结态。 */
export const DEFAULT_RUNS_RETENTION_DAYS = 90;
/**
 * `waiting_human` Run 默认 TTL（天）：到期自动取消并回收工作区/检查点（G-04）。
 *
 * @remarks 取值需产品确认（当前默认 7 天，与“离页继续”体验平衡）；该 TTL 不影响已确认
 * 终态 Run 的 90 天保留期。
 */
export const DEFAULT_WAITING_HUMAN_TTL_DAYS = 7;
/** 单批 Run 收敛上限（与保留清理同量级，避免长事务）。 */
export const RUN_SETTLEMENT_BATCH_LIMIT = 500;
/** 单批删除上限（避免长事务；与 jobs 侧常量区分以免 barrel 重名）。 */
export const RUNS_RETENTION_BATCH_LIMIT = 500;

/** 计算保留期截止时刻。 */
export function runsRetentionCutoff(now: Date, days: number): Date {
  return new Date(now.getTime() - days * 24 * 60 * 60 * 1_000);
}

/**
 * 删除一批超期终结态 Run（run_steps 级联）。
 *
 * @param executor 事务/连接执行器。
 * @param cutoffBefore 截止时刻。
 * @param limit 单批上限。
 * @returns 实际删除行数。
 */
export async function deleteTerminalRuns(
  executor: SqlExecutor,
  cutoffBefore: Date,
  limit: number = RUNS_RETENTION_BATCH_LIMIT,
): Promise<number> {
  const result = await executor.query(
    `DELETE FROM runs
      WHERE id IN (
        SELECT id FROM runs
         WHERE status IN ('done', 'failed', 'canceled')
           AND COALESCE(finished_at, updated_at) < $1
         ORDER BY COALESCE(finished_at, updated_at) ASC, id ASC
         LIMIT $2
      )
      RETURNING id`,
    [cutoffBefore, limit],
  );
  return result.rowCount ?? 0;
}
