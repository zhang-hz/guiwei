import { randomBytes } from 'node:crypto';

import type { ChallengeRow, PasskeyRow, UserRow } from './types.js';

import type { Queryable } from './repository-common.js';

/** 用户查询。 */
export async function findUserByLoginId(
  db: Queryable,
  loginId: string,
): Promise<UserRow | null> {
  const result = await db.query<UserRow>(
    `SELECT id, login_id, display_name, timezone, status, created_at, last_login_at
       FROM users
      WHERE login_id = $1 AND deleted_at IS NULL`,
    [loginId],
  );
  return result.rows[0] ?? null;
}

/** 按 id 查用户。 */
export async function findUserById(db: Queryable, userId: string): Promise<UserRow | null> {
  const result = await db.query<UserRow>(
    `SELECT id, login_id, display_name, timezone, status, created_at, last_login_at
       FROM users
      WHERE id = $1 AND deleted_at IS NULL`,
    [userId],
  );
  return result.rows[0] ?? null;
}

/** 插入用户；`webauthnUserHandle` 为注册 begin 时生成并持久化的稳定句柄。 */
export async function insertUser(
  db: Queryable,
  input: { id: string; loginId: string; displayName: string; webauthnUserHandle: Buffer },
): Promise<UserRow> {
  const result = await db.query<UserRow>(
    `INSERT INTO users (id, login_id, display_name, webauthn_user_handle)
     VALUES ($1, $2, $3, $4)
     RETURNING id, login_id, display_name, timezone, status, created_at, last_login_at`,
    [input.id, input.loginId, input.displayName, input.webauthnUserHandle],
  );
  return result.rows[0]!;
}

/**
 * 读取用户的稳定 WebAuthn userHandle；历史用户缺失时生成并写回。
 *
 * @param db 执行器（必须在调用方事务内，保证并发生成时只有一行有效值）。
 * @param userId 用户 id。
 * @returns 16 字节稳定句柄；用户不存在时 null。
 */
export async function ensureUserWebAuthnHandle(
  db: Queryable,
  userId: string,
): Promise<Buffer | null> {
  const existing = await db.query<{ webauthn_user_handle: Buffer | null }>(
    'SELECT webauthn_user_handle FROM users WHERE id = $1 AND deleted_at IS NULL FOR UPDATE',
    [userId],
  );
  if (existing.rows.length === 0) return null;
  const current = existing.rows[0]!.webauthn_user_handle;
  if (current !== null && current.length > 0) return current;
  const generated = randomBytes(16);
  await db.query('UPDATE users SET webauthn_user_handle = $2, updated_at = now() WHERE id = $1', [
    userId,
    generated,
  ]);
  return generated;
}

/** 更新最后登录时间。 */
export async function touchLastLogin(db: Queryable, userId: string, now: Date): Promise<void> {
  await db.query('UPDATE users SET last_login_at = $2, updated_at = $2 WHERE id = $1', [
    userId,
    now,
  ]);
}


/** 写入一次性挑战（可选绑定上下文与注册 userHandle）。 */
export async function insertChallenge(
  db: Queryable,
  input: {
    id: string;
    challengeHash: Buffer;
    purpose: 'register' | 'login' | 'recovery' | 'device_approve' | 'step_up' | 'passkey_add';
    userId: string | null;
    contextId?: string | null;
    userHandle?: Buffer | null;
    expiresAt: Date;
  },
): Promise<void> {
  await db.query(
    `INSERT INTO auth_challenges
       (id, challenge_hash, purpose, user_id, context_id, user_handle, expires_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [
      input.id,
      input.challengeHash,
      input.purpose,
      input.userId,
      input.contextId ?? null,
      input.userHandle ?? null,
      input.expiresAt,
    ],
  );
}

/**
 * 取挑战并加行锁；调用方在事务内校验用途/过期/消费后消费。
 *
 * @returns 挑战行；不存在或已过期时 null（消费状态由 service 判断）。
 */
export async function lockChallenge(db: Queryable, challengeId: string): Promise<ChallengeRow | null> {
  const result = await db.query<ChallengeRow>(
    `SELECT id, challenge_hash, purpose, user_id, context_id, user_handle, expires_at, consumed_at
       FROM auth_challenges WHERE id = $1 FOR UPDATE`,
    [challengeId],
  );
  return result.rows[0] ?? null;
}

/** 标记挑战已消费（一次性）。 */
export async function consumeChallenge(db: Queryable, challengeId: string, now: Date): Promise<void> {
  await db.query('UPDATE auth_challenges SET consumed_at = $2 WHERE id = $1', [challengeId, now]);
}

/** 插入 Passkey。 */
export async function insertPasskey(
  db: Queryable,
  input: {
    id: string;
    userId: string;
    credentialId: Buffer;
    publicKey: Buffer;
    counter: number;
    transports: string[];
    deviceName: string | null;
    backupEligible: boolean;
    backupState: boolean;
    /** 用户可读标签；省略时展示认证器默认名。 */
    label?: string | null;
    /** 凭据来源；默认 registration（历史兼容）。 */
    createdVia?: 'registration' | 'recovery' | 'device_add';
  },
): Promise<void> {
  await db.query(
    `INSERT INTO passkeys
       (id, user_id, credential_id, public_key, counter, transports, device_name, backup_eligible,
        backup_state, label, created_via)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
    [
      input.id,
      input.userId,
      input.credentialId,
      input.publicKey,
      input.counter,
      input.transports,
      input.deviceName,
      input.backupEligible,
      input.backupState,
      input.label ?? null,
      input.createdVia ?? 'registration',
    ],
  );
}

/** 列出用户的 Passkey（登录 begin 的 allowCredentials）。 */
export async function listPasskeysByUser(db: Queryable, userId: string): Promise<PasskeyRow[]> {
  const result = await db.query<PasskeyRow>(
    `SELECT id, user_id, credential_id, public_key, counter, transports, device_name,
            label, created_via, revoked_at
       FROM passkeys
      WHERE user_id = $1 AND revoked_at IS NULL
      ORDER BY created_at ASC`,
    [userId],
  );
  return result.rows;
}

/** 按凭据 id 查 Passkey（发现式登录）。 */
export async function findPasskeyByCredentialId(
  db: Queryable,
  credentialId: Buffer,
): Promise<PasskeyRow | null> {
  const result = await db.query<PasskeyRow>(
    `SELECT id, user_id, credential_id, public_key, counter, transports, device_name,
            label, created_via, revoked_at
       FROM passkeys
      WHERE credential_id = $1 AND revoked_at IS NULL`,
    [credentialId],
  );
  return result.rows[0] ?? null;
}

/** 更新 Passkey 计数器与最后使用时间（防克隆：counter 只增不减）。 */
export async function updatePasskeyUsage(
  db: Queryable,
  passkeyId: string,
  counter: number,
  now: Date,
): Promise<void> {
  await db.query('UPDATE passkeys SET counter = $2, last_used_at = $3 WHERE id = $1', [
    passkeyId,
    counter,
    now,
  ]);
}

/** 读取密码哈希。 */
export async function findPasswordHash(db: Queryable, userId: string): Promise<string | null> {
  const result = await db.query<{ password_hash: string }>(
    'SELECT password_hash FROM password_credentials WHERE user_id = $1',
    [userId],
  );
  return result.rows[0]?.password_hash ?? null;
}

/** 写入/更新密码。 */
export async function upsertPassword(
  db: Queryable,
  userId: string,
  passwordHash: string,
  now: Date,
): Promise<void> {
  await db.query(
    `INSERT INTO password_credentials (user_id, password_hash, params_version, updated_at)
     VALUES ($1, $2, 1, $3)
     ON CONFLICT (user_id) DO UPDATE SET password_hash = EXCLUDED.password_hash, updated_at = EXCLUDED.updated_at`,
    [userId, passwordHash, now],
  );
}

/**
 * 插入恢复码。
 *
 * 新码使用 Argon2id 文本哈希；历史 SHA-256 行可继续写入（仅测试/迁移兼容）。
 */
export async function insertRecoveryCode(
  db: Queryable,
  input: {
    id: string;
    userId: string;
    hashKind: 'sha256' | 'argon2id';
    codeHash?: Buffer | null;
    codeHashText?: string | null;
    expiresAt?: Date | null;
    now: Date;
  },
): Promise<void> {
  await db.query(
    `INSERT INTO recovery_codes
       (id, user_id, code_hash, code_hash_text, hash_kind, expires_at, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [
      input.id,
      input.userId,
      input.codeHash ?? null,
      input.codeHashText ?? null,
      input.hashKind,
      input.expiresAt ?? null,
      input.now,
    ],
  );
}

/** 删除用户全部未使用恢复码（轮换时先作废旧码）。 */
export async function deleteUnusedRecoveryCodes(db: Queryable, userId: string): Promise<void> {
  await db.query('DELETE FROM recovery_codes WHERE user_id = $1 AND used_at IS NULL', [userId]);
}

/**
 * 历史 SHA-256 恢复码：按摘要查找未使用且未过期的行 id。
 *
 * 旧码只作为兼容通道；迁移为未使用旧码设置了过期时间，轮换后不再产生新 SHA-256 行。
 */
export async function findLegacyRecoveryCode(
  db: Queryable,
  userId: string,
  codeHash: Buffer,
  now: Date,
): Promise<{ id: string } | null> {
  const result = await db.query<{ id: string }>(
    `SELECT id FROM recovery_codes
      WHERE user_id = $1 AND code_hash = $2 AND hash_kind = 'sha256'
        AND used_at IS NULL AND (expires_at IS NULL OR expires_at > $3)
      LIMIT 1`,
    [userId, codeHash, now],
  );
  return result.rows[0] ?? null;
}

/** 列出用户未使用且未过期的 Argon2id 恢复码（按用户维度扫描，数量上限 10）。 */
export async function listUnusedArgon2RecoveryCodes(
  db: Queryable,
  userId: string,
  now: Date,
): Promise<{ id: string; code_hash_text: string }[]> {
  const result = await db.query<{ id: string; code_hash_text: string }>(
    `SELECT id, code_hash_text FROM recovery_codes
      WHERE user_id = $1 AND hash_kind = 'argon2id'
        AND used_at IS NULL AND (expires_at IS NULL OR expires_at > $2)
      ORDER BY created_at ASC`,
    [userId, now],
  );
  return result.rows;
}

/**
 * 按 id 锁定未使用恢复码（一次性消费；并发下只有一个事务能拿到行）。
 *
 * @returns 行存在且尚未使用时 `{ id }`，否则 null。
 */
export async function lockUnusedRecoveryCodeById(
  db: Queryable,
  userId: string,
  codeId: string,
  now: Date,
): Promise<{ id: string } | null> {
  const result = await db.query<{ id: string }>(
    `SELECT id FROM recovery_codes
      WHERE id = $1 AND user_id = $2 AND used_at IS NULL
        AND (expires_at IS NULL OR expires_at > $3)
      FOR UPDATE`,
    [codeId, userId, now],
  );
  return result.rows[0] ?? null;
}

/** 标记恢复码已使用。 */
export async function consumeRecoveryCode(db: Queryable, id: string, now: Date): Promise<void> {
  await db.query('UPDATE recovery_codes SET used_at = $2 WHERE id = $1', [id, now]);
}

/** 统计未使用恢复码数量。 */
export async function countUnusedRecoveryCodes(db: Queryable, userId: string): Promise<number> {
  const result = await db.query<{ count: string }>(
    'SELECT count(*)::text AS count FROM recovery_codes WHERE user_id = $1 AND used_at IS NULL',
    [userId],
  );
  return Number(result.rows[0]?.count ?? '0');
}

/** Passkey 摘要行（账号安全列表用；不含公钥/凭据 id 等敏感数据）。 */
export interface PasskeySummaryRow {
  id: string;
  device_name: string | null;
  label: string | null;
  created_via: string;
  created_at: Date;
  last_used_at: Date | null;
  transports: string[];
  backup_eligible: boolean;
}

/**
 * 列出用户 Passkey 摘要（`GET /auth/passkeys`；不含公钥）。
 *
 * @param db 执行器。
 * @param userId 用户 id。
 * @returns 按创建时间升序的摘要行。
 */
export async function listPasskeySummaries(db: Queryable, userId: string): Promise<PasskeySummaryRow[]> {
  const result = await db.query<PasskeySummaryRow>(
    `SELECT id, device_name, label, created_via, created_at, last_used_at, transports, backup_eligible
       FROM passkeys
      WHERE user_id = $1 AND revoked_at IS NULL
      ORDER BY created_at ASC, id ASC`,
    [userId],
  );
  return result.rows;
}

/**
 * 按 id 查用户 Passkey 并加行锁（撤销归属校验；跨用户按不存在处理）。
 *
 * @param db 执行器。
 * @param userId 当前用户 id。
 * @param passkeyId 凭证 id。
 * @returns Passkey 行或 null。
 */
export async function findPasskeyForUser(
  db: Queryable,
  userId: string,
  passkeyId: string,
): Promise<PasskeyRow | null> {
  const result = await db.query<PasskeyRow>(
    `SELECT id, user_id, credential_id, public_key, counter, transports, device_name,
            label, created_via, revoked_at
       FROM passkeys
      WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL
      FOR UPDATE`,
    [passkeyId, userId],
  );
  return result.rows[0] ?? null;
}

/**
 * 删除用户自己的 Passkey（幂等；不存在/跨用户返回 false）。
 *
 * @param db 执行器。
 * @param userId 当前用户 id。
 * @param passkeyId 凭证 id。
 * @returns 是否实际删除。
 */
export async function deletePasskey(
  db: Queryable,
  userId: string,
  passkeyId: string,
  now: Date,
): Promise<boolean> {
  // 软删除保留审计行；列表/登录/排除凭据都只取 revoked_at IS NULL。
  const result = await db.query(
    `UPDATE passkeys SET revoked_at = $3
      WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL`,
    [passkeyId, userId, now],
  );
  return (result.rowCount ?? 0) > 0;
}

/**
 * 重命名自己的 Passkey 标签（幂等；不存在/跨用户/已撤销返回 false）。
 *
 * @param db 执行器。
 * @param userId 当前用户 id。
 * @param passkeyId 凭证 id。
 * @param label 新标签（1–60 字符，调用方已校验）。
 * @returns 是否更新。
 */
export async function renamePasskey(
  db: Queryable,
  userId: string,
  passkeyId: string,
  label: string,
): Promise<boolean> {
  const result = await db.query(
    `UPDATE passkeys SET label = $3
      WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL`,
    [passkeyId, userId, label],
  );
  return (result.rowCount ?? 0) > 0;
}

/** 统计有效（未撤销）Passkey 数量。 */
export async function countActivePasskeys(db: Queryable, userId: string): Promise<number> {
  const result = await db.query<{ count: string }>(
    'SELECT count(*)::text AS count FROM passkeys WHERE user_id = $1 AND revoked_at IS NULL',
    [userId],
  );
  return Number(result.rows[0]?.count ?? '0');
}

/** 统计历史 SHA-256 恢复码剩余数量（兼容期账号页提示）。 */
export async function countUnusedLegacyRecoveryCodes(db: Queryable, userId: string): Promise<number> {
  const result = await db.query<{ count: string }>(
    `SELECT count(*)::text AS count FROM recovery_codes
      WHERE user_id = $1 AND hash_kind = 'sha256' AND used_at IS NULL`,
    [userId],
  );
  return Number(result.rows[0]?.count ?? '0');
}

/** 恢复码可用性摘要（账号页展示「可用/格式/到期」的唯一来源）。 */
export interface RecoveryCodeStatus {
  /** 未使用总数（含旧格式与已过期；兼容旧客户端）。 */
  unusedTotal: number;
  /** 未使用旧格式总数（兼容旧客户端）。 */
  legacyUnusedTotal: number;
  /** 未使用且未过期（新+旧格式）。 */
  available: number;
  /** 其中旧格式（SHA-256）可用数量。 */
  legacyAvailable: number;
  /** 其中新格式（Argon2id）可用数量。 */
  modernAvailable: number;
  /** 可用码中最早的到期时间；全部无到期或没有可用码为 null。 */
  expiresAt: Date | null;
  /** 可用旧格式码中最早的到期时间；没有可用旧码为 null。 */
  legacyExpiresAt: Date | null;
}

/**
 * 统计恢复码可用性：区分「未使用总数」「可用数量」「格式」「最早到期」。
 *
 * 为什么不用两个 count 相加：`legacy` 是总体的子集；旧码按迁移规则
 * `created_at + 90 天` 到期且验证时才过滤过期，账号页若按总数展示会把
 * 已过期/仅旧格式误解为可用，导致恢复预期失真。
 *
 * @param db 执行器。
 * @param userId 用户 id。
 * @param now 当前时间（到期边界）。
 * @returns 可用性摘要；无可用码时 `available=0`、到期字段为 null。
 */
export async function describeRecoveryCodeStatus(
  db: Queryable,
  userId: string,
  now: Date,
): Promise<RecoveryCodeStatus> {
  const result = await db.query<{
    unused_total: string;
    legacy_unused_total: string;
    available: string;
    legacy_available: string;
    modern_available: string;
    expires_at: Date | null;
    legacy_expires_at: Date | null;
  }>(
    `SELECT
       count(*)::text AS unused_total,
       count(*) FILTER (WHERE hash_kind = 'sha256')::text AS legacy_unused_total,
       count(*) FILTER (WHERE expires_at IS NULL OR expires_at > $2)::text AS available,
       count(*) FILTER (
         WHERE hash_kind = 'sha256' AND (expires_at IS NULL OR expires_at > $2)
       )::text AS legacy_available,
       count(*) FILTER (
         WHERE hash_kind = 'argon2id' AND (expires_at IS NULL OR expires_at > $2)
       )::text AS modern_available,
       min(expires_at) FILTER (WHERE expires_at IS NOT NULL AND expires_at > $2) AS expires_at,
       min(expires_at) FILTER (
         WHERE hash_kind = 'sha256' AND expires_at IS NOT NULL AND expires_at > $2
       ) AS legacy_expires_at
     FROM recovery_codes
     WHERE user_id = $1 AND used_at IS NULL`,
    [userId, now],
  );
  const row = result.rows[0];
  return {
    unusedTotal: Number(row?.unused_total ?? '0'),
    legacyUnusedTotal: Number(row?.legacy_unused_total ?? '0'),
    available: Number(row?.available ?? '0'),
    legacyAvailable: Number(row?.legacy_available ?? '0'),
    modernAvailable: Number(row?.modern_available ?? '0'),
    expiresAt: row?.expires_at ?? null,
    legacyExpiresAt: row?.legacy_expires_at ?? null,
  };
}


/**
 * 运维修正用户名（仅 CLI；用户自助不可修改）。
 *
 * @param db 执行器（必须在事务内，唯一冲突由调用方映射为 409）。
 * @param userId 用户 id。
 * @param loginId 新用户名。
 * @param now 更新时间。
 * @returns 是否更新；用户不存在/已删除返回 false。
 */
export async function updateUserLoginId(
  db: Queryable,
  userId: string,
  loginId: string,
  now: Date,
): Promise<boolean> {
  const result = await db.query(
    'UPDATE users SET login_id = $2, updated_at = $3 WHERE id = $1 AND deleted_at IS NULL',
    [userId, loginId, now],
  );
  return (result.rowCount ?? 0) > 0;
}

/**
 * 更新账号显示名（账号级；登录名不变）。
 *
 * @param db 执行器（事务内调用，审计由服务层写）。
 * @param userId 用户 id。
 * @param displayName 新显示名（调用方已按 1–40 字符校验）。
 * @param now 更新时间。
 * @returns 是否更新；用户不存在/已删除返回 false。
 */
export async function updateUserDisplayName(
  db: Queryable,
  userId: string,
  displayName: string,
  now: Date,
): Promise<boolean> {
  const result = await db.query(
    'UPDATE users SET display_name = $2, updated_at = $3 WHERE id = $1 AND deleted_at IS NULL',
    [userId, displayName, now],
  );
  return (result.rowCount ?? 0) > 0;
}

/** 账号状态元数据行（停用/启用的治理事实）。 */
export interface UserStatusMetaRow {
  /** 账号状态。 */
  readonly status: 'active' | 'suspended';
  /** 最近状态变更时间（UTC；历史数据为 null）。 */
  readonly changed_at: Date | null;
  /** 变更操作者用户 id（历史数据为 null）。 */
  readonly changed_by: string | null;
  /** 变更操作者展示名（可空；账号已删除时为 null）。 */
  readonly changed_by_name: string | null;
  /** 变更原因（可空）。 */
  readonly reason: string | null;
}

/**
 * 读取账号状态与最近变更元数据（owner 治理视图）。
 *
 * @param db 执行器。
 * @param userId 用户 id。
 * @returns 状态元数据；用户不存在/已删除返回 null。
 */
export async function selectUserStatusMeta(
  db: Queryable,
  userId: string,
): Promise<UserStatusMetaRow | null> {
  const result = await db.query<UserStatusMetaRow>(
    `SELECT u.status,
            u.status_changed_at AS changed_at,
            u.status_changed_by AS changed_by,
            actor.display_name AS changed_by_name,
            u.status_reason AS reason
       FROM users u
       LEFT JOIN users actor ON actor.id = u.status_changed_by
      WHERE u.id = $1 AND u.deleted_at IS NULL`,
    [userId],
  );
  return result.rows[0] ?? null;
}

/**
 * 更新账号状态（停用/启用）并记录变更元数据。
 *
 * @param db 执行器（事务内调用；会话吊销/审计/通知由服务层编排）。
 * @param input 用户/目标状态/操作者/原因/时间。
 * @returns 是否更新；用户不存在/已删除返回 false。
 */
export async function updateUserStatus(
  db: Queryable,
  input: {
    readonly userId: string;
    readonly status: 'active' | 'suspended';
    readonly changedBy: string;
    readonly reason: string | null;
    readonly now: Date;
  },
): Promise<boolean> {
  const result = await db.query(
    `UPDATE users
        SET status = $2, status_changed_at = $5, status_changed_by = $3, status_reason = $4,
            updated_at = $5
      WHERE id = $1 AND deleted_at IS NULL AND status <> 'deleted'`,
    [input.userId, input.status, input.changedBy, input.reason, input.now],
  );
  return (result.rowCount ?? 0) > 0;
}
