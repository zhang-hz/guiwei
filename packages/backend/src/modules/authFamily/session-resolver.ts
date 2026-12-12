import type { Config } from '../../config.js';
import type { Pool } from '../../db/pool.js';
import type { UnitOfWork } from '../../db/uow.js';
import { sessionRevoked } from './errors.js';
import {
  findFirstMembership,
  findSessionAnyStateByTokenHash,
  findUserById,
  touchSession,
} from './repository.js';
import {
  hashSecret,
  readSessionCookie,
  sessionExpiresAt,
  type AuthenticatedSession,
  type RequestMeta,
} from './types.js';

/**
 * 数据库会话解析器：把请求 Cookie 解析为已认证会话。
 *
 * 职责：读取当前安全模式的会话 Cookie（HTTPS 为 `__Host-guiwei_sid`，本机 HTTP 开发为
 * `guiwei_sid`）→ sha256 → 查会话（**包含已吊销/过期行**，用于返回 401 `SESSION_REVOKED`
 * 而非笼统的 `AUTH_REQUIRED`）→ 校验绝对上限、闲置窗口、用户状态与家庭成员关系 →
 * 滑动续期 `last_seen_at`/`expires_at`（绝对上限封顶），实现会话生命周期与吊销即时生效。
 *
 * 边界：不签发 Cookie、不修改认证状态；家庭缺失（bootstrap 未创建家庭）时 familyId/memberId 为 null，
 * 由 API 层按端点权限标签决定是否允许。已吊销/过期会话与「成员关系已不存在」均视为会话失效。
 */
export interface SessionAuthResolver {
  /**
   * 解析会话。
   *
   * @param input Cookie 头（缺失为 undefined）。
   * @returns 已认证会话；无 Cookie/会话不存在时 null。
   * @throws {@link import('./errors.js').AuthFamilyError} 会话已吊销/过期/成员关系失效 → 401 SESSION_REVOKED。
   */
  resolve(input: { readonly cookieHeader: string | undefined }): Promise<AuthenticatedSession | null>;
}

/** 会话解析器选项。 */
export interface SessionAuthResolverOptions {
  readonly pool: Pool;
  readonly uow: UnitOfWork;
  readonly config: Config;
  readonly clock?: () => Date;
}

/**
 * 创建数据库会话解析器。
 *
 * @param options 连接池、UoW、配置与可注入时钟。
 * @returns 会话解析器（API 组合根注入）。
 */
export function createSessionAuthResolver(options: SessionAuthResolverOptions): SessionAuthResolver {
  const clock = options.clock ?? (() => new Date());
  const ttlDays = options.config.session.ttlDays;
  const absoluteDays = options.config.session.absoluteDays;
  const cookieSecure = options.config.session.cookieSecure;

  return {
    async resolve(input) {
      const token = readSessionCookie(input.cookieHeader, { secure: cookieSecure });
      if (token === undefined) {
        return null;
      }
      const now = clock();
      const row = await findSessionAnyStateByTokenHash(options.pool, hashSecret(token));
      if (row === null) {
        return null;
      }
      if (row.revoked_at !== null) {
        throw sessionRevoked('会话已吊销，请重新登录');
      }
      const absoluteDeadline = row.created_at.getTime() + absoluteDays * 24 * 60 * 60 * 1000;
      if (now.getTime() >= absoluteDeadline) {
        throw sessionRevoked('会话已达到绝对有效期，请重新登录');
      }
      // 闲置超时同时校验 last_seen_at 与滑动过期时间：即使 expires_at 被错误放宽，闲置也会失效。
      const idleDeadline = row.last_seen_at.getTime() + ttlDays * 24 * 60 * 60 * 1000;
      if (row.expires_at.getTime() <= now.getTime() || idleDeadline <= now.getTime()) {
        throw sessionRevoked('会话长时间未使用，请重新登录');
      }
      const user = await findUserById(options.pool, row.user_id);
      if (user === null || user.status !== 'active') {
        return null;
      }
      const membership = await findFirstMembership(options.pool, row.user_id);
      const familyId = row.active_family_id ?? membership?.family_id ?? null;
      if (familyId !== null && (membership === null || membership.family_id !== familyId)) {
        // 成员已被移除/家庭已切换：旧会话立即失效，避免继续访问家庭数据。
        throw sessionRevoked('家庭成员关系已失效，请重新登录');
      }

      // 滑动续期：expires_at = min(now + 闲置窗口, created_at + 绝对上限)，不会突破绝对过期。
      const expiresAt = sessionExpiresAt(now, ttlDays, absoluteDays, row.created_at);
      await touchSession(options.pool, row.id, now, expiresAt);

      if (familyId !== null) {
        return {
          sessionId: row.id,
          userId: row.user_id,
          familyId,
          memberId: membership?.id ?? null,
          role: (membership?.role as AuthenticatedSession['role']) ?? null,
          authMethod: row.auth_method,
          stepUpAt: row.step_up_at,
          stepUpMethod: row.step_up_method,
        };
      }
      return {
        sessionId: row.id,
        userId: row.user_id,
        familyId: null,
        memberId: null,
        role: null,
        authMethod: row.auth_method,
        stepUpAt: row.step_up_at,
        stepUpMethod: row.step_up_method,
      };
    },
  };
}

/** 请求元信息到仓储参数的收敛（IP/UA/requestId）。 */
export function toRequestMeta(input: {
  ip: string | undefined;
  userAgent: string | undefined;
  requestId: string;
}): RequestMeta {
  return { ip: input.ip, userAgent: input.userAgent, requestId: input.requestId };
}
