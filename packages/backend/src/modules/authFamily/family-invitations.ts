import type { CreateInvitationRequest, InvitationListQuery } from '@guiwei/shared';

import { resourceNotFound, roleForbidden } from './errors.js';
import { EVENTS } from './events.js';
import {
  findInvitationByTokenHash,
  insertAuditLog,
  insertInvitation,
  listInvitations,
} from './repository.js';
import { generateToken, hashSecret, newId, type AuthenticatedSession, type RequestMeta } from './types.js';
import { FamilyServiceCore } from './family-core.js';
import { toInvitationDto } from './family-dto.js';

/**
 * 家庭邀请（创建/列表/撤销/预览）。
 *
 * 职责：token 明文仅创建时返回一次（DB 只存 sha256）；管理权限校验与撤销并发幂等（条件 UPDATE）；
 * 预览为公开端点，只暴露最低必要信息与 `valid/reason`。
 *
 * 边界：邀请接受由认证服务在系统作用域处理（见 auth-invite.ts）。
 */
export class FamilyInvitationMethods extends FamilyServiceCore {
  /** 创建邀请（token 明文仅本次返回）。 */
  async createInvitation(
    session: AuthenticatedSession,
    input: CreateInvitationRequest,
    meta: RequestMeta,
  ): Promise<Record<string, unknown>> {
    const scope = this.scope(session);
    if (scope.role !== 'owner' && scope.role !== 'admin') {
      throw roleForbidden();
    }
    const now = this.clock();
    const token = generateToken(24);
    return this.uow.run(this.uowScope(session), { requestId: meta.requestId ?? 'family:invitation:create' }, async (tx) => {
      const invitation = await insertInvitation(tx, {
        id: newId(),
        familyId: scope.familyId,
        tokenHash: hashSecret(token),
        tokenPrefix: token.slice(0, 6),
        role: input.role,
        createdBy: session.userId,
        expiresAt: new Date(now.getTime() + input.ttlDays * 24 * 60 * 60 * 1000),
        maxUses: input.maxUses,
      });
      await insertAuditLog(
        tx,
        {
          familyId: scope.familyId,
          actorUserId: session.userId,
          sessionId: session.sessionId,
          action: EVENTS.INVITATION_CREATE,
          entityType: 'invitation',
          entityId: invitation.id,
          summary: { role: invitation.role, maxUses: invitation.max_uses },
          requestId: meta.requestId,
          ip: meta.ip,
          userAgent: meta.userAgent,
        },
        now,
      );
      return { invitation: toInvitationDto(invitation), token };
    });
  }

  /**
   * 邀请列表（管理）。
   *
   * @remarks 默认只返回待处理邀请；`status=all` 才含终态历史（已撤销/已用尽/已过期）。
   * 终态记录在过期 30 天后由 `ops.cleanup` 的 `lifecycle-expired` 目标物理清理；
   * `total`/`pendingCount` 全量计数不受 limit 影响，供页面摘要使用。
   */
  async listInvitations(
    session: AuthenticatedSession,
    query: InvitationListQuery,
  ): Promise<Record<string, unknown>> {
    const scope = this.scope(session);
    if (scope.role !== 'owner' && scope.role !== 'admin') {
      throw roleForbidden();
    }
    const page = await listInvitations(this.executor(), scope.familyId, {
      status: query.status,
      limit: query.limit,
      now: this.clock(),
    });
    const matched = query.status === 'pending' ? page.pendingCount : page.total;
    return {
      items: page.items.map(toInvitationDto),
      total: page.total,
      pendingCount: page.pendingCount,
      hasMore: matched > page.items.length,
    };
  }

  /** 撤销邀请（管理；并发幂等）。 */
  async revokeInvitation(
    session: AuthenticatedSession,
    invitationId: string,
    meta: RequestMeta,
  ): Promise<void> {
    const scope = this.scope(session);
    if (scope.role !== 'owner' && scope.role !== 'admin') {
      throw roleForbidden();
    }
    const now = this.clock();
    await this.uow.run(this.uowScope(session), { requestId: meta.requestId ?? 'family:invitation:revoke' }, async (tx) => {
      const result = await tx.query(
        `UPDATE invitations SET revoked_at = $3
          WHERE id = $1 AND family_id = $2 AND revoked_at IS NULL`,
        [invitationId, scope.familyId, now],
      );
      if ((result.rowCount ?? 0) === 0) {
        throw resourceNotFound('邀请不存在或已撤销');
      }
      await insertAuditLog(
        tx,
        {
          familyId: scope.familyId,
          actorUserId: session.userId,
          sessionId: session.sessionId,
          action: EVENTS.INVITATION_REVOKE,
          entityType: 'invitation',
          entityId: invitationId,
          requestId: meta.requestId,
          ip: meta.ip,
          userAgent: meta.userAgent,
        },
        now,
      );
    });
  }

  /** 邀请预览（公开端点；仅暴露最低必要信息）。 */
  async previewInvitation(token: string): Promise<Record<string, unknown>> {
    const now = this.clock();
    const invitation = await findInvitationByTokenHash(this.executor(), hashSecret(token));
    if (invitation === null) {
      throw resourceNotFound('邀请不存在');
    }
    const reason =
      invitation.revoked_at !== null
        ? 'revoked'
        : invitation.used_count >= invitation.max_uses
          ? 'exhausted'
          : invitation.expires_at.getTime() <= now.getTime()
            ? 'expired'
            : null;
    return {
      familyName: invitation.family_name,
      role: invitation.role,
      valid: reason === null,
      reason,
      expiresAt: invitation.expires_at.toISOString(),
      inviterName: invitation.inviter_name,
    };
  }
}
