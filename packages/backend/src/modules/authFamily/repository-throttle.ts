import type { Queryable } from './repository-common.js';

/**
 * 认证限流仓储：`auth_login_attempts` 的加锁读写与过期清理。
 *
 * 职责：提供按「账号 / 来源 IP / 账号+IP」键的行锁、计数更新、锁定时间与来源汇总，
 * 以及供 `ops.cleanup` 使用的过期行分批清理；所有 SQL 参数化，键只以 SHA-256 摘要入库，
 * 表内不出现登录标识、密码、恢复码或 IP 明文。
 *
 * 边界：本文件不做阈值判断、退避计算与审计（由 `auth-throttle` 服务负责）；
 * 不签发会话、不读写 `sessions`/`audit_logs`。所有时间由调用方传入 `now`。
 *
 * 依赖方向：只依赖 `repository-common` 的 `Queryable`；被 `auth-throttle` 与测试消费。
 * 并发约束：调用方必须在同一系统事务内先 `lockThrottleRow` 再 `updateThrottleRow`，
 * 保证多实例并发失败计数串行化；主键 `(scope, key_hash)` 是唯一键。
 */

/** 限流维度。 */
export type ThrottleScope = 'account' | 'ip' | 'account_ip';

/** 限流行（计数状态，不含明文键）。 */
export interface ThrottleRow {
  readonly scope: ThrottleScope;
  readonly key_hash: Buffer;
  readonly account_hash: Buffer | null;
  readonly ip_hash: Buffer | null;
  readonly failure_count: number;
  readonly window_expires_at: Date;
  readonly locked_until: Date | null;
  readonly lock_level: number;
}

/** 新行插入参数。 */
export interface InsertThrottleInput {
  readonly scope: ThrottleScope;
  readonly keyHash: Buffer;
  readonly accountHash: Buffer | null;
  readonly ipHash: Buffer | null;
  readonly windowExpiresAt: Date;
  readonly now: Date;
}

/** 行更新参数（失败计数、窗口、锁定与退避级别）。 */
export interface UpdateThrottleInput {
  readonly scope: ThrottleScope;
  readonly keyHash: Buffer;
  readonly failureCount: number;
  readonly windowExpiresAt: Date;
  readonly lockedUntil: Date | null;
  readonly lockLevel: number;
  readonly now: Date;
}

/** 账号维度失败来源汇总。 */
export interface AccountSourceSummary {
  /** 窗口内所有来源 IP 的失败次数之和。 */
  readonly failures: number;
  /** 窗口内不同来源 IP 的数量。 */
  readonly sources: number;
}

/**
 * 插入空计数行；已存在时保持不变（随后由调用方加锁）。
 *
 * @param db SQL 执行器（系统事务或池）。
 * @param input 维度、键摘要、窗口终点与当前时间。
 * @returns 无；插入失败以异常抛出。
 */
export async function insertThrottleIfAbsent(db: Queryable, input: InsertThrottleInput): Promise<void> {
  await db.query(
    `INSERT INTO auth_login_attempts
       (scope, key_hash, account_hash, ip_hash, failure_count, window_expires_at,
        locked_until, lock_level, updated_at)
     VALUES ($1, $2, $3, $4, 0, $5, NULL, 0, $6)
     ON CONFLICT (scope, key_hash) DO NOTHING`,
    [input.scope, input.keyHash, input.accountHash, input.ipHash, input.windowExpiresAt, input.now],
  );
}

/**
 * 对计数行加行锁并读取当前状态。
 *
 * @param db SQL 执行器（必须是系统事务）。
 * @param scope 维度。
 * @param keyHash 键摘要。
 * @returns 行快照；不存在时 null。
 */
export async function lockThrottleRow(
  db: Queryable,
  scope: ThrottleScope,
  keyHash: Buffer,
): Promise<ThrottleRow | null> {
  const result = await db.query<ThrottleRow>(
    `SELECT scope, key_hash, account_hash, ip_hash, failure_count,
            window_expires_at, locked_until, lock_level
       FROM auth_login_attempts
      WHERE scope = $1 AND key_hash = $2
      FOR UPDATE`,
    [scope, keyHash],
  );
  return result.rows[0] ?? null;
}

/**
 * 更新计数行并返回新状态。
 *
 * @param db SQL 执行器（必须是系统事务）。
 * @param input 新计数/窗口/锁定与退避级别。
 * @returns 更新后的行快照。
 */
export async function updateThrottleRow(db: Queryable, input: UpdateThrottleInput): Promise<ThrottleRow> {
  const result = await db.query<ThrottleRow>(
    `UPDATE auth_login_attempts
        SET failure_count = $3,
            window_expires_at = $4,
            locked_until = $5,
            lock_level = $6,
            updated_at = $7
      WHERE scope = $1 AND key_hash = $2
      RETURNING scope, key_hash, account_hash, ip_hash, failure_count,
                window_expires_at, locked_until, lock_level`,
    [
      input.scope,
      input.keyHash,
      input.failureCount,
      input.windowExpiresAt,
      input.lockedUntil,
      input.lockLevel,
      input.now,
    ],
  );
  const row = result.rows[0];
  if (row === undefined) {
    throw new Error('限流计数行更新失败：行不存在');
  }
  return row;
}

/**
 * 读取窗口仍有效的计数行（不加锁，供请求入口快速拒绝）。
 *
 * @param db SQL 执行器（池或事务）。
 * @param scope 维度。
 * @param keyHash 键摘要。
 * @param now 当前时间；窗口终点早于等于当前时间时视为不存在。
 * @returns 行快照；不存在或窗口已过期时 null。
 */
export async function findActiveThrottle(
  db: Queryable,
  scope: ThrottleScope,
  keyHash: Buffer,
  now: Date,
): Promise<ThrottleRow | null> {
  const result = await db.query<ThrottleRow>(
    `SELECT scope, key_hash, account_hash, ip_hash, failure_count,
            window_expires_at, locked_until, lock_level
       FROM auth_login_attempts
      WHERE scope = $1 AND key_hash = $2 AND window_expires_at > $3`,
    [scope, keyHash, now],
  );
  return result.rows[0] ?? null;
}

/**
 * 汇总账号在窗口内的失败总数与不同来源 IP 数。
 *
 * @param db SQL 执行器（必须是系统事务）。
 * @param accountHash 账号键摘要。
 * @param now 当前时间。
 * @returns 失败总数与来源数；无来源时为 0/0。
 */
export async function sumAccountSources(
  db: Queryable,
  accountHash: Buffer,
  now: Date,
): Promise<AccountSourceSummary> {
  const result = await db.query<{ failures: string | number; sources: string | number }>(
    `SELECT coalesce(sum(failure_count), 0)::int AS failures,
            count(*)::int AS sources
       FROM auth_login_attempts
      WHERE scope = 'account_ip'
        AND account_hash = $1
        AND window_expires_at > $2`,
    [accountHash, now],
  );
  const row = result.rows[0];
  return {
    failures: Number(row?.failures ?? 0),
    sources: Number(row?.sources ?? 0),
  };
}

/**
 * 删除账号维度的计数行与全部账号+IP 行（成功认证后清零）。
 *
 * @param db SQL 执行器（系统事务）。
 * @param accountHash 账号键摘要。
 * @param accountKeyHash 账号维度键摘要。
 * @returns 无。
 */
export async function deleteAccountThrottle(
  db: Queryable,
  accountHash: Buffer,
  accountKeyHash: Buffer,
): Promise<void> {
  await db.query(
    `DELETE FROM auth_login_attempts
      WHERE (scope = 'account' AND key_hash = $1)
         OR (scope = 'account_ip' AND account_hash = $2)`,
    [accountKeyHash, accountHash],
  );
}

/**
 * 删除账号+IP 维度的一行（成功认证后清除该来源的配对计数）。
 *
 * @param db SQL 执行器（系统事务）。
 * @param keyHash 账号+IP 维度键摘要。
 * @returns 无。
 */
export async function deletePairThrottle(db: Queryable, keyHash: Buffer): Promise<void> {
  await db.query(`DELETE FROM auth_login_attempts WHERE scope = 'account_ip' AND key_hash = $1`, [
    keyHash,
  ]);
}

/**
 * 清理窗口已过期的计数行（避免长期累积）。
 *
 * @param db SQL 执行器（系统事务或维护任务）。
 * @param now 当前时间；窗口终点早于等于当前时间的行被删除。
 * @returns 删除行数。
 */
export async function deleteExpiredThrottle(db: Queryable, now: Date): Promise<number> {
  const result = await db.query('DELETE FROM auth_login_attempts WHERE window_expires_at <= $1', [now]);
  return result.rowCount ?? 0;
}

/**
 * 分批清理窗口已过期的计数行（`ops.cleanup` 的 `auth-throttle` 目标使用）。
 *
 * 用途：单次只删除一批，避免攻击期间大量过期行造成长事务；调用方循环直到不足一批或达到
 * 批次上限。只按 `window_expires_at <= now` 条件删除，锁定中的行（窗口未过期）保留，
 * 不改变任何进行中的限流/锁定语义。
 *
 * @param db SQL 执行器（系统短事务）。
 * @param now 当前时间；窗口终点早于等于该时间的行被删除。
 * @param limit 单批上限（正整数，默认 500）。
 * @returns 实际删除行数（0 表示已无过期行）。
 */
export async function deleteExpiredThrottleBatch(
  db: Queryable,
  now: Date,
  limit = 500,
): Promise<number> {
  const batchSize = Math.max(1, Math.min(5000, Math.trunc(limit)));
  const result = await db.query(
    `DELETE FROM auth_login_attempts
      WHERE ctid IN (
        SELECT ctid FROM auth_login_attempts
         WHERE window_expires_at <= $1
         ORDER BY window_expires_at ASC
         LIMIT $2
      )`,
    [now, batchSize],
  );
  return result.rowCount ?? 0;
}
