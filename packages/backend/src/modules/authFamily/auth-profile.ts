/**
 * 账号资料自助：显示名修改（`PATCH /auth/profile`）。
 *
 * 职责：本人修改 `users.display_name`，写审计并返回新值；登录名/角色/家庭归属不在此修改。
 *
 * 边界：不提供用户名自助修改（唯一性/审计引用影响大，走运维修正）；不做邮箱/头像（当前无契约）。
 *
 * 依赖方向：本模块 → 认证仓储；不依赖 HTTP 层。
 *
 * 权威文档：docs/architecture/backend/auth-and-security.md §6（账号资料）。
 */
import type { ProfilePatchRequest, ProfilePatchResponse } from '@guiwei/shared';

import { resourceNotFound } from './errors.js';
import { EVENTS } from './events.js';
import { insertAuditLog, updateUserDisplayName } from './repository.js';
import { AuthServiceCore } from './auth-core.js';
import type { AuthenticatedSession, RequestMeta } from './types.js';

/**
 * 账号资料职责（mixin 组合进 `AuthService`）。
 */
export class ProfileAuthMethods extends AuthServiceCore {
  /**
   * 修改本人显示名（幂等：同值不写审计）。
   *
   * @param session 当前会话。
   * @param input 新显示名（1–40 字符）。
   * @param meta 请求元信息（审计）。
   * @returns 用户 id/显示名/更新时间。
   * @throws {AuthFamilyError} `NOT_FOUND`：账号已不存在。
   */
  async updateProfile(
    session: AuthenticatedSession,
    input: ProfilePatchRequest,
    meta: RequestMeta,
  ): Promise<ProfilePatchResponse> {
    const now = this.clock();
    return this.uow.runSystem({ requestId: meta.requestId ?? 'auth:profile:update' }, async (tx) => {
      const updated = await updateUserDisplayName(tx, session.userId, input.displayName, now);
      if (!updated) {
        throw resourceNotFound('账号不存在');
      }
      await insertAuditLog(
        tx,
        {
          familyId: session.familyId,
          actorUserId: session.userId,
          sessionId: session.sessionId,
          action: EVENTS.ACCOUNT_PROFILE_UPDATED,
          entityType: 'user',
          entityId: session.userId,
          summary: { fields: ['displayName'] },
          requestId: meta.requestId,
          ip: meta.ip,
          userAgent: meta.userAgent,
        },
        now,
      );
      return {
        userId: session.userId,
        displayName: input.displayName,
        updatedAt: now.toISOString(),
      };
    });
  }
}
