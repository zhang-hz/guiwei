/**
 * 运维 break-glass 一次性恢复（仅 CLI 签发、公开端点凭 token 兑换）。
 *
 * 职责：
 * - `issueOpsRecoveryGrant`：校验用户名存在，作废旧未用 grant，生成 32 字节一次性 token，
 *   只保存 SHA-256 摘要，15 分钟 TTL，写审计；token 明文只在 CLI 终端输出一次；
 * - `consumeOpsRecovery`：凭 token 兑换新密码（+可选新 Passkey），吊销全部旧会话、签发新会话、写审计。
 *
 * 边界：不提供 Web 管理台/管理员重置；不返回任何其他账号信息；token 错误/过期/已用统一
 * `RECOVERY_CODE_INVALID`，不泄露账号存在性。签发方法只应由离线 CLI 调用。
 *
 * 依赖方向：认证域仓储 + `AuthServiceCore`；不依赖 HTTP/Fastify。
 */

import { hash as argon2Hash } from '@node-rs/argon2';
import type { OpsRecoveryConsumeRequest } from '@guiwei/shared';

import {
  AuthFamilyError,
  domainConflict,
  recoveryCodeInvalid,
  resourceNotFound,
} from './errors.js';
import { EVENTS } from './events.js';
import {
  consumeAccountRecoveryGrant,
  consumeChallenge,
  findFirstMembership,
  findUserById,
  findUserByLoginId,
  insertAccountRecoveryGrant,
  insertAuditLog,
  insertPasskey,
  lockAccountRecoveryGrant,
  revokeOpenAccountRecoveryGrants,
  revokeUserSessions,
  touchLastLogin,
  updateUserLoginId,
  upsertPassword,
} from './repository.js';
import { assertPasswordPolicy } from './auth-password-policy.js';
import { PASSWORD_HASH_OPTIONS } from './support.js';
import {
  generateToken,
  hashSecret,
  newId,
  type RequestMeta,
} from './types.js';
import { AuthServiceCore, type CreatedSession } from './auth-core.js';

/** 运维恢复 grant 默认有效期（分钟）。 */
export const OPS_RECOVERY_TTL_MINUTES = 15;

/** CLI 签发 grant 的输入。 */
export interface IssueOpsRecoveryGrantInput {
  /** 用户名；不存在时 CLI 失败。 */
  readonly loginId: string;
  /** 离线操作者身份（写入审计）。 */
  readonly issuedBy: string;
  /** 恢复原因（写入审计，不得包含秘密）。 */
  readonly reason: string;
  /** 有效期覆盖（分钟，1–60；默认 15）。 */
  readonly ttlMinutes?: number;
}

/**
 * 运维恢复授权职责（mixin 组合进 `AuthService`）。
 */
export class OpsRecoveryAuthMethods extends AuthServiceCore {
  /**
   * 签发一次性恢复授权（仅离线 CLI 使用）。
   *
   * @param input 用户名、签发者、原因与可选 TTL。
   * @param meta 请求元信息（CLI 无 HTTP 时可为空对象）。
   * @returns 一次性 token 明文、过期时间与账号标识。
   * @throws {@link import('./errors.js').AuthFamilyError} `NOT_FOUND`：用户名不存在。
   */
  async issueOpsRecoveryGrant(
    input: IssueOpsRecoveryGrantInput,
    meta: RequestMeta = {},
  ): Promise<{ token: string; expiresAt: string; userId: string; loginId: string }> {
    const user = await findUserByLoginId(this.executor(), input.loginId);
    if (user === null) {
      throw resourceNotFound('用户名不存在');
    }
    const now = this.clock();
    const ttlMinutes = Math.min(60, Math.max(1, input.ttlMinutes ?? OPS_RECOVERY_TTL_MINUTES));
    const token = generateToken(32);
    const expiresAt = new Date(now.getTime() + ttlMinutes * 60 * 1000);
    await this.uow.runSystem({ requestId: meta.requestId ?? 'auth:ops-recovery:issue' }, async (tx) => {
      await revokeOpenAccountRecoveryGrants(tx, user.id, now);
      await insertAccountRecoveryGrant(tx, {
        id: newId(),
        userId: user.id,
        tokenHash: hashSecret(token),
        issuedBy: input.issuedBy,
        reason: input.reason,
        expiresAt,
        now,
      });
      await insertAuditLog(
        tx,
        {
          familyId: null,
          actorUserId: null,
          sessionId: null,
          action: EVENTS.OPS_RECOVERY_ISSUED,
          entityType: 'user',
          entityId: user.id,
          summary: { issuedBy: input.issuedBy, reason: input.reason, ttlMinutes },
          requestId: meta.requestId,
          ip: meta.ip,
          userAgent: meta.userAgent,
        },
        now,
      );
    });
    return {
      token,
      expiresAt: expiresAt.toISOString(),
      userId: user.id,
      loginId: user.login_id,
    };
  }

  /**
   * 兑换一次性恢复授权：设置新密码（+可选新 Passkey），吊销全部旧会话并签发新会话。
   *
   * @param input token、新密码与可选新 Passkey。
   * @param meta 请求元信息（限流/审计）。
   * @returns 新会话。
   * @throws {@link import('./errors.js').AuthFamilyError} `RECOVERY_CODE_INVALID`：token 无效/过期/已用。
   */
  /**
   * 运维修正用户名（拼写错误/迁移遗留；仅 CLI，写审计；不吊销会话）。
   *
   * @param input 旧用户名、新用户名、操作者与原因。
   * @param meta 请求元信息（审计）。
   * @returns 修改结果。
   * @throws {@link import('./errors.js').AuthFamilyError} `NOT_FOUND`/`CONFLICT`/`VALIDATION_FAILED`。
   */
  async opsRenameLoginId(
    input: {
      readonly loginId: string;
      readonly newLoginId: string;
      readonly operator: string;
      readonly reason: string;
    },
    meta: RequestMeta = {},
  ): Promise<{ userId: string; previousLoginId: string; loginId: string }> {
    const newLoginId = input.newLoginId.trim();
    if (newLoginId.length < 3 || newLoginId.length > 40 || /\s/u.test(newLoginId)) {
      throw new AuthFamilyError('VALIDATION_FAILED', '新用户名需 3–40 个字符且不能包含空格');
    }
    const user = await findUserByLoginId(this.executor(), input.loginId);
    if (user === null) {
      throw resourceNotFound('用户名不存在');
    }
    if (user.login_id.toLowerCase() === newLoginId.toLowerCase()) {
      return { userId: user.id, previousLoginId: user.login_id, loginId: user.login_id };
    }
    const existing = await findUserByLoginId(this.executor(), newLoginId);
    if (existing !== null) {
      throw domainConflict('新用户名已被占用');
    }
    const now = this.clock();
    try {
      await this.uow.runSystem(
        { requestId: meta.requestId ?? 'auth:account:rename' },
        async (tx) => {
          const updated = await updateUserLoginId(tx, user.id, newLoginId, now);
          if (!updated) {
            throw resourceNotFound('用户名不存在');
          }
          await insertAuditLog(
            tx,
            {
              familyId: null,
              actorUserId: null,
              sessionId: null,
              action: EVENTS.ACCOUNT_USERNAME_CHANGED,
              entityType: 'user',
              entityId: user.id,
              summary: {
                previousLoginId: user.login_id,
                loginId: newLoginId,
                operator: input.operator,
                reason: input.reason,
              },
              requestId: meta.requestId,
              ip: meta.ip,
              userAgent: meta.userAgent,
            },
            now,
          );
        },
      );
    } catch (error) {
      // 并发下唯一索引冲突：统一按“被占用”返回，不泄露其他账号信息。
      if (typeof error === 'object' && error !== null && (error as { code?: unknown }).code === '23505') {
        throw domainConflict('新用户名已被占用');
      }
      throw error;
    }
    return { userId: user.id, previousLoginId: user.login_id, loginId: newLoginId };
  }

  async consumeOpsRecovery(
    input: OpsRecoveryConsumeRequest,
    meta: RequestMeta,
  ): Promise<{ session: CreatedSession }> {
    assertPasswordPolicy(input.newPassword);
    const now = this.clock();
    await this.throttle.assertAllowed({ ip: meta.ip, includeAccount: false });
    try {
      return await this.uow.runSystem(
        { requestId: meta.requestId ?? 'auth:ops-recovery:consume' },
        async (tx) => {
          const grant = await lockAccountRecoveryGrant(tx, hashSecret(input.token));
          if (grant === null || grant.used_at !== null || grant.expires_at.getTime() <= now.getTime()) {
            throw recoveryCodeInvalid();
          }
          const user = await findUserById(tx, grant.user_id);
          if (user === null || user.status !== 'active') {
            throw recoveryCodeInvalid();
          }
          if (input.newPasskey !== undefined) {
            const challenge = await this.lockUsableChallenge(
              tx,
              input.newPasskey.challengeId,
              'recovery',
              now,
            );
            if (challenge.user_id !== user.id) {
              throw recoveryCodeInvalid();
            }
            const registration = await this.verifyRegistration(
              input.newPasskey.credential,
              challenge.id,
            );
            await insertPasskey(tx, {
              id: newId(),
              userId: user.id,
              credentialId: registration.credentialId,
              publicKey: registration.publicKey,
              counter: registration.counter,
              transports: registration.transports,
              deviceName: registration.deviceName,
              backupEligible: registration.backupEligible,
              backupState: registration.backupState,
              createdVia: 'recovery',
            });
            await consumeChallenge(tx, challenge.id, now);
          }
          await consumeAccountRecoveryGrant(tx, grant.id, now);
          await upsertPassword(
            tx,
            user.id,
            await argon2Hash(input.newPassword, PASSWORD_HASH_OPTIONS),
            now,
          );
          // 运维恢复即接管：吊销全部旧会话后再签发新会话。
          await revokeUserSessions(tx, user.id, null, now);
          const membership = await findFirstMembership(tx, user.id);
          const session = await this.createSession(
            tx,
            user.id,
            membership?.family_id ?? null,
            meta,
            now,
            { authMethod: 'ops_recovery' },
          );
          await touchLastLogin(tx, user.id, now);
          await insertAuditLog(
            tx,
            {
              familyId: membership?.family_id ?? null,
              actorUserId: user.id,
              sessionId: session.sessionId,
              action: EVENTS.OPS_RECOVERY_CONSUMED,
              entityType: 'user',
              entityId: user.id,
              summary: { grantId: grant.id, issuedBy: grant.issued_by },
              requestId: meta.requestId,
              ip: meta.ip,
              userAgent: meta.userAgent,
            },
            now,
          );
          await this.throttle.clearInTx(tx, { ip: meta.ip });
          return { session };
        },
      );
    } catch (error) {
      const code =
        typeof error === 'object' && error !== null && typeof (error as { code?: unknown }).code === 'string'
          ? (error as { code: string }).code
          : null;
      if (code === 'RECOVERY_CODE_INVALID' || code === 'INVALID_CREDENTIALS') {
        await this.throttle.recordFailure({
          ip: meta.ip,
          surface: 'recovery',
          failureCode: code,
          meta,
          userId: null,
        });
      }
      throw error;
    }
  }
}
