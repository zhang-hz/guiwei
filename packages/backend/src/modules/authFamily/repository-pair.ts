/**
 * 手机扫码登录票据仓储（`auth_pair_requests`）。
 *
 * 职责：票据的插入、按 PC 轮询凭证/手机二维码凭证查找、行锁与状态迁移、来源计数与清理。
 * 调用方负责事务边界（UoW）；本文件只表达 SQL 与行锁。
 *
 * 关键不变量：
 * - 设备码与二维码 secret 只以 SHA-256 摘要存储；查询按摘要，不回存明文；
 * - 状态迁移全部使用条件更新并返回行数，调用方据此判断并发竞态；
 * - `approved → consumed` 必须在同一事务内与 `createSession` 一起提交；
 * - 状态判定以调用方传入的 `now` 为准，便于测试注入时钟。
 */
import type { Queryable } from './repository-common.js';

/** 配对票据行。 */
export interface PairRequestRow {
  id: string;
  status: 'pending' | 'approved' | 'denied' | 'consumed' | 'expired';
  user_code: string;
  pc_context: unknown;
  approved_by: string | null;
  session_id: string | null;
  attempts: number;
  expires_at: Date;
  approved_at: Date | null;
  denied_at: Date | null;
  consumed_at: Date | null;
  created_at: Date;
}

const PAIR_COLUMNS = `id, status, user_code, pc_context, approved_by, session_id, attempts,
  expires_at, approved_at, denied_at, consumed_at, created_at`;

/**
 * 插入一张待批准票据。
 *
 * @param db 系统事务执行器。
 * @param input 摘要、用户码、PC 上下文与 TTL。
 */
export async function insertPairRequest(
  db: Queryable,
  input: {
    id: string;
    deviceCodeHash: Buffer;
    qrSecretHash: Buffer;
    userCode: string;
    pcContext: unknown;
    expiresAt: Date;
    now: Date;
  },
): Promise<void> {
  await db.query(
    `INSERT INTO auth_pair_requests
       (id, device_code_hash, qr_secret_hash, user_code, pc_context, expires_at, created_at)
     VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7)`,
    [
      input.id,
      input.deviceCodeHash,
      input.qrSecretHash,
      input.userCode,
      JSON.stringify(input.pcContext),
      input.expiresAt,
      input.now,
    ],
  );
}

/**
 * PC 轮询查找：按 pairId + 设备码摘要定位，可选行锁。
 *
 * @returns 票据行；凭证不匹配时 null（不泄露 id 是否存在）。
 */
export async function findPairForStatus(
  db: Queryable,
  pairId: string,
  deviceCodeHash: Buffer,
  forUpdate = false,
): Promise<PairRequestRow | null> {
  const result = await db.query<PairRequestRow>(
    `SELECT ${PAIR_COLUMNS} FROM auth_pair_requests
      WHERE id = $1 AND device_code_hash = $2${forUpdate ? ' FOR UPDATE' : ''}`,
    [pairId, deviceCodeHash],
  );
  return result.rows[0] ?? null;
}

/**
 * 手机查找：按 pairId + 二维码 secret 摘要 + 用户码定位，可选行锁。
 *
 * @returns 票据行；secret/用户码任一不匹配时 null。
 */
export async function findPairForMobile(
  db: Queryable,
  pairId: string,
  qrSecretHash: Buffer,
  userCode: string,
  forUpdate = false,
): Promise<PairRequestRow | null> {
  const result = await db.query<PairRequestRow>(
    `SELECT ${PAIR_COLUMNS} FROM auth_pair_requests
      WHERE id = $1 AND qr_secret_hash = $2 AND user_code = $3${forUpdate ? ' FOR UPDATE' : ''}`,
    [pairId, qrSecretHash, userCode],
  );
  return result.rows[0] ?? null;
}

/**
 * 手机扫码后仅凭 secret + 用户码定位票据（二维码不携带 pairId）。
 *
 * @returns 票据行；任一凭证不匹配时 null。
 */
export async function findPairByQrSecret(
  db: Queryable,
  qrSecretHash: Buffer,
  userCode: string,
  forUpdate = false,
): Promise<PairRequestRow | null> {
  const result = await db.query<PairRequestRow>(
    `SELECT ${PAIR_COLUMNS} FROM auth_pair_requests
      WHERE qr_secret_hash = $1 AND user_code = $2${forUpdate ? ' FOR UPDATE' : ''}`,
    [qrSecretHash, userCode],
  );
  return result.rows[0] ?? null;
}

/** 统计同一来源 IP 哈希下仍在有效期的 pending 票据数。 */
export async function countPendingPairsByIpHash(
  db: Queryable,
  ipHash: string,
  now: Date,
): Promise<number> {
  const result = await db.query<{ count: string }>(
    `SELECT count(*)::text AS count FROM auth_pair_requests
      WHERE status = 'pending' AND expires_at > $2 AND pc_context ->> 'ipHash' = $1`,
    [ipHash, now],
  );
  return Number(result.rows[0]?.count ?? '0');
}

/** 标记批准；仅允许 pending → approved。 */
export async function markPairApproved(
  db: Queryable,
  pairId: string,
  approvedBy: string,
  sessionId: string,
  now: Date,
): Promise<boolean> {
  const result = await db.query(
    `UPDATE auth_pair_requests
        SET status = 'approved', approved_by = $2, session_id = $3, approved_at = $4
      WHERE id = $1 AND status = 'pending'`,
    [pairId, approvedBy, sessionId, now],
  );
  return (result.rowCount ?? 0) > 0;
}

/** 标记拒绝；仅允许 pending → denied。 */
export async function markPairDenied(db: Queryable, pairId: string, now: Date): Promise<boolean> {
  const result = await db.query(
    `UPDATE auth_pair_requests SET status = 'denied', denied_at = $2
      WHERE id = $1 AND status = 'pending'`,
    [pairId, now],
  );
  return (result.rowCount ?? 0) > 0;
}

/** 标记消费；仅允许 approved → consumed（同事务内签发会话）。 */
export async function markPairConsumed(db: Queryable, pairId: string, now: Date): Promise<boolean> {
  const result = await db.query(
    `UPDATE auth_pair_requests SET status = 'consumed', consumed_at = $2
      WHERE id = $1 AND status = 'approved'`,
    [pairId, now],
  );
  return (result.rowCount ?? 0) > 0;
}

/** 标记过期；仅允许 pending → expired。 */
export async function markPairExpired(db: Queryable, pairId: string, now: Date): Promise<boolean> {
  const result = await db.query(
    `UPDATE auth_pair_requests SET status = 'expired'
      WHERE id = $1 AND status = 'pending' AND expires_at <= $2`,
    [pairId, now],
  );
  return (result.rowCount ?? 0) > 0;
}

/**
 * 记录一次失败尝试。
 *
 * @returns 自增后的 attempts；行不存在时 null。
 */
export async function incrementPairAttempts(db: Queryable, pairId: string): Promise<number | null> {
  const result = await db.query<{ attempts: number }>(
    'UPDATE auth_pair_requests SET attempts = attempts + 1 WHERE id = $1 RETURNING attempts',
    [pairId],
  );
  return result.rows[0]?.attempts ?? null;
}

/**
 * 清理过期/终结票据（保留窗口用于审计与排障）。
 *
 * @param db 执行器。
 * @param now 当前时间。
 * @param retentionHours 终结/过期后保留小时数（默认 24）。
 * @param limit 单批上限。
 * @returns 实际删除行数。
 */
export async function deleteExpiredPairRequestsBatch(
  db: Queryable,
  now: Date,
  retentionHours = 24,
  limit = 500,
): Promise<number> {
  const cutoff = new Date(now.getTime() - retentionHours * 60 * 60 * 1000);
  const result = await db.query(
    `DELETE FROM auth_pair_requests
      WHERE id IN (
        SELECT id FROM auth_pair_requests
         WHERE (status <> 'pending' AND created_at < $1)
            OR (status = 'pending' AND expires_at < $1)
         ORDER BY created_at ASC
         LIMIT $2
      )`,
    [cutoff, limit],
  );
  return result.rowCount ?? 0;
}

/**
 * 按用户码查找待批准票据（手机端「相机被拒 → 输入用户码」路径）。
 *
 * @param db 执行器。
 * @param userCode 规范化用户码（`ABCD-EFGH`）。
 * @param forUpdate 是否加行锁（批准/拒绝需要）。
 * @returns 票据行；无 pending 票据时 null（过期票据不参与查找）。
 */
export async function findPendingPairByUserCode(
  db: Queryable,
  userCode: string,
  forUpdate = false,
): Promise<PairRequestRow | null> {
  const result = await db.query<PairRequestRow>(
    `SELECT ${PAIR_COLUMNS} FROM auth_pair_requests
      WHERE user_code = $1 AND status = 'pending'
      ORDER BY created_at DESC
      LIMIT 1${forUpdate ? ' FOR UPDATE' : ''}`,
    [userCode],
  );
  return result.rows[0] ?? null;
}

/**
 * 按 id + 用户码查找待处理票据（用户码兜底路径的批准/拒绝；不依赖二维码 secret）。
 *
 * @param db 执行器。
 * @param pairId 票据 id。
 * @param userCode 规范化用户码。
 * @param forUpdate 是否加行锁。
 * @returns 票据行；id/用户码不匹配时 null。
 */
export async function findPairByIdAndUserCode(
  db: Queryable,
  pairId: string,
  userCode: string,
  forUpdate = false,
): Promise<PairRequestRow | null> {
  const result = await db.query<PairRequestRow>(
    `SELECT ${PAIR_COLUMNS} FROM auth_pair_requests
      WHERE id = $1 AND user_code = $2
      LIMIT 1${forUpdate ? ' FOR UPDATE' : ''}`,
    [pairId, userCode],
  );
  return result.rows[0] ?? null;
}

/**
 * 统计同一用户码的待批准票据数（生成用户码时避让；正常应为 0 或 1）。
 *
 * @param db 执行器。
 * @param userCode 规范化用户码。
 * @param now 当前时间（只统计未过期票据）。
 * @returns 待批准票据数量。
 */
export async function countPendingPairsByUserCode(
  db: Queryable,
  userCode: string,
  now: Date,
): Promise<number> {
  const result = await db.query<{ count: string }>(
    `SELECT count(*)::text AS count FROM auth_pair_requests
      WHERE user_code = $1 AND status = 'pending' AND expires_at > $2`,
    [userCode, now],
  );
  return Number(result.rows[0]?.count ?? '0');
}
