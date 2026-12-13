/**
 * 账号安全：修改密码、Passkey 管理、登出全部设备、恢复码轮换。
 *
 * 职责：实现 P0 账号安全 5 个端点（`data-and-api.md` §7.1）：
 * - 修改密码：当前密码或一次性恢复码二选一验证 → 更新哈希、吊销除当前会话外全部会话并轮换当前会话 token；
 * - Passkey 列表（不含公钥）/撤销（无其它认证因子时需恢复码二次验证）；
 * - 登出全部设备（默认保留当前会话，返回实际吊销数）；
 * - 恢复码轮换（密码或当前恢复码验证；旧码全部失效，新 10 组明文仅本次返回）。
 *
 * 边界：只经认证域仓储访问 `users`/`password_credentials`/`passkeys`/`recovery_codes`/`sessions` 与
 * `audit_logs`；不生成 HTTP 响应/Cookie（由路由组装）。所有多步写操作在单一系统事务内完成。
 * 改密/恢复码轮换的二次验证失败计入账号限流；撤销 Passkey 与改密在事务内吊销相关会话。
 */

import { hash as argon2Hash, verify as argon2Verify } from '@node-rs/argon2';

import type {
  ChangePasswordRequest,
  DeletePasskeyQuery,
  PasskeySummary,
  RevokeAllSessionsRequest,
  RotateRecoveryCodesRequest,
} from '@guiwei/shared';

import {
  AuthFamilyError,
  invalidCredentials,
  resourceNotFound,
  sessionRevoked,
} from './errors.js';
import { EVENTS } from './events.js';
import {
  consumeRecoveryCode,
  deletePasskey,
  deleteUnusedRecoveryCodes,
  countActivePasskeys,
  findPasswordHash,
  findPasskeyForUser,
  insertAuditLog,
  insertRecoveryCode,
  listPasskeySummaries,
  revokeUserSessions,
  rotateSessionToken,
  upsertPassword,
} from './repository.js';
import { toPasskeySummary } from './passkey-summary.js'
import { PASSWORD_HASH_OPTIONS } from './support.js';
import { assertPasswordPolicy } from './auth-password-policy.js';
import { accountKeyForUser, isCountableAuthFailure } from './auth-throttle.js';
import {
  generateRecoveryCode,
  generateToken,
  hashSecret,
  newId,
  RECOVERY_CODE_COUNT,
  type AuthenticatedSession,
  type RequestMeta,
} from './types.js';
import { hashRecoveryCodes, lockMatchingRecoveryCode } from './recovery-codes.js';
import { AuthServiceCore, type CreatedSession } from './auth-core.js';
import type { SystemTx } from '../../db/uow.js';

/** UUID 形状校验：非 UUID 路径参数按资源不存在处理，避免数据库类型转换变成 500。 */
function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu.test(value);
}

/** 需要二次验证的请求（修改密码/恢复码轮换，二选一验证）。 */
type IdentityVerification = ChangePasswordRequest | RotateRecoveryCodesRequest;

/**
 * 账号安全职责（mixin 组合进 `AuthService`）。
 */
export class SecurityAuthMethods extends AuthServiceCore {
  /**
   * 修改密码（当前密码或一次性恢复码验证）。
   *
   * @param input 变更请求（二选一验证 + 新密码）。
   * @param session 当前会话（成功后保留并轮换 token，其它会话吊销）。
   * @param meta 请求元信息（审计）。
   * @returns 轮换后的当前会话签发信息（token 只用于 Set-Cookie）。
   */
  async changePassword(
    input: ChangePasswordRequest,
    session: AuthenticatedSession,
    meta: RequestMeta,
  ): Promise<CreatedSession> {
    const now = this.clock();
    assertPasswordPolicy(input.newPassword);
    const accountKey = accountKeyForUser(session.userId);
    await this.throttle.assertAllowed({ accountKey, ip: meta.ip });
    try {
      return await this.uow.runSystem(
        { requestId: meta.requestId ?? 'auth:password:change' },
        async (tx) => {
          const verified = await this.verifyIdentity(tx, session.userId, input, session, now);
          await upsertPassword(
            tx,
            session.userId,
            await argon2Hash(input.newPassword, PASSWORD_HASH_OPTIONS),
            now,
          );
          if (verified.recoveryCodeId !== null) {
            await consumeRecoveryCode(tx, verified.recoveryCodeId, now);
          }
          await revokeUserSessions(tx, session.userId, session.sessionId, now);
          const token = generateToken();
          const rotated = await rotateSessionToken(
            tx,
            session.sessionId,
            session.userId,
            hashSecret(token),
            now,
          );
          if (rotated === null) {
            throw sessionRevoked();
          }
          await insertAuditLog(
            tx,
            {
              familyId: session.familyId,
              actorUserId: session.userId,
              sessionId: session.sessionId,
              action: EVENTS.PASSWORD_SET,
              entityType: 'user',
              entityId: session.userId,
              summary: { method: verified.method },
              requestId: meta.requestId,
              ip: meta.ip,
              userAgent: meta.userAgent,
            },
            now,
          );
          await this.throttle.clearInTx(tx, { accountKey, ip: meta.ip });
          return {
            sessionId: rotated.id,
            userId: session.userId,
            token,
            createdAt: rotated.created_at,
            expiresAt: rotated.expires_at,
          };
        },
      );
    } catch (error) {
      const code =
        typeof error === 'object' && error !== null && typeof (error as { code?: unknown }).code === 'string'
          ? (error as { code: string }).code
          : null;
      if (code !== null && isCountableAuthFailure(code)) {
        await this.throttle.recordFailure({
          accountKey,
          ip: meta.ip,
          surface: 'password_change',
          failureCode: code,
          meta,
          userId: session.userId,
        });
      }
      throw error;
    }
  }

  /**
   * 列出自己的 Passkey 凭证摘要（绝不返回公钥）。
   *
   * @param session 当前会话。
   * @returns `PasskeyListResponse.passkeys` 契约项。
   */
  async listPasskeys(session: AuthenticatedSession): Promise<{ passkeys: PasskeySummary[] }> {
    const rows = await listPasskeySummaries(this.executor(), session.userId);
    return { passkeys: rows.map((row) => toPasskeySummary(row)) };
  }

  /**
   * 撤销自己的 Passkey 凭证；删除后若将无任何可用认证因子，必须携带有效恢复码。
   *
   * @param passkeyId 凭证 id（归属校验，跨用户按不存在处理）。
   * @param query 可选恢复码（缺少且需要二次验证时 422）。
   * @param session 当前会话。
   * @param meta 请求元信息（审计）。
   */
  async revokePasskey(
    passkeyId: string,
    query: DeletePasskeyQuery,
    session: AuthenticatedSession,
    meta: RequestMeta,
  ): Promise<void> {
    const now = this.clock();
    if (!isUuid(passkeyId)) {
      throw resourceNotFound('Passkey 不存在');
    }
    await this.uow.runSystem({ requestId: meta.requestId ?? 'auth:passkey:revoke' }, async (tx) => {
      const passkey = await findPasskeyForUser(tx, session.userId, passkeyId);
      if (passkey === null) {
        throw resourceNotFound('Passkey 不存在');
      }
      const remaining = (await countActivePasskeys(tx, session.userId)) - 1;
      const hasPassword = (await findPasswordHash(tx, session.userId)) !== null;
      const recoveryCodeId = await this.verifyLastFactorRecovery(tx, session.userId, remaining <= 0 && !hasPassword, query.recoveryCode, now);
      await deletePasskey(tx, session.userId, passkeyId, now);
      if (recoveryCodeId !== null) {
        await consumeRecoveryCode(tx, recoveryCodeId, now);
      }
      // 撤销凭证视为认证因子变更：吊销该用户其它设备会话，当前会话保留以便继续操作。
      const revokedSessions = await revokeUserSessions(tx, session.userId, session.sessionId, now);
      await insertAuditLog(
        tx,
        {
          familyId: session.familyId,
          actorUserId: session.userId,
          sessionId: session.sessionId,
          action: EVENTS.PASSKEY_REVOKED,
          entityType: 'passkey',
          entityId: passkeyId,
          summary: { deviceName: passkey.device_name, sessionsRevoked: revokedSessions },
          requestId: meta.requestId,
          ip: meta.ip,
          userAgent: meta.userAgent,
        },
        now,
      );
    });
  }

  /**
   * 登出全部设备（默认保留当前会话）。
   *
   * @param input `keepCurrent`（默认 true）。
   * @param session 当前会话。
   * @param meta 请求元信息（审计）。
   * @returns 实际吊销的会话数（含当前会话当 `keepCurrent=false`）。
   */
  async revokeAllSessions(
    input: RevokeAllSessionsRequest,
    session: AuthenticatedSession,
    meta: RequestMeta,
  ): Promise<{ revoked: number }> {
    const keepCurrent = input.keepCurrent ?? true;
    const now = this.clock();
    return this.uow.runSystem({ requestId: meta.requestId ?? 'auth:sessions:revoke-all' }, async (tx) => {
      const revoked = await revokeUserSessions(
        tx,
        session.userId,
        keepCurrent ? session.sessionId : null,
        now,
      );
      await insertAuditLog(
        tx,
        {
          familyId: session.familyId,
          actorUserId: session.userId,
          sessionId: session.sessionId,
          action: EVENTS.SESSIONS_REVOKED_ALL,
          entityType: 'user',
          entityId: session.userId,
          summary: { revoked, keepCurrent },
          requestId: meta.requestId,
          ip: meta.ip,
          userAgent: meta.userAgent,
        },
        now,
      );
      return { revoked };
    });
  }

  /**
   * 轮换恢复码：验证当前密码或当前恢复码，删除全部旧码并生成新 10 组明文。
   *
   * @param input 二选一验证请求。
   * @param session 当前会话。
   * @param meta 请求元信息（审计）。
   * @returns 新 10 组恢复码明文（仅本次返回）。
   */
  async rotateRecoveryCodesVerified(
    input: RotateRecoveryCodesRequest,
    session: AuthenticatedSession,
    meta: RequestMeta,
  ): Promise<{ codes: string[] }> {
    const now = this.clock();
    const accountKey = accountKeyForUser(session.userId);
    await this.throttle.assertAllowed({ accountKey, ip: meta.ip });
    const codes = Array.from({ length: RECOVERY_CODE_COUNT }, () => generateRecoveryCode());
    // Argon2id 是慢哈希：在进入数据库事务前算完 10 组，避免占用事务预算。
    const hashedCodes = await hashRecoveryCodes(codes);
    try {
      return await this.uow.runSystem(
        { requestId: meta.requestId ?? 'auth:recovery-codes:rotate' },
        async (tx) => {
          const verified = await this.verifyIdentity(tx, session.userId, input, session, now);
          await deleteUnusedRecoveryCodes(tx, session.userId);
          for (const code of hashedCodes) {
            await insertRecoveryCode(tx, {
              id: newId(),
              userId: session.userId,
              hashKind: 'argon2id',
              codeHashText: code.hashText,
              now,
            });
          }
          if (verified.recoveryCodeId !== null) {
            await consumeRecoveryCode(tx, verified.recoveryCodeId, now);
          }
          await insertAuditLog(
            tx,
            {
              familyId: session.familyId,
              actorUserId: session.userId,
              sessionId: session.sessionId,
              action: EVENTS.RECOVERY_CODES_ROTATED,
              entityType: 'user',
              entityId: session.userId,
              summary: { count: codes.length, method: verified.method },
              requestId: meta.requestId,
              ip: meta.ip,
              userAgent: meta.userAgent,
            },
            now,
          );
          await this.throttle.clearInTx(tx, { accountKey, ip: meta.ip });
          return { codes };
        },
      );
    } catch (error) {
      const code =
        typeof error === 'object' && error !== null && typeof (error as { code?: unknown }).code === 'string'
          ? (error as { code: string }).code
          : null;
      if (code !== null && isCountableAuthFailure(code)) {
        await this.throttle.recordFailure({
          accountKey,
          ip: meta.ip,
          surface: 'recovery_codes',
          failureCode: code,
          meta,
          userId: session.userId,
        });
      }
      throw error;
    }
  }

  /**
   * 验证当前身份（密码或一次性恢复码互斥）；恢复码验证返回待消费的码 id。
   *
   * @param tx 系统事务。
   * @param userId 用户 id。
   * @param input 验证请求。
   * @param session 当前会话（无密码账号首次设密码时要求新鲜 step-up）。
   * @returns 验证方式与恢复码 id。
   */
  protected async verifyIdentity(
    tx: SystemTx,
    userId: string,
    input: IdentityVerification,
    session: AuthenticatedSession,
    now: Date,
  ): Promise<{ method: 'password' | 'recovery_code' | 'step_up'; recoveryCodeId: string | null }> {
    // 无密码账号首次设置密码：只提交 newPassword，要求 5 分钟内 Passkey step-up，不消耗恢复码。
    if (!('currentPassword' in input) && !('password' in input) && !('recoveryCode' in input)) {
      if (!this.isStepUpFresh(session, now)) {
        throw new AuthFamilyError(
          'FORBIDDEN',
          '需要先重新验证身份（Passkey）再设置密码',
          undefined,
          { stepUpRequired: true },
        );
      }
      return { method: 'step_up', recoveryCodeId: null };
    }
    const password = 'currentPassword' in input ? input.currentPassword : 'password' in input ? input.password : null;
    if (password !== null) {
      const stored = await findPasswordHash(tx, userId);
      const ok = stored === null ? false : await argon2Verify(stored, password).catch(() => false);
      if (!ok) {
        throw invalidCredentials();
      }
      return { method: 'password', recoveryCodeId: null };
    }
    const recoveryCode = 'recoveryCode' in input ? input.recoveryCode : '';
    const code = await lockMatchingRecoveryCode(tx, userId, recoveryCode, now);
    if (code === null) {
      throw invalidCredentials();
    }
    return { method: 'recovery_code', recoveryCodeId: code.id };
  }

  /**
   * 最后一个认证因子保护：需要时校验恢复码（缺失 422、错误 401）。
   *
   * @param tx 系统事务。
   * @param userId 用户 id。
   * @param required 是否删除后将无可用认证因子。
   * @param recoveryCode 请求携带的恢复码。
   * @returns 待消费的恢复码 id（不需要时为 null）。
   */
  protected async verifyLastFactorRecovery(
    tx: SystemTx,
    userId: string,
    required: boolean,
    recoveryCode: string | undefined,
    now: Date,
  ): Promise<string | null> {
    if (!required) {
      return null;
    }
    if (recoveryCode === undefined) {
      throw new AuthFamilyError('VALIDATION_FAILED', '撤销后将无可用认证因子，请携带恢复码二次验证');
    }
    const code = await lockMatchingRecoveryCode(tx, userId, recoveryCode, now);
    if (code === null) {
      throw invalidCredentials();
    }
    return code.id;
  }
}
