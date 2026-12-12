/**
 * 审计日志保留期清理（audit_logs）。
 *
 * 职责：为 `ops.cleanup` 的 `audit-retention` 目标提供分批、条件删除：只删除 `created_at` 早于
 * 「当前时刻 - 审计保留期」的审计行；未到保留期的行永不删除。单次只删一批（LIMIT），由调用方循环。
 *
 * 边界：不提供用户/路由删除入口（审计只追加，保留期执行面属于 ops 层）；不修改审计内容；
 * 本函数自身的删除计数由 handler 写新的 `ops.audit.cleanup` 审计行（新行在保留期内，不会被本轮删除）；
 * 不处理 `job_events`（随任务级联）与其它表。
 *
 * 依赖方向：只依赖 `SqlExecutor` 与 jobs 保留期的通用截止时刻工具；不反向依赖 admin 模块
 * （管理台审计视图只读，保留期执行面统一在 ops 层）。
 *
 * 关键不变量：删除条件只看 `created_at`，与保留期口径（`persistence.md` §8 默认 365 天）一致；
 * 条件删除幂等，重复执行不会误删新行。
 *
 * 权威文档：`docs/architecture/backend/persistence.md` §8；`backend.md` §7.5。
 *
 * 维护归属：平台域后端（backend-platform）。
 */
import type { SqlExecutor } from '../db/query.js';
import { retentionCutoff } from '../jobs/retention.js';

/**
 * 审计日志默认保留期（天）。
 *
 * @remarks 单家庭审计量小、合规追溯价值高，默认保留一年；短于该值的清理需要产品/合规决策，
 * 不通过环境变量缩短默认口径。
 */
export const DEFAULT_AUDIT_LOGS_RETENTION_DAYS = 365;
/** 单批默认删除上限（避免长事务）。 */
export const AUDIT_LOGS_RETENTION_BATCH_LIMIT = 500;

/**
 * 计算审计清理截止时刻。
 *
 * @param now 判定基准时刻（活库清理传当前时间）。
 * @param days 保留期（天）；缺省 365。
 * @returns `created_at` 早于该时刻的审计行才删除。
 */
export function auditLogsRetentionCutoff(now: Date, days: number = DEFAULT_AUDIT_LOGS_RETENTION_DAYS): Date {
  return retentionCutoff(now, days);
}

/** 单批上限收敛到 1..5000；非法/非正值回落默认批次。 */
function normalizeBatchLimit(limit: number): number {
  const requested = Number.isFinite(limit) ? Math.trunc(limit) : 0;
  return requested >= 1 ? Math.min(5000, requested) : AUDIT_LOGS_RETENTION_BATCH_LIMIT;
}

/**
 * 删除一批超过保留期的审计行。
 *
 * @param executor SQL 执行器（调用方事务内）。
 * @param cutoff 保留截止时刻（见 {@link auditLogsRetentionCutoff}）。
 * @param limit 单批上限（正整数；越界收敛到 1..5000）。
 * @returns 实际删除行数（0 表示已无超期审计行）。
 */
export async function deleteExpiredAuditLogsBatch(
  executor: SqlExecutor,
  cutoff: Date,
  limit: number = AUDIT_LOGS_RETENTION_BATCH_LIMIT,
): Promise<number> {
  const batchSize = normalizeBatchLimit(limit);
  const result = await executor.query(
    `DELETE FROM audit_logs
      WHERE ctid IN (
        SELECT ctid FROM audit_logs
         WHERE created_at < $1
         ORDER BY created_at ASC
         LIMIT $2
      )`,
    [cutoff, batchSize],
  );
  return result.rowCount ?? 0;
}
