/**
 * 家庭 owner 的成员治理：显示名、停用/启用、成员安全总览与定向吊销。
 *
 * 职责：
 * - `PATCH /admin/users/:id/display-name`：改成员显示名（账号级），同事务通知本人；
 * - `POST /admin/users/:id/suspend|resume`：状态迁移 + 停用即吊销全部会话 + 通知本人；
 * - `GET /admin/users/:id/security`：owner 可见的会话/Passkey/恢复码治理事实（无明文/凭据）；
 * - `DELETE /admin/users/:id/sessions/:sessionId|sessions|passkeys/:passkeyId|recovery-codes`：
 *   定向吊销，幂等（已不存在返回 revoked=0），全部写审计。
 *
 * 边界：不做账号删除、不改角色（角色/移除由家庭成员端点负责）、不展示恢复码明文或 Passkey 凭据；
 * 目标必须是当前家庭有效成员，跨家庭统一 404（不泄露账号存在性）。
 *
 * 依赖方向：本模块 → 认证/家庭仓储 + 通知事件生产者；不依赖 HTTP 层。
 *
 * 权威文档：docs/architecture/backend/auth-and-security.md §5/§6。
 */
import type {
  AdminDisplayNamePatch,
  AdminMemberSecurityResponse,
  AdminRevokeResponse,
  AdminUserStatusRequest,
  AdminUserStatusResponse,
} from '@guiwei/shared';

import { domainConflict, resourceNotFound, roleForbidden } from './errors.js';
import { EVENTS } from './events.js';
import {
  countUnusedRecoveryCodes,
  deletePasskey,
  deleteUnusedRecoveryCodes,
  describeRecoveryCodeStatus,
  findPasswordHash,
  insertAuditLog,
  listPasskeySummaries,
  selectUserStatusMeta,
  updateUserDisplayName,
  updateUserStatus,
} from './repository.js';
import {
  listSessionsByUser,
  revokeUserSessionById,
  revokeUserSessions,
} from './repository-invite-session.js';
import { findFamilyAccount } from './repository-admin-users.js';
import { describeSessionDevice } from './device-label.js';
import { toPasskeySummary } from './passkey-summary.js';
import { toAdminUser } from './auth-admin-users.js';
import {
  notifyAccountDisplayNameChanged,
  notifyAccountStatusChanged,
} from '../notify/event-notifier.js';
import { AuthServiceCore } from './auth-core.js';
import type { AuthenticatedSession, RequestMeta } from './types.js';

/** owner 上下文（家庭/操作者/会话）。 */
interface OwnerContext {
  readonly familyId: string;
  readonly actorUserId: string;
  readonly sessionId: string;
}

/** 目标成员读取结果。 */
interface TargetMember {
  readonly userId: string;
  readonly memberId: string;
  readonly displayName: string;
  readonly status: 'active' | 'suspended';
}

/**
 * 成员治理职责（mixin 组合进 `AuthService`）。
 */
export class MemberAdminAuthMethods extends AuthServiceCore {
  /**
   * 改成员显示名（账号级；显示在家庭成员列表与账号页）。
   *
   * @param session 当前会话（owner）。
   * @param userId 目标用户 id。
   * @param input 新显示名。
   * @param meta 请求元信息（审计/链路）。
   * @returns 更新后的用户 DTO。
   * @throws {AuthFamilyError} `FORBIDDEN` 非 owner；`NOT_FOUND` 目标不在家庭；`VALIDATION_FAILED` 名称非法。
   */
  async setAdminDisplayName(
    session: AuthenticatedSession,
    userId: string,
    input: AdminDisplayNamePatch,
    meta: RequestMeta,
  ): Promise<{ user: ReturnType<typeof toAdminUser> }> {
    const context = this.memberOwnerContext(session);
    const target = await this.memberTarget(context.familyId, userId);
    if (target.displayName === input.displayName) {
      const row = await findFamilyAccount(this.executor(), context.familyId, userId);
      if (row === null) {
        throw resourceNotFound('这个人已不在家庭里');
      }
      return { user: toAdminUser(row, session.userId) };
    }
    const now = this.clock();
    return this.uow.runSystem({ requestId: meta.requestId ?? 'admin:user:display-name' }, async (tx) => {
      const updated = await updateUserDisplayName(tx, userId, input.displayName, now);
      if (!updated) {
        throw resourceNotFound('这个人已不在家庭里');
      }
      await insertAuditLog(
        tx,
        {
          familyId: context.familyId,
          actorUserId: context.actorUserId,
          sessionId: context.sessionId,
          action: EVENTS.ADMIN_USER_DISPLAY_NAME_CHANGED,
          entityType: 'user',
          entityId: userId,
          summary: { fromName: target.displayName, toName: input.displayName },
          requestId: meta.requestId,
          ip: meta.ip,
          userAgent: meta.userAgent,
        },
        now,
      );
      await notifyAccountDisplayNameChanged(tx, {
        familyId: context.familyId,
        memberId: target.memberId,
        requestKey: meta.requestId ?? userId,
        fromName: target.displayName,
        toName: input.displayName,
      });
      const row = await findFamilyAccount(tx, context.familyId, userId);
      if (row === null) {
        throw resourceNotFound('这个人已不在家庭里');
      }
      return { user: toAdminUser(row, session.userId) };
    });
  }

  /**
   * 停用成员账号：状态 `suspended` + 吊销全部会话 + 通知本人。
   *
   * @param session 当前会话（owner）。
   * @param userId 目标用户 id。
   * @param input 可选原因。
   * @param meta 请求元信息。
   * @returns 最新用户 DTO 与被吊销会话数。
   * @throws {AuthFamilyError} `FORBIDDEN` 非 owner/停用自己；`NOT_FOUND` 目标不在家庭。
   */
  async suspendAdminUser(
    session: AuthenticatedSession,
    userId: string,
    input: AdminUserStatusRequest,
    meta: RequestMeta,
  ): Promise<AdminUserStatusResponse> {
    const context = this.memberOwnerContext(session);
    if (userId === session.userId) {
      throw domainConflict('不能停用自己的账号；请先转移所有权或由其他所有者操作');
    }
    return this.changeStatus(session, context, userId, 'suspended', input, meta);
  }

  /**
   * 恢复成员账号：状态 `active`；不恢复旧会话（需重新登录）。
   *
   * @param session 当前会话（owner）。
   * @param userId 目标用户 id。
   * @param input 可选原因。
   * @param meta 请求元信息。
   * @returns 最新用户 DTO（revokedSessions 恒为 0）。
   */
  async resumeAdminUser(
    session: AuthenticatedSession,
    userId: string,
    input: AdminUserStatusRequest,
    meta: RequestMeta,
  ): Promise<AdminUserStatusResponse> {
    const context = this.memberOwnerContext(session);
    return this.changeStatus(session, context, userId, 'active', input, meta);
  }

  /**
   * 成员安全总览：会话/Passkey/恢复码/状态元数据（owner 只读）。
   *
   * @param session 当前会话（owner）。
   * @param userId 目标用户 id。
   * @returns 安全治理视图（无凭据明文）。
   * @throws {AuthFamilyError} `FORBIDDEN` 非 owner；`NOT_FOUND` 目标不在家庭。
   */
  async getMemberSecurity(
    session: AuthenticatedSession,
    userId: string,
  ): Promise<AdminMemberSecurityResponse> {
    const context = this.memberOwnerContext(session);
    // 目标校验：必须是当前家庭有效成员（跨家庭统一 404）。
    await this.memberTarget(context.familyId, userId);
    const now = this.clock();
    const [sessions, passkeyRows, recovery, passwordHash, statusMeta, row] = await Promise.all([
      listSessionsByUser(this.executor(), userId, now),
      listPasskeySummaries(this.executor(), userId),
      describeRecoveryCodeStatus(this.executor(), userId, now),
      findPasswordHash(this.executor(), userId),
      selectUserStatusMeta(this.executor(), userId),
      findFamilyAccount(this.executor(), context.familyId, userId),
    ]);
    if (row === null || statusMeta === null) {
      throw resourceNotFound('这个人已不在家庭里');
    }
    return {
      user: toAdminUser(row, session.userId),
      statusMeta: {
        changedAt: statusMeta.changed_at === null ? null : statusMeta.changed_at.toISOString(),
        changedByName: statusMeta.changed_by_name,
        reason: statusMeta.reason,
      },
      sessions: sessions.map((item) => {
        const device = describeSessionDevice({
          deviceLabel: item.device_label,
          userAgent: item.user_agent,
        });
        return {
          id: item.id,
          deviceName: device.deviceName,
          deviceKind: device.deviceKind,
          authMethod: item.auth_method,
          createdAt: item.created_at.toISOString(),
          lastSeenAt: item.last_seen_at.toISOString(),
          expiresAt: item.expires_at.toISOString(),
        };
      }),
      passkeys: passkeyRows.map((item) => {
        const summary = toPasskeySummary(item);
        return {
          id: summary.id,
          deviceName: summary.deviceName,
          createdAt: summary.createdAt,
          lastUsedAt: summary.lastUsedAt,
          transports: summary.transports,
        };
      }),
      recovery: {
        availableCount: recovery.available,
        format:
          recovery.available === 0
            ? ('none' as const)
            : recovery.legacyAvailable > 0 && recovery.modernAvailable > 0
              ? ('mixed' as const)
              : recovery.legacyAvailable > 0
                ? ('legacy' as const)
                : ('modern' as const),
        expiresAt: recovery.expiresAt === null ? null : recovery.expiresAt.toISOString(),
      },
      passwordSet: passwordHash !== null,
    };
  }

  /**
   * 定向吊销成员会话（幂等）。
   *
   * @param session 当前会话（owner）。
   * @param userId 目标用户 id。
   * @param sessionId 目标会话 id。
   * @param meta 请求元信息。
   * @returns 吊销数量（0 表示已不存在/已吊销）。
   */
  async revokeMemberSession(
    session: AuthenticatedSession,
    userId: string,
    sessionId: string,
    meta: RequestMeta,
  ): Promise<AdminRevokeResponse> {
    const context = this.memberOwnerContext(session);
    if (sessionId === session.sessionId) {
      throw domainConflict('不能通过成员治理吊销当前会话；请在账号页退出登录');
    }
    await this.memberTarget(context.familyId, userId);
    const now = this.clock();
    return this.uow.runSystem({ requestId: meta.requestId ?? 'admin:user:session-revoke' }, async (tx) => {
      const revoked = await revokeUserSessionById(tx, userId, sessionId, now);
      if (revoked) {
        await insertAuditLog(
          tx,
          {
            familyId: context.familyId,
            actorUserId: context.actorUserId,
            sessionId: context.sessionId,
            action: EVENTS.ADMIN_USER_SESSION_REVOKED,
            entityType: 'session',
            entityId: sessionId,
            summary: { targetUserId: userId },
            requestId: meta.requestId,
            ip: meta.ip,
            userAgent: meta.userAgent,
          },
          now,
        );
      }
      return { revoked: revoked ? 1 : 0 };
    });
  }

  /**
   * 吊销成员全部会话（幂等；用于设备丢失/疑似泄露的应急处置）。
   *
   * @param session 当前会话（owner）。
   * @param userId 目标用户 id。
   * @param meta 请求元信息。
   * @returns 吊销数量。
   */
  async revokeMemberSessions(
    session: AuthenticatedSession,
    userId: string,
    meta: RequestMeta,
  ): Promise<AdminRevokeResponse> {
    const context = this.memberOwnerContext(session);
    await this.memberTarget(context.familyId, userId);
    const now = this.clock();
    return this.uow.runSystem({ requestId: meta.requestId ?? 'admin:user:sessions-revoke' }, async (tx) => {
      const revoked = await revokeUserSessions(tx, userId, null, now);
      if (revoked > 0) {
        await insertAuditLog(
          tx,
          {
            familyId: context.familyId,
            actorUserId: context.actorUserId,
            sessionId: context.sessionId,
            action: EVENTS.ADMIN_USER_SESSIONS_REVOKED,
            entityType: 'user',
            entityId: userId,
            summary: { sessionsRevoked: revoked },
            requestId: meta.requestId,
            ip: meta.ip,
            userAgent: meta.userAgent,
          },
          now,
        );
      }
      return { revoked };
    });
  }

  /**
   * 吊销成员一个 Passkey（幂等；软删保留审计行）。
   *
   * @param session 当前会话（owner）。
   * @param userId 目标用户 id。
   * @param passkeyId Passkey 记录 id。
   * @param meta 请求元信息。
   * @returns 吊销数量（0 表示已不存在/已吊销/不属于该用户）。
   */
  async revokeMemberPasskey(
    session: AuthenticatedSession,
    userId: string,
    passkeyId: string,
    meta: RequestMeta,
  ): Promise<AdminRevokeResponse> {
    const context = this.memberOwnerContext(session);
    await this.memberTarget(context.familyId, userId);
    const now = this.clock();
    return this.uow.runSystem({ requestId: meta.requestId ?? 'admin:user:passkey-revoke' }, async (tx) => {
      const revoked = await deletePasskey(tx, userId, passkeyId, now);
      if (revoked) {
        await insertAuditLog(
          tx,
          {
            familyId: context.familyId,
            actorUserId: context.actorUserId,
            sessionId: context.sessionId,
            action: EVENTS.ADMIN_USER_PASSKEY_REVOKED,
            entityType: 'passkey',
            entityId: passkeyId,
            summary: { targetUserId: userId },
            requestId: meta.requestId,
            ip: meta.ip,
            userAgent: meta.userAgent,
          },
          now,
        );
      }
      return { revoked: revoked ? 1 : 0 };
    });
  }

  /**
   * 吊销成员未使用的全部恢复码（幂等；用于恢复码疑似泄露）。
   *
   * @param session 当前会话（owner）。
   * @param userId 目标用户 id。
   * @param meta 请求元信息。
   * @returns 吊销数量（可用恢复码数；无可用码为 0）。
   */
  async revokeMemberRecoveryCodes(
    session: AuthenticatedSession,
    userId: string,
    meta: RequestMeta,
  ): Promise<AdminRevokeResponse> {
    const context = this.memberOwnerContext(session);
    await this.memberTarget(context.familyId, userId);
    const now = this.clock();
    return this.uow.runSystem(
      { requestId: meta.requestId ?? 'admin:user:recovery-revoke' },
      async (tx) => {
        const available = await countUnusedRecoveryCodes(tx, userId);
        if (available === 0) {
          return { revoked: 0 };
        }
        await deleteUnusedRecoveryCodes(tx, userId);
        await insertAuditLog(
          tx,
          {
            familyId: context.familyId,
            actorUserId: context.actorUserId,
            sessionId: context.sessionId,
            action: EVENTS.ADMIN_USER_RECOVERY_CODES_REVOKED,
            entityType: 'user',
            entityId: userId,
            summary: { revoked: available },
            requestId: meta.requestId,
            ip: meta.ip,
            userAgent: meta.userAgent,
          },
          now,
        );
        return { revoked: available };
      },
    );
  }

  /** 停用/启用共用实现（状态迁移 + 停用吊销会话 + 通知 + 审计）。 */
  private async changeStatus(
    session: AuthenticatedSession,
    context: OwnerContext,
    userId: string,
    status: 'active' | 'suspended',
    input: AdminUserStatusRequest,
    meta: RequestMeta,
  ): Promise<AdminUserStatusResponse> {
    const target = await this.memberTarget(context.familyId, userId);
    if (target.status === status) {
      const row = await findFamilyAccount(this.executor(), context.familyId, userId);
      if (row === null) {
        throw resourceNotFound('这个人已不在家庭里');
      }
      return { user: toAdminUser(row, session.userId), revokedSessions: 0 };
    }
    const now = this.clock();
    return this.uow.runSystem(
      { requestId: meta.requestId ?? `admin:user:${status === 'suspended' ? 'suspend' : 'resume'}` },
      async (tx) => {
        const updated = await updateUserStatus(tx, {
          userId,
          status,
          changedBy: context.actorUserId,
          reason: input.reason ?? null,
          now,
        });
        if (!updated) {
          throw resourceNotFound('这个人已不在家庭里');
        }
        const revokedSessions =
          status === 'suspended' ? await revokeUserSessions(tx, userId, null, now) : 0;
        await insertAuditLog(
          tx,
          {
            familyId: context.familyId,
            actorUserId: context.actorUserId,
            sessionId: context.sessionId,
            action:
              status === 'suspended' ? EVENTS.ADMIN_USER_SUSPENDED : EVENTS.ADMIN_USER_RESUMED,
            entityType: 'user',
            entityId: userId,
            summary: { previousStatus: target.status, status, reason: input.reason ?? null, revokedSessions },
            requestId: meta.requestId,
            ip: meta.ip,
            userAgent: meta.userAgent,
          },
          now,
        );
        await notifyAccountStatusChanged(tx, {
          familyId: context.familyId,
          memberId: target.memberId,
          requestKey: meta.requestId ?? userId,
          suspended: status === 'suspended',
        });
        const row = await findFamilyAccount(tx, context.familyId, userId);
        if (row === null) {
          throw resourceNotFound('这个人已不在家庭里');
        }
        return { user: toAdminUser(row, session.userId), revokedSessions };
      },
    );
  }

  /** 读取目标成员（必须是当前家庭有效成员；跨家庭 404）。 */
  private async memberTarget(familyId: string, userId: string): Promise<TargetMember> {
    const row = await findFamilyAccount(this.executor(), familyId, userId);
    if (row === null) {
      throw resourceNotFound('这个人已不在家庭里');
    }
    return {
      userId: row.user_id,
      memberId: row.member_id,
      displayName: row.display_name,
      status: row.status,
    };
  }

  /** owner 校验（与 `AdminUserAuthMethods` 同语义）。 */
  private memberOwnerContext(session: AuthenticatedSession): OwnerContext {
    if (session.familyId === null || session.memberId === null) {
      throw roleForbidden('需要先加入家庭');
    }
    if (session.role !== 'owner') {
      throw roleForbidden('只有家庭所有者可以管理账号');
    }
    return {
      familyId: session.familyId,
      actorUserId: session.userId,
      sessionId: session.sessionId,
    };
  }
}
