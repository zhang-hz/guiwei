/**
 * 运维一次性恢复授权（break-glass）仓储。
 *
 * 职责：对 `account_recovery_grants` 的写入、按 token 摘要加锁读取与一次性消费；
 * 令牌明文只在 CLI 输出一次，数据库只保存 SHA-256 摘要。
 *
 * 边界：不执行密码/Audit/会话操作（在认证服务事务内组合）；不提供 Web 查询/管理接口。
 *
 * 依赖方向：只依赖 `Queryable` 与行类型；被认证服务与 CLI 调用，不反向依赖它们。
 */

import type { Queryable } from './repository-common.js';

/** 恢复授权行。 */
export interface AccountRecoveryGrantRow {
  id: string;
  user_id: string;
  token_hash: Buffer;
  issued_by: string;
  reason: string;
  expires_at: Date;
  used_at: Date | null;
  created_at: Date;
}

/**
 * 插入一次性恢复授权。
 *
 * @param db 执行器。
 * @param input 用户、token 摘要、签发者、原因与过期时间。
 */
export async function insertAccountRecoveryGrant(
  db: Queryable,
  input: {
    id: string;
    userId: string;
    tokenHash: Buffer;
    issuedBy: string;
    reason: string;
    expiresAt: Date;
    now: Date;
  },
): Promise<void> {
  await db.query(
    `INSERT INTO account_recovery_grants
       (id, user_id, token_hash, issued_by, reason, expires_at, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [input.id, input.userId, input.tokenHash, input.issuedBy, input.reason, input.expiresAt, input.now],
  );
}

/**
 * 按 token 摘要加锁读取未使用的恢复授权。
 *
 * @param db 执行器（必须在事务内调用，防止并发兑换同一令牌）。
 * @param tokenHash 令牌 SHA-256 摘要。
 * @returns 授权行；不存在/已使用返回 null（过期由调用方统一判定）。
 */
export async function lockAccountRecoveryGrant(
  db: Queryable,
  tokenHash: Buffer,
): Promise<AccountRecoveryGrantRow | null> {
  const result = await db.query<AccountRecoveryGrantRow>(
    `SELECT id, user_id, token_hash, issued_by, reason, expires_at, used_at, created_at
       FROM account_recovery_grants
      WHERE token_hash = $1 AND used_at IS NULL
      FOR UPDATE`,
    [tokenHash],
  );
  return result.rows[0] ?? null;
}

/** 标记恢复授权已使用（一次性）。 */
export async function consumeAccountRecoveryGrant(
  db: Queryable,
  grantId: string,
  now: Date,
): Promise<void> {
  await db.query('UPDATE account_recovery_grants SET used_at = $2 WHERE id = $1 AND used_at IS NULL', [
    grantId,
    now,
  ]);
}

/**
 * 作废用户尚未使用且未过期的恢复授权（签发新 grant 时避免并行可用令牌）。
 *
 * @returns 实际作废数量。
 */
export async function revokeOpenAccountRecoveryGrants(
  db: Queryable,
  userId: string,
  now: Date,
): Promise<number> {
  const result = await db.query(
    `UPDATE account_recovery_grants SET used_at = $2
      WHERE user_id = $1 AND used_at IS NULL AND expires_at > $2`,
    [userId, now],
  );
  return result.rowCount ?? 0;
}
