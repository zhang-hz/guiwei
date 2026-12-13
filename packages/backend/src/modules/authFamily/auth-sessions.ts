import {
  resourceNotFound,
} from './errors.js';
import {
  countUnusedRecoveryCodes,
  findFamilyById,
  findFirstMembership,
  findMemberByUser,
  findSessionById,
  findUserById,
  insertAuditLog,
  listSessionsByUser,
  revokeSession,
} from './repository.js';
import { EVENTS } from './events.js';
import { maskIp, normalizeSettings, toApiRole } from './support.js';
import { describeSessionDevice } from './device-label.js';
import { AuthServiceCore } from './auth-core.js';
import type { AuthenticatedSession } from './types.js';

/**
 * 会话生命周期：会话详情、会话列表、吊销单会话与登出。
 *
 * 职责：组装 `GET /auth/session` 响应（用户/家庭摘要/能力开关/剩余恢复码）、
 * 列出当前用户有效会话、吊销自己会话（跨用户按不存在处理）与登出。
 *
 * 边界：会话签发在 {@link AuthServiceCore}（登录/注册流程复用）；不生成 HTTP 响应/Cookie。
 */
export class SessionAuthMethods extends AuthServiceCore {
  /** 会话详情（`GET /auth/session`）：会话/用户/家庭摘要/能力开关/剩余恢复码。 */
  async describeSession(session: AuthenticatedSession): Promise<Record<string, unknown>> {
    return this.describeSessionById(session.sessionId, session.userId);
  }

  /** 按会话 id/用户 id 构造会话响应（登录/注册完成时使用）。 */
  async describeSessionById(sessionId: string, userId: string): Promise<Record<string, unknown>> {
    const user = await findUserById(this.executor(), userId);
    if (user === null) {
      throw resourceNotFound('用户不存在');
    }
    const sessionRow = await findSessionById(this.executor(), sessionId);
    if (sessionRow === null) {
      throw resourceNotFound('会话不存在');
    }
    const familyId =
      sessionRow.active_family_id ??
      (await findFirstMembership(this.executor(), userId))?.family_id ??
      null;
    let familySummary: Record<string, unknown> | null = null;
    let aiAvailable = false;
    let catalogEnabled = this.config.catalog.enabled;
    let modelStudio = this.config.models.generationEnabled;
    if (familyId !== null) {
      const family = await findFamilyById(this.executor(), familyId);
      const member = await findMemberByUser(this.executor(), familyId, userId);
      if (family !== null && member !== null) {
        const settings = normalizeSettings(family.settings);
        familySummary = {
          id: family.id,
          name: family.name,
          role: toApiRole(member.role),
          ownerUserId: family.owner_user_id,
        };
        aiAvailable = this.config.ai.enabled && settings.ai.enabled && member.ai_enabled;
        catalogEnabled = this.config.catalog.enabled && settings.catalog.enabled;
        modelStudio = this.config.models.generationEnabled && settings.model.allowFamilyGeneration;
      }
    }
    const remaining = await countUnusedRecoveryCodes(this.executor(), userId);
    return {
      session: {
        id: sessionRow.id,
        createdAt: sessionRow.created_at.toISOString(),
        expiresAt: sessionRow.expires_at.toISOString(),
        authMethod: sessionRow.auth_method,
        deviceLabel: sessionRow.device_label,
      },
      user: {
        id: user.id,
        loginId: user.login_id,
        displayName: user.display_name,
        timezone: user.timezone,
      },
      family: familySummary,
      features: {
        aiEnabled: this.config.ai.enabled,
        aiAvailable,
        catalogEnabled,
        modelStudio,
      },
      recoveryCodesRemaining: remaining,
    };
  }

  /** 当前用户会话列表（隐藏已超过绝对有效期的会话，与解析器判定一致）。 */
  async listSessions(sessionId: string, userId: string): Promise<Record<string, unknown>> {
    const now = this.clock();
    const absoluteCutoff = new Date(
      now.getTime() - this.config.session.absoluteDays * 24 * 60 * 60 * 1000,
    );
    const rows = (await listSessionsByUser(this.executor(), userId, now)).filter(
      (row) => row.created_at.getTime() > absoluteCutoff.getTime(),
    );
    return {
      items: rows.map((row) => {
        const device = describeSessionDevice({
          deviceLabel: row.device_label,
          userAgent: row.user_agent,
        });
        return {
          id: row.id,
          current: row.id === sessionId,
          userAgent: row.user_agent,
          ipSummary: maskIp(row.ip_summary),
          createdAt: row.created_at.toISOString(),
          lastSeenAt: row.last_seen_at.toISOString(),
          expiresAt: row.expires_at.toISOString(),
          authMethod: row.auth_method,
          deviceLabel: row.device_label,
          deviceName: device.deviceName,
          deviceKind: device.deviceKind,
        };
      }),
    };
  }

  /** 吊销指定会话（仅自己；跨用户按不存在处理）。 */
  async revokeSession(sessionId: string, userId: string): Promise<void> {
    const row = await findSessionById(this.executor(), sessionId);
    if (row === null || row.user_id !== userId) {
      throw resourceNotFound('会话不存在');
    }
    const now = this.clock();
    await this.uow.runSystem({ requestId: 'auth:session:revoke' }, async (tx) => {
      await revokeSession(tx, sessionId, now);
      await insertAuditLog(
        tx,
        {
          familyId: row.active_family_id,
          actorUserId: userId,
          sessionId,
          action: EVENTS.SESSION_REVOKED,
          entityType: 'session',
          entityId: sessionId,
        },
        now,
      );
    });
  }

  /** 登出：吊销当前会话。 */
  async logout(session: AuthenticatedSession): Promise<void> {
    const now = this.clock();
    await this.uow.runSystem({ requestId: 'auth:logout' }, async (tx) => {
      await revokeSession(tx, session.sessionId, now);
      await insertAuditLog(
        tx,
        {
          familyId: session.familyId,
          actorUserId: session.userId,
          sessionId: session.sessionId,
          action: EVENTS.LOGOUT,
          entityType: 'session',
          entityId: session.sessionId,
        },
        now,
      );
    });
  }
}
