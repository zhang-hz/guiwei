import { verify as argon2Verify } from '@node-rs/argon2';
import type { PasswordLoginRequest } from '@guiwei/shared';

import { invalidCredentials, roleForbidden } from './errors.js';
import {
  findFirstMembership,
  findPasswordHash,
  findUserByLoginId,
  insertAuditLog,
  touchLastLogin,
} from './repository.js';
import { EVENTS } from './events.js';
import { accountKeyForLoginId, accountKeyForUser } from './auth-throttle.js';
import { DUMMY_PASSWORD_HASH } from './support.js';
import { AuthServiceCore, type CreatedSession } from './auth-core.js';
import type { RequestMeta } from './types.js';

/**
 * 密码兜底登录。
 *
 * 职责：校验 Argon2id 密码（账号不存在时执行假校验降低枚举时序）并签发会话；
 * 失败统一 `INVALID_CREDENTIALS`。
 *
 * 边界：不做注册/改密（由恢复码与邀请接受流程负责）；不生成 HTTP 响应。
 * 入口先经账号/账号+IP/来源 IP 数据库限流；失败写计数与审计，成功清零。
 */
export class PasswordAuthMethods extends AuthServiceCore {
  /** 密码登录（兜底路径；失败统一 INVALID_CREDENTIALS；账号/IP/账号+IP 限流）。 */
  async passwordLogin(
    input: PasswordLoginRequest,
    meta: RequestMeta,
  ): Promise<{ session: CreatedSession }> {
    const user = await findUserByLoginId(this.executor(), input.loginId);
    const accountKey = user === null ? accountKeyForLoginId(input.loginId) : accountKeyForUser(user.id);
    await this.throttle.assertAllowed({ accountKey, ip: meta.ip });
    const stored = user === null ? null : await findPasswordHash(this.executor(), user.id);
    const ok =
      stored === null
        ? await argon2Verify(DUMMY_PASSWORD_HASH, input.password).catch(() => false)
        : await argon2Verify(stored, input.password).catch(() => false);
    if (!ok || user === null || stored === null) {
      await this.throttle.recordFailure({
        accountKey,
        ip: meta.ip,
        surface: 'password',
        failureCode: 'INVALID_CREDENTIALS',
        meta,
        userId: user?.id ?? null,
      });
      throw invalidCredentials();
    }
    // 停用账号：密码正确也不能签发会话。放在密码校验之后，避免用错误码差异枚举账号状态；
    // 失败计数照旧记录（与错误凭据同口径），审计记录停用登录尝试。
    if (user.status !== 'active') {
      await this.throttle.recordFailure({
        accountKey,
        ip: meta.ip,
        surface: 'password',
        failureCode: 'ACCOUNT_SUSPENDED',
        meta,
        userId: user.id,
      });
      throw roleForbidden('账号已停用，请联系家庭管理员恢复');
    }
    const now = this.clock();
    return this.uow.runSystem({ requestId: meta.requestId ?? 'auth:login:password' }, async (tx) => {
      const membership = await findFirstMembership(tx, user.id);
      const session = await this.createSession(
        tx,
        user.id,
        membership?.family_id ?? null,
        meta,
        now,
        { authMethod: 'password' },
      );
      await this.throttle.clearInTx(tx, { accountKey, ip: meta.ip });
      await touchLastLogin(tx, user.id, now);
      await insertAuditLog(
        tx,
        {
          familyId: membership?.family_id ?? null,
          actorUserId: user.id,
          sessionId: session.sessionId,
          action: EVENTS.LOGIN_PASSWORD,
          entityType: 'user',
          entityId: user.id,
          requestId: meta.requestId,
          ip: meta.ip,
          userAgent: meta.userAgent,
        },
        now,
      );
      return { session };
    });
  }
}
