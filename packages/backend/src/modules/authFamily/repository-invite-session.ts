import type { InvitationRow, SessionRow } from './types.js';

import type { InvitationListRow, Queryable, SessionListRow } from './repository-common.js';

/** 插入邀请。 */
export async function insertInvitation(
  db: Queryable,
  input: {
    id: string;
    familyId: string;
    tokenHash: Buffer;
    tokenPrefix: string;
    role: 'editor' | 'viewer';
    createdBy: string;
    expiresAt: Date;
    maxUses: number;
  },
): Promise<InvitationRow> {
  const result = await db.query<InvitationRow>(
    `INSERT INTO invitations
       (id, family_id, token_hash, token_prefix, role, created_by, expires_at, max_uses)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     RETURNING id, family_id, token_prefix, role, created_by, expires_at, max_uses, used_count, revoked_at, created_at`,
    [
      input.id,
      input.familyId,
      input.tokenHash,
      input.tokenPrefix,
      input.role,
      input.createdBy,
      input.expiresAt,
      input.maxUses,
    ],
  );
  return result.rows[0]!;
}

/** 按 token 摘要查邀请（join 家庭名/邀请人展示名）。 */
export async function findInvitationByTokenHash(
  db: Queryable,
  tokenHash: Buffer,
  options: { forUpdate?: boolean } = {},
): Promise<InvitationListRow | null> {
  const result = await db.query<InvitationListRow>(
    `SELECT i.id, i.family_id, i.token_prefix, i.role, i.created_by, i.expires_at,
            i.max_uses, i.used_count, i.revoked_at, i.created_at,
            f.name AS family_name, u.display_name AS inviter_name
       FROM invitations i
       JOIN families f ON f.id = i.family_id
       JOIN users u ON u.id = i.created_by
      WHERE i.token_hash = $1${options.forUpdate === true ? ' FOR UPDATE OF i' : ''}`,
    [tokenHash],
  );
  return result.rows[0] ?? null;
}

/** 邀请列表筛选：默认只看待处理，`all` 才含终态历史。 */
export type InvitationListStatus = 'pending' | 'all';

/** 家庭邀请列表查询参数。 */
export interface InvitationListOptions {
  /** 筛选：`pending` 只含待处理（未撤销、未用尽、未过期）；`all` 含终态历史。 */
  readonly status: InvitationListStatus;
  /** 单次最多返回条数（调用方保证 1..100）。 */
  readonly limit: number;
  /** 判定「待处理」的当前时刻；由服务层时钟注入，测试可固定。 */
  readonly now: Date;
}

/** 家庭邀请列表结果。 */
export interface InvitationListPage {
  /** 当前筛选结果，按创建时间倒序，最多 `limit` 条。 */
  readonly items: InvitationRow[];
  /** 家庭全部邀请记录数（含终态；供「待处理 / 历史」摘要）。 */
  readonly total: number;
  /** 家庭内待处理邀请数。 */
  readonly pendingCount: number;
}

/**
 * 待处理邀请条件：未撤销、未用尽、未过期。
 *
 * @remarks 与 `previewInvitation` 的失效原因（revoked/exhausted/expired）保持同口径：
 * 撤销优先、用尽次之、过期最后。终态记录不会被默认列表返回，只随保留期清理。
 */
const PENDING_INVITATION_SQL = 'revoked_at IS NULL AND used_count < max_uses AND expires_at > $2';

/** 邀请列表查询的列清单（与 `InvitationRow` 一一对应）。 */
const INVITATION_LIST_COLUMNS =
  'id, family_id, token_prefix, role, created_by, expires_at, max_uses, used_count, revoked_at, created_at';

/** 家庭邀请列表（管理）。 */
export async function listInvitations(
  db: Queryable,
  familyId: string,
  options: InvitationListOptions,
): Promise<InvitationListPage> {
  // 上限在仓储层再收敛一次，避免绕过路由校验的调用方把 limit 放大成全表扫描。
  const requested = Number.isFinite(options.limit) ? Math.trunc(options.limit) : 0;
  const limit = requested >= 1 ? Math.min(100, requested) : 50;
  const counts = await db.query<{ total: number; pending_count: number }>(
    `SELECT count(*)::int AS total,
            count(*) FILTER (WHERE ${PENDING_INVITATION_SQL})::int AS pending_count
       FROM invitations WHERE family_id = $1`,
    [familyId, options.now],
  );
  const items =
    options.status === 'pending'
      ? await db.query<InvitationRow>(
          `SELECT ${INVITATION_LIST_COLUMNS}
             FROM invitations
            WHERE family_id = $1 AND ${PENDING_INVITATION_SQL}
            ORDER BY created_at DESC
            LIMIT $3`,
          [familyId, options.now, limit],
        )
      : await db.query<InvitationRow>(
          `SELECT ${INVITATION_LIST_COLUMNS}
             FROM invitations
            WHERE family_id = $1
            ORDER BY created_at DESC
            LIMIT $2`,
          [familyId, limit],
        );
  const count = counts.rows[0];
  return {
    items: items.rows,
    total: count?.total ?? 0,
    pendingCount: count?.pending_count ?? 0,
  };
}

/** 邀请使用次数 +1。 */
export async function incrementInvitationUse(
  db: Queryable,
  invitationId: string,
): Promise<number> {
  const result = await db.query(
    'UPDATE invitations SET used_count = used_count + 1 WHERE id = $1 AND used_count < max_uses',
    [invitationId],
  );
  return result.rowCount ?? 0;
}

/** 撤销邀请。 */
export async function revokeInvitation(
  db: Queryable,
  invitationId: string,
  now: Date,
): Promise<void> {
  await db.query('UPDATE invitations SET revoked_at = $2 WHERE id = $1', [invitationId, now]);
}


/** 插入会话。 */
export async function insertSession(
  db: Queryable,
  input: {
    id: string;
    userId: string;
    tokenHash: Buffer;
    activeFamilyId: string | null;
    userAgent: string | null;
    ip: string | null;
    createdAt: Date;
    expiresAt: Date;
    /** 登录方式（passkey/password/recovery/pair/ops_recovery/register/invite）。 */
    authMethod?: string | null;
    /** 设备标签（UA 摘要）。 */
    deviceLabel?: string | null;
  },
): Promise<SessionRow> {
  const result = await db.query<SessionRow>(
    `INSERT INTO sessions
       (id, user_id, token_hash, active_family_id, user_agent, ip, created_at, last_seen_at,
        expires_at, auth_method, device_label)
     VALUES ($1, $2, $3, $4, $5, $6::inet, $7, $7, $8, $9, $10)
     RETURNING id, user_id, active_family_id, user_agent, ip::text AS ip, created_at, last_seen_at,
               expires_at, revoked_at, auth_method, step_up_at, step_up_method, device_label,
               revoked_reason`,
    [
      input.id,
      input.userId,
      input.tokenHash,
      input.activeFamilyId,
      input.userAgent,
      input.ip,
      input.createdAt,
      input.expiresAt,
      input.authMethod ?? null,
      input.deviceLabel ?? null,
    ],
  );
  return result.rows[0]!;
}

/** 按 token 摘要解析会话（join 当前家庭成员关系；无家庭时 role 为 null）。 */
export async function findSessionByTokenHash(
  db: Queryable,
  tokenHash: Buffer,
  now: Date,
): Promise<
  | (SessionRow & {
      display_name: string;
      login_id: string;
      timezone: string;
      member_id: string | null;
      role: string | null;
    })
  | null
> {
  const result = await db.query<
    SessionRow & {
      display_name: string;
      login_id: string;
      timezone: string;
      member_id: string | null;
      role: string | null;
    }
  >(
    `SELECT s.id, s.user_id, s.active_family_id, s.user_agent, s.ip::text AS ip,
            s.created_at, s.last_seen_at, s.expires_at, s.revoked_at,
            s.auth_method, s.step_up_at, s.step_up_method, s.device_label, s.revoked_reason,
            u.display_name, u.login_id, u.timezone,
            m.id AS member_id, m.role
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       LEFT JOIN family_members m
         ON m.family_id = s.active_family_id AND m.user_id = s.user_id
      WHERE s.token_hash = $1
        AND s.revoked_at IS NULL
        AND s.expires_at > $2`,
    [tokenHash, now],
  );
  return result.rows[0] ?? null;
}

/** 按 token 摘要读取会话（包含已吊销/过期行，供解析器区分 401 原因）。 */
export async function findSessionAnyStateByTokenHash(
  db: Queryable,
  tokenHash: Buffer,
): Promise<SessionRow | null> {
  const result = await db.query<SessionRow>(
    `SELECT id, user_id, active_family_id, user_agent, ip::text AS ip,
            created_at, last_seen_at, expires_at, revoked_at,
            auth_method, step_up_at, step_up_method, device_label, revoked_reason
       FROM sessions WHERE token_hash = $1`,
    [tokenHash],
  );
  return result.rows[0] ?? null;
}

/** 吊销用户在指定家庭下的全部有效会话（移除成员时同事务调用）。 */
export async function revokeMemberSessions(
  db: Queryable,
  userId: string,
  familyId: string,
  now: Date,
): Promise<void> {
  await db.query(
    `UPDATE sessions SET revoked_at = $3
      WHERE user_id = $1 AND revoked_at IS NULL
        AND (active_family_id = $2 OR active_family_id IS NULL)`,
    [userId, familyId, now],
  );
}

/** 更新会话活跃时间与滑动过期时间。 */
export async function touchSession(
  db: Queryable,
  sessionId: string,
  now: Date,
  expiresAt: Date,
): Promise<void> {
  await db.query(
    'UPDATE sessions SET last_seen_at = $2, expires_at = $3 WHERE id = $1 AND revoked_at IS NULL',
    [sessionId, now, expiresAt],
  );
}

/** 列出用户会话（不返回 token）。 */
export async function listSessionsByUser(
  db: Queryable,
  userId: string,
  now: Date,
): Promise<SessionListRow[]> {
  const result = await db.query<SessionListRow>(
    `SELECT id, user_id, active_family_id, user_agent, NULL::text AS ip_summary,
            created_at, last_seen_at, expires_at, revoked_at,
            auth_method, step_up_at, step_up_method, device_label, revoked_reason
       FROM sessions
      WHERE user_id = $1 AND revoked_at IS NULL AND expires_at > $2
      ORDER BY created_at DESC`,
    [userId, now],
  );
  return result.rows;
}

/** 按 id 查会话（仅自己可吊销）。 */
export async function findSessionById(
  db: Queryable,
  sessionId: string,
): Promise<SessionRow | null> {
  const result = await db.query<SessionRow>(
    `SELECT id, user_id, active_family_id, user_agent, ip::text AS ip,
            created_at, last_seen_at, expires_at, revoked_at
       FROM sessions WHERE id = $1`,
    [sessionId],
  );
  return result.rows[0] ?? null;
}

/** 吊销会话（并发幂等：已吊销时仍成功）。 */
export async function revokeSession(db: Queryable, sessionId: string, now: Date): Promise<void> {
  await db.query(
    'UPDATE sessions SET revoked_at = $2 WHERE id = $1 AND revoked_at IS NULL',
    [sessionId, now],
  );
}

/**
 * 吊销用户会话（可保留当前会话；并发幂等，返回实际吊销数）。
 *
 * @param db 执行器。
 * @param userId 用户 id。
 * @param keepSessionId 保留的会话 id；`null` 表示全部吊销。
 * @param now 吊销时刻。
 * @returns 实际吊销的会话数（不含保留会话、不含已吊销会话）。
 */
export async function revokeUserSessions(
  db: Queryable,
  userId: string,
  keepSessionId: string | null,
  now: Date,
): Promise<number> {
  const result = await db.query(
    `UPDATE sessions SET revoked_at = $3
      WHERE user_id = $1 AND revoked_at IS NULL
        AND ($2::uuid IS NULL OR id <> $2::uuid)
      RETURNING id`,
    [userId, keepSessionId, now],
  );
  return result.rowCount ?? 0;
}

/**
 * 轮换当前会话 token（旧 token 立即失效，过期时间不变）。
 *
 * @param db 执行器。
 * @param sessionId 会话 id。
 * @param userId 归属用户（防越权）。
 * @param tokenHash 新 token 摘要。
 * @param now 更新时间（last_seen_at）。
 * @returns 更新后的会话行；会话已吊销/不存在返回 null。
 */
export async function rotateSessionToken(
  db: Queryable,
  sessionId: string,
  userId: string,
  tokenHash: Buffer,
  now: Date,
): Promise<SessionRow | null> {
  const result = await db.query<SessionRow>(
    `UPDATE sessions
        SET token_hash = $3, last_seen_at = $4
      WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL
      RETURNING id, user_id, active_family_id, user_agent, ip::text AS ip, created_at, last_seen_at,
                expires_at, revoked_at, auth_method, step_up_at, step_up_method, device_label,
                revoked_reason`,
    [sessionId, userId, tokenHash, now],
  );
  return result.rows[0] ?? null;
}

/**
 * 清空用户会话的 activeFamily（退出家庭后不得继续以该家庭作用域访问）。
 *
 * @param db 执行器。
 * @param userId 用户 id。
 * @param now 更新时间。
 * @returns 受影响会话数。
 */
export async function clearActiveFamilyForUser(db: Queryable, userId: string, now: Date): Promise<number> {
  const result = await db.query(
    `UPDATE sessions SET active_family_id = NULL, last_seen_at = $2
      WHERE user_id = $1 AND active_family_id IS NOT NULL`,
    [userId, now],
  );
  return result.rowCount ?? 0;
}

/**
 * 记录当前会话的 step-up（Passkey 重验）时间。
 *
 * @param db 执行器。
 * @param sessionId 会话 id。
 * @param userId 归属用户（防越权）。
 * @param method step-up 方式（当前仅 `passkey`）。
 * @param now 验证时刻。
 * @param expiresAt 不单独存储；读取时按 5 分钟窗口判定。
 * @returns 是否更新到有效会话；会话已吊销/不存在返回 false。
 */
export async function recordSessionStepUp(
  db: Queryable,
  sessionId: string,
  userId: string,
  method: 'passkey' | 'password',
  now: Date,
): Promise<boolean> {
  const result = await db.query(
    `UPDATE sessions SET step_up_at = $4, step_up_method = $3
      WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL`,
    [sessionId, userId, method, now],
  );
  return (result.rowCount ?? 0) > 0;
}

/**
 * 定向吊销某用户的一个会话（owner 治理；跨用户按不存在处理）。
 *
 * @param db 执行器。
 * @param userId 目标用户 id。
 * @param sessionId 会话 id。
 * @param now 吊销时间。
 * @returns 是否实际吊销（已吊销/不存在/跨用户返回 false）。
 */
export async function revokeUserSessionById(
  db: Queryable,
  userId: string,
  sessionId: string,
  now: Date,
): Promise<boolean> {
  const result = await db.query(
    `UPDATE sessions SET revoked_at = $3, revoked_reason = 'admin_revoke'
      WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL`,
    [sessionId, userId, now],
  );
  return (result.rowCount ?? 0) > 0;
}
