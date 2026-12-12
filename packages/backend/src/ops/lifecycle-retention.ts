/**
 * 有界数据（到期即失效的会话/挑战/上传会话/缓存）的分批清理。
 *
 * 职责：为 `ops.cleanup` 的 `lifecycle-expired` 目标提供分批、条件删除：只删除**已过期**的行，
 * 按 `expires_at` 升序单批限量，调用方循环直到不足一批或达到批次上限。覆盖：
 * `auth_challenges`（登录/注册/恢复挑战）、`sessions`（会话）、`upload_sessions`（上传会话，
 * 级联删除 `upload_parts`）、`catalog_lookup_cache`（商品条码缓存）、`ai_cache`（AI 响应缓存）、
 * `invitations`（邀请；终态=已过期，另按 30 天宽限保留可追溯历史）、
 * `account_recovery_grants`（账号恢复授权；过期后 30 天删除，未使用过的过期授权不再有兑换价值）。
 *
 * 边界：不删除未过期行、不触碰审计/业务数据；`auth_login_attempts`/`auth_pair_requests`/
 * `idempotency_keys` 有各自域的清理函数（`auth-throttle`/`auth-pair`/`idempotency-retention`），
 * 本模块不重复实现。删除行会触发 `audit_logs.session_id`/`auth_pair_requests.session_id`
 * 的 `ON DELETE SET NULL`（历史绑定保留，不级联删除业务数据）。
 *
 * 权威：`docs/architecture/backend/database-invariants.md` I4（有界数据不无界堆积）、
 * `docs/architecture/operations/production-runbook.md` §6.1（维护态补码与漂移修复 SOP）。
 *
 * 关键不变量：
 * - 表名只能来自 {@link LIFECYCLE_EXPIRED_TABLES} 白名单（不接受调用方任意 SQL 片段）；
 * - 只按 `expires_at` 条件删除，重复执行幂等（删过的行不再出现）；
 * - 单次调用只删一批（LIMIT），由调用方控制事务边界与批次上限，避免长时间持锁。
 */

import type { SqlExecutor } from '../db/query.js';

/**
 * 支持分批清理的有界表白名单。
 *
 * @remarks 名称同时用于审计 `entity_type` 与 invariant 04 的 check 前缀，改动需同步
 * `scripts/db/reconcile/04_lifecycle.sql` 与 `ops.cleanup` 的 `lifecycle-expired` 目标。
 */
export const LIFECYCLE_EXPIRED_TABLES = Object.freeze([
  'auth_challenges',
  'sessions',
  'upload_sessions',
  'catalog_lookup_cache',
  'ai_cache',
  'invitations',
  'account_recovery_grants',
] as const);

/** 有界表名。 */
export type LifecycleExpiredTable = (typeof LIFECYCLE_EXPIRED_TABLES)[number];

/** 各表的保留宽限（天）：给每日清理任务留出执行窗口，避免与清理任务竞争产生抖动。 */
const GRACE_DAYS: Readonly<Record<LifecycleExpiredTable, number>> = Object.freeze({
  auth_challenges: 1,
  sessions: 1,
  upload_sessions: 1,
  catalog_lookup_cache: 0,
  ai_cache: 0,
  // 邀请终态保留 30 天：用户仍可在「全部记录」里回看最近历史，到期后物理删除。
  // 以 `expires_at` 为终态基准（邀请有效期 ≤30 天，撤销/用尽的行也会在到期后自然进入保留期），
  // 因此无需为「撤销/用尽时间」新增列；pending 且未过期的行永不满足删除条件。
  invitations: 30,
  // 账号恢复授权过期后保留 30 天：留出人工排障与审计追溯窗口；过期授权本身已不可兑换。
  account_recovery_grants: 30,
});

/** 单批默认上限（与会话/上传行删除量匹配，避免长事务）。 */
export const LIFECYCLE_BATCH_LIMIT = 500;

/**
 * 删除一批已过保留期的有界表行。
 *
 * @param executor SQL 执行器（系统短事务）。
 * @param table 表名（必须来自 {@link LIFECYCLE_EXPIRED_TABLES} 白名单）。
 * @param referenceTime 判定基准时刻：行 `expires_at` 早于「基准 - 宽限期」即删除。
 *   活库清理传当前时间；恢复演练对账可用备份时刻作为基准，避免把快照后自然到期误判为漂移。
 * @param limit 单批上限（正整数；越界收敛到 1..5000）。
 * @returns 实际删除行数（0 表示已无过期行）。
 * @throws 当 `table` 不在白名单时抛 `Error`（调用方缺陷，不静默跳过）。
 */
export async function deleteExpiredLifecycleBatch(
  executor: SqlExecutor,
  table: LifecycleExpiredTable,
  referenceTime: Date,
  limit: number = LIFECYCLE_BATCH_LIMIT,
): Promise<number> {
  const graceDays = GRACE_DAYS[table];
  if (graceDays === undefined) {
    throw new Error(`不是有界数据白名单表：${String(table)}`);
  }
  // 非法/非正批大小回落到默认值；过大值收敛到 5000，避免长事务/长锁。
  const requested = Number.isFinite(limit) ? Math.trunc(limit) : 0;
  const batchSize = requested >= 1 ? Math.min(5000, requested) : LIFECYCLE_BATCH_LIMIT;
  const cutoff = new Date(referenceTime.getTime() - graceDays * 24 * 60 * 60 * 1_000);
  const result = await executor.query(
    `DELETE FROM ${table}
      WHERE ctid IN (
        SELECT ctid FROM ${table}
         WHERE expires_at < $1
         ORDER BY expires_at ASC
         LIMIT $2
      )`,
    [cutoff, batchSize],
  );
  return result.rowCount ?? 0;
}
