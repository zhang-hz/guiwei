import { randomUUID } from 'node:crypto';

import { redactSensitiveRecord } from '../../observability/redaction.js';

import type { QueryFn } from '../../db/query.js';

import type { FamilyMemberRow, InvitationRow, SessionRow } from './types.js';

/**
 * 认证与家庭域仓储的公共类型、审计写入与主键生成。
 *
 * 职责：`Queryable` 执行器契约、列表行类型（邀请/成员/会话/偏好）、审计参数与 `insertAuditLog`；
 * 供 `repository-auth`/`repository-family`/`repository-invite-session` 复用，避免重复定义。
 *
 * 边界：所有时间由调用方传入 `now`（测试可注入时钟）；不拼接用户输入到 SQL 文本。
 */

/** 可执行查询的最小接口（Pool 或事务客户端）。 */
export type Queryable = { query: QueryFn };

/** 邀请行（含展示所需关联字段）。 */
export interface InvitationListRow extends InvitationRow {
  family_name: string;
  inviter_name: string;
}

/** 成员列表行（join users）。 */
export interface MemberListRow extends FamilyMemberRow {
  display_name: string;
  login_id: string;
}

/** 会话列表行。 */
export interface SessionListRow extends SessionRow {
  ip_summary: string | null;
}

/** 偏好行。 */
export interface PreferencesRow {
  recent_searches: string[];
  notification_prefs: { mutedKinds?: string[] };
}

/** 审计写入参数。 */
export interface AuditInput {
  familyId: string | null;
  actorUserId: string | null;
  sessionId: string | null;
  action: string;
  entityType: string | null;
  entityId: string | null;
  summary?: Record<string, unknown>;
  requestId?: string | undefined;
  ip?: string | undefined;
  userAgent?: string | undefined;
  result?: 'success' | 'failure';
  failureCode?: string | undefined;
}

/** 写入审计日志（认证/家庭域高敏操作；同事务写入）。 */
export async function insertAuditLog(
  db: Queryable,
  input: AuditInput,
  now: Date,
): Promise<void> {
  await db.query(
    `INSERT INTO audit_logs
       (id, family_id, actor_user_id, session_id, action, entity_type, entity_id, result,
        failure_code, summary, request_id, ip, user_agent, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, $11, $12::inet, $13, $14)`,
    [
      newPrimaryKey(),
      input.familyId,
      input.actorUserId,
      input.sessionId,
      input.action,
      input.entityType,
      input.entityId,
      input.result ?? 'success',
      input.failureCode ?? null,
      JSON.stringify(redactSensitiveRecord(input.summary ?? {})),
      input.requestId ?? null,
      input.ip ?? null,
      input.userAgent ?? null,
      now,
    ],
  );
}
/** 审计主键（避免调用方重复 import；认证/家庭/邀请会话仓储共用）。 */
export function newPrimaryKey(): string {
  return randomUUID();
}
