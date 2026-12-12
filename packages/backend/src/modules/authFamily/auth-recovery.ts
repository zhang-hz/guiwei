import { hash as argon2Hash } from '@node-rs/argon2';
import type { RecoveryChangeRequest } from '@guiwei/shared';

import {
  invalidCredentials,
  recoveryCodeInvalid,
} from './errors.js';
import {
  consumeChallenge,
  consumeRecoveryCode,
  ensureUserWebAuthnHandle,
  findFirstMembership,
  findUserByLoginId,
  insertAuditLog,
  insertChallenge,
  insertPasskey,
  listPasskeysByUser,
  revokeUserSessions,
  upsertPassword,
} from './repository.js';
import { EVENTS } from './events.js';
import {
  CHALLENGE_TTL_MS,
  challengeFromId,
  hashSecret,
  newId,
  type RequestMeta,
} from './types.js';
import { findMatchingRecoveryCode, lockMatchingRecoveryCode } from './recovery-codes.js';
import { bufferToBase64Url } from './web-authn.js';
import { PASSWORD_HASH_OPTIONS } from './support.js';
import { assertPasswordPolicy } from './auth-password-policy.js';
import { accountKeyForLoginId, accountKeyForUser, isCountableAuthFailure } from './auth-throttle.js';
import { AuthServiceCore, type CreatedSession } from './auth-core.js';

/**
 * 恢复码流程：开始换新 Passkey、换新密码/Passkey、轮换恢复码。
 *
 * 职责：begin 只校验恢复码（不消费）；change 在事务内原子消费恢复码并更新密码/注册 Passkey。
 *
 * 边界：恢复码明文永不落库（只存摘要）；不生成 HTTP 响应。
 * begin/change 受账号+IP/IP 限流与失败计数；恢复码入口不受密码账号锁定阻断。
 */
export class RecoveryAuthMethods extends AuthServiceCore {
  /**
   * 恢复码换新 Passkey 的注册 begin：校验恢复码（不消费）并签发 `purpose='recovery'` 挑战。
   *
   * @param input 登录标识与恢复码。
   * @param meta 请求元信息（限流/审计）。
   * @returns 挑战 id、WebAuthn 创建选项与过期时间。
   * @throws {@link import('./errors.js').AuthFamilyError} 恢复码无效或入口限流。
   */
  async beginRecoveryPasskey(
    input: { loginId: string; recoveryCode: string },
    meta: RequestMeta,
  ): Promise<{
    challengeId: string;
    options: Record<string, unknown>;
    expiresAt: string;
  }> {
    const now = this.clock();
    const user = await findUserByLoginId(this.executor(), input.loginId);
    const accountKey =
      user === null ? accountKeyForLoginId(input.loginId) : accountKeyForUser(user.id);
    // 恢复码入口不受密码锁定阻断：合法用户可用一次性恢复码恢复；仍受 IP/账号+IP 限流。
    await this.throttle.assertAllowed({ accountKey, ip: meta.ip, includeAccount: false });
    if (user === null) {
      await this.throttle.recordFailure({
        accountKey,
        ip: meta.ip,
        surface: 'recovery',
        failureCode: 'RECOVERY_CODE_INVALID',
        meta,
        userId: null,
      });
      throw recoveryCodeInvalid();
    }
    const code = await findMatchingRecoveryCode(this.executor(), user.id, input.recoveryCode, now);
    if (code === null) {
      await this.throttle.recordFailure({
        accountKey,
        ip: meta.ip,
        surface: 'recovery',
        failureCode: 'RECOVERY_CODE_INVALID',
        meta,
        userId: user.id,
      });
      throw recoveryCodeInvalid();
    }
    const challengeId = newId();
    const expiresAt = new Date(now.getTime() + CHALLENGE_TTL_MS);
    const userHandle = await ensureUserWebAuthnHandle(this.executor(), user.id);
    if (userHandle === null) {
      throw recoveryCodeInvalid();
    }
    const existingPasskeys = await listPasskeysByUser(this.executor(), user.id);
    const options = await this.webAuthn.createRegistrationOptions({
      rpName: this.relyingParty().rpName,
      rpId: this.relyingParty().rpId,
      userName: user.login_id,
      userDisplayName: user.display_name,
      userHandle: new Uint8Array(userHandle),
      challenge: challengeFromId(challengeId),
      excludeCredentialIds: existingPasskeys.map((passkey) =>
        bufferToBase64Url(passkey.credential_id),
      ),
    });
    await this.uow.runSystem({ requestId: 'auth:recovery:passkey:begin' }, async (tx) => {
      await insertChallenge(tx, {
        id: challengeId,
        challengeHash: hashSecret(challengeFromId(challengeId)),
        purpose: 'recovery',
        userId: user.id,
        expiresAt,
      });
    });
    return { challengeId, options, expiresAt: expiresAt.toISOString() };
  }

  /**
   * 恢复码换新密码（可选同时注册 Passkey；消耗一次性恢复码）。
   *
   * @param input 登录标识、恢复码、新密码与可选新 Passkey。
   * @param meta 请求元信息（限流/会话/审计）。
   * @returns 新会话；成功后吊销该用户全部旧会话并清除账号限流计数。
   * @throws {@link import('./errors.js').AuthFamilyError} 恢复码无效或入口限流。
   */
  async changeByRecovery(
    input: RecoveryChangeRequest,
    meta: RequestMeta,
  ): Promise<{ session: CreatedSession }> {
    const now = this.clock();
    assertPasswordPolicy(input.newPassword);
    const user = await findUserByLoginId(this.executor(), input.loginId);
    const accountKey =
      user === null ? accountKeyForLoginId(input.loginId) : accountKeyForUser(user.id);
    // 恢复码是密码锁定后的自助恢复通道：不检查账号锁定，但仍受 IP/账号+IP 限流。
    await this.throttle.assertAllowed({ accountKey, ip: meta.ip, includeAccount: false });
    if (user === null) {
      await this.throttle.recordFailure({
        accountKey,
        ip: meta.ip,
        surface: 'recovery',
        failureCode: 'INVALID_CREDENTIALS',
        meta,
        userId: null,
      });
      throw invalidCredentials();
    }
    try {
      return await this.uow.runSystem({ requestId: meta.requestId ?? 'auth:recovery:change' }, async (tx) => {
        // 兼容旧 SHA-256 码与新 Argon2id 码；并发消费竞态统一按恢复码失效处理。
        const code = await lockMatchingRecoveryCode(tx, user.id, input.recoveryCode, now);
        if (code === null) {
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
        await consumeRecoveryCode(tx, code.id, now);
        await upsertPassword(tx, user.id, await argon2Hash(input.newPassword, PASSWORD_HASH_OPTIONS), now);
        // 恢复即接管账号：先吊销该用户全部旧会话，再签发新会话，旧 Cookie 不可复用。
        await revokeUserSessions(tx, user.id, null, now);
        const membership = await findFirstMembership(tx, user.id);
        const session = await this.createSession(
          tx,
          user.id,
          membership?.family_id ?? null,
          meta,
          now,
          { authMethod: 'recovery' },
        );
        await insertAuditLog(
          tx,
          {
            familyId: membership?.family_id ?? null,
            actorUserId: user.id,
            sessionId: session.sessionId,
            action: EVENTS.RECOVERY_USED,
            entityType: 'user',
            entityId: user.id,
            requestId: meta.requestId,
            ip: meta.ip,
            userAgent: meta.userAgent,
          },
          now,
        );
        await this.throttle.clearInTx(tx, { accountKey, ip: meta.ip });
        return { session };
      });
    } catch (error) {
      const code =
        typeof error === 'object' && error !== null && typeof (error as { code?: unknown }).code === 'string'
          ? (error as { code: string }).code
          : null;
      if (code !== null && isCountableAuthFailure(code)) {
        await this.throttle.recordFailure({
          accountKey,
          ip: meta.ip,
          surface: 'recovery',
          failureCode: code,
          meta,
          userId: user.id,
        });
      }
      throw error;
    }
  }

}
