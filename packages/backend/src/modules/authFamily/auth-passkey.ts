import { hash as argon2Hash } from '@node-rs/argon2';
import type {
  RegisterBeginRequest,
  RegisterFinishRequest,
} from '@guiwei/shared';

import {
  bootstrapClosed,
  challengeInvalid,
  invitationInvalid,
  loginIdTaken,
  roleForbidden,
} from './errors.js';
import {
  countFamilies,
  findFirstMembership,
  findInvitationByTokenHash,
  findPasskeyByCredentialId,
  insertAuditLog,
  insertChallenge,
  insertPasskey,
  insertRecoveryCode,
  insertUser,
  consumeChallenge,
  touchLastLogin,
  updatePasskeyUsage,
  upsertPassword,
  findUserById,
} from './repository.js';
import { EVENTS } from './events.js';
import {
  CHALLENGE_TTL_MS,
  RECOVERY_CODE_COUNT,
  challengeFromId,
  generateRecoveryCode,
  generateUserHandle,
  hashSecret,
  newId,
  type RequestMeta,
} from './types.js';
import { hashRecoveryCodes } from './recovery-codes.js';
import { isUniqueViolation, uniqueViolationConstraint } from './support.js';
import { assertPasswordPolicy } from './auth-password-policy.js';
import { PASSWORD_HASH_OPTIONS } from './support.js';
import { accountKeyForUser, isCountableAuthFailure } from './auth-throttle.js';
import { AuthServiceCore, type CreatedSession } from './auth-core.js';
import { base64UrlToBuffer, readCredentialId } from './web-authn.js';

/**
 * Passkey 注册与登录流程（WebAuthn begin/finish）。
 *
 * 职责：注册开始（受邀/bootstrap 判定）、注册完成（用户+Passkey+恢复码+会话）、
 * Passkey 登录开始/完成；通过 {@link AuthServiceCore} 复用挑战、会话与审计能力。
 *
 * 边界：不提供密码/恢复码/邀请接受流程（见同目录对应文件）；不生成 HTTP 响应。
 * 登录 begin/finish 受 IP 与账号+IP 维度限流；Passkey 断言校验通过后不因密码/恢复码账号锁定
 * 被拒（不可爆破通道不受可猜测秘密入口的锁定拖累），只把账号锁定信号写入审计。
 */
export class PasskeyAuthMethods extends AuthServiceCore {
  /**
   * 注册开始：受邀路径校验邀请；无邀请时仅允许部署尚无家庭的 bootstrap 初始化。
   *
   * @param input 注册开始请求。
   * @returns 挑战 id、WebAuthn 选项与 bootstrap 标记。
   */
  async beginRegistration(input: RegisterBeginRequest): Promise<{
    challengeId: string;
    options: Record<string, unknown>;
    bootstrap: boolean;
    expiresAt: string;
  }> {
    const now = this.clock();
    let bootstrap = false;
    if (input.inviteToken !== undefined) {
      const invitation = await findInvitationByTokenHash(
        this.executor(),
        hashSecret(input.inviteToken),
      );
      if (invitation === null || this.invitationState(invitation, now) !== null) {
        throw invitationInvalid();
      }
    } else {
      bootstrap = (await countFamilies(this.executor())) === 0;
      if (!bootstrap) {
        throw bootstrapClosed();
      }
    }

    const challengeId = newId();
    const expiresAt = new Date(now.getTime() + CHALLENGE_TTL_MS);
    // 注册时尚无用户行：先生成 16 字节 userHandle 并随挑战持久化，finish 创建用户时写回 users，
    // 之后同一账号新增 Passkey 复用该值（系统凭据选择器归组）。
    const userHandle = generateUserHandle();
    const options = await this.webAuthn.createRegistrationOptions({
      rpName: this.relyingParty().rpName,
      rpId: this.relyingParty().rpId,
      // 认证器选择器优先展示用户名（唯一、可识别）；只有显示名时回退显示名。
      userName: input.loginId ?? input.displayName ?? '新成员',
      userDisplayName: input.displayName ?? '新成员',
      userHandle: new Uint8Array(userHandle),
      challenge: challengeFromId(challengeId),
      excludeCredentialIds: [],
    });
    await this.uow.runSystem({ requestId: 'auth:register:begin' }, async (tx) => {
      await insertChallenge(tx, {
        id: challengeId,
        challengeHash: hashSecret(challengeFromId(challengeId)),
        purpose: 'register',
        userId: null,
        userHandle,
        expiresAt,
      });
    });
    return { challengeId, options, bootstrap, expiresAt: expiresAt.toISOString() };
  }

  /**
   * 注册完成：校验 attestation、创建用户与 Passkey、签发会话并发放恢复码。
   *
   * @param input 注册完成请求。
   * @param meta 请求元信息（审计/会话）。
   * @returns 会话 Cookie token 与随响应返回的明文恢复码。
   */
  async finishRegistration(
    input: RegisterFinishRequest,
    meta: RequestMeta,
  ): Promise<{ session: CreatedSession; recoveryCodes: string[] }> {
    const now = this.clock();
    // 注册必须设置密码：用户名+密码是唯一不依赖设备生态的跨客户端凭据。
    assertPasswordPolicy(input.password);
    const passwordHash = await argon2Hash(input.password, PASSWORD_HASH_OPTIONS);
    const recoveryCodes = Array.from({ length: RECOVERY_CODE_COUNT }, () => generateRecoveryCode());
    // Argon2id 慢哈希在事务外完成；明文只在响应中返回一次。
    const hashedCodes = await hashRecoveryCodes(recoveryCodes);
    try {
      return await this.uow.runSystem({ requestId: meta.requestId ?? 'auth:register:finish' }, async (tx) => {
        const challenge = await this.lockUsableChallenge(tx, input.challengeId, 'register', now);
        const registration = await this.verifyRegistration(input.credential, challenge.id);
        const userId = newId();
        const user = await insertUser(tx, {
          id: userId,
          loginId: input.loginId,
          displayName: input.displayName,
          webauthnUserHandle: challenge.user_handle ?? generateUserHandle(),
        });
        await upsertPassword(tx, userId, passwordHash, now);
        await insertPasskey(tx, {
          id: newId(),
          userId,
          credentialId: registration.credentialId,
          publicKey: registration.publicKey,
          counter: registration.counter,
          transports: registration.transports,
          deviceName: registration.deviceName,
          backupEligible: registration.backupEligible,
          backupState: registration.backupState,
        });
        for (const code of hashedCodes) {
          await insertRecoveryCode(tx, {
            id: newId(),
            userId,
            hashKind: 'argon2id',
            codeHashText: code.hashText,
            now,
          });
        }
        await consumeChallenge(tx, challenge.id, now);
        const session = await this.createSession(tx, userId, null, meta, now, {
          authMethod: 'passkey',
        });
        await touchLastLogin(tx, userId, now);
        await insertAuditLog(
          tx,
          {
            familyId: null,
            actorUserId: user.id,
            sessionId: session.sessionId,
            action: EVENTS.REGISTER,
            entityType: 'user',
            entityId: user.id,
            summary: { method: 'passkey' },
            requestId: meta.requestId,
            ip: meta.ip,
            userAgent: meta.userAgent,
          },
          now,
        );
        return { session, recoveryCodes };
      });
    } catch (error) {
      if (isUniqueViolation(error)) {
        if (uniqueViolationConstraint(error) === 'passkeys_credential_id_key') {
          // 同一认证器已注册：换新挑战也不能成功，按确定性失败返回，前端不再自动重试。
          throw challengeInvalid(
            '此设备已注册过 Face ID，请改用已有设备登录或使用恢复码',
            'credential_duplicate',
            'credential_duplicate',
          );
        }
        throw loginIdTaken();
      }
      throw error;
    }
  }

  /**
   * Passkey 登录开始。
   *
   * @param _input 可选登录标识（发现式登录时省略；保留字段仅为旧客户端兼容）。
   * @param meta 请求元信息（限流/审计）。
   * @returns 挑战 id、WebAuthn 选项与过期时间。
   */
  async beginPasskeyLogin(
    _input: { loginId?: string | undefined },
    meta: RequestMeta,
  ): Promise<{
    challengeId: string;
    options: Record<string, unknown>;
    expiresAt: string;
  }> {
    const now = this.clock();
    // 反枚举：匿名 begin 不按用户名返回 allowCredentials，否则会泄露“该用户名是否存在/是否有 Passkey”。
    // Web 端始终使用发现式登录；`loginId` 字段仅为旧客户端兼容而接受，但不参与凭据筛选。
    await this.throttle.assertAllowed({ ip: meta.ip });
    const challengeId = newId();
    const options = await this.webAuthn.createAuthenticationOptions({
      rpId: this.relyingParty().rpId,
      challenge: challengeFromId(challengeId),
      allowCredentialIds: [],
    });
    const expiresAt = new Date(now.getTime() + CHALLENGE_TTL_MS);
    await this.uow.runSystem({ requestId: 'auth:passkey:begin' }, async (tx) => {
      await insertChallenge(tx, {
        id: challengeId,
        challengeHash: hashSecret(challengeFromId(challengeId)),
        purpose: 'login',
        userId: null,
        expiresAt,
      });
    });
    return { challengeId, options, expiresAt: expiresAt.toISOString() };
  }

  /**
   * Passkey 登录完成。
   *
   * @param input 挑战 id 与 WebAuthn 断言。
   * @param meta 请求元信息（限流/会话/审计）。
   * @returns 新会话；失败按挑战/账号+IP/IP 维度计数。
   * @remarks 密码/恢复码入口产生的账号锁定不阻断 Passkey 断言：账号维度锁定只记录风险信号，
   * 断言本身仍受 IP 与账号+IP 限流保护；Passkey 失败也不累计账号维度，避免反向锁号。
   */
  async finishPasskeyLogin(
    input: { challengeId: string; credential: Record<string, unknown> },
    meta: RequestMeta,
  ): Promise<{ session: CreatedSession }> {
    const now = this.clock();
    await this.throttle.assertAllowed({ ip: meta.ip });
    let accountKey: string | undefined;
    let failureUserId: string | null = null;
    let passwordAccountLockSeconds = 0;
    try {
      return await this.uow.runSystem(
        { requestId: meta.requestId ?? 'auth:passkey:finish' },
        async (tx) => {
          const challenge = await this.lockUsableChallenge(tx, input.challengeId, 'login', now);
          if (challenge.user_id !== null) {
            accountKey = accountKeyForUser(challenge.user_id);
            await this.throttle.assertAllowedIn(tx, {
              accountKey,
              ip: meta.ip,
              includeAccount: false,
            });
          }
          let credentialId: string;
          try {
            credentialId = readCredentialId(input.credential);
          } catch {
            throw challengeInvalid('凭据格式非法', 'verify_failed', 'malformed_credential');
          }
          const passkey = await findPasskeyByCredentialId(tx, base64UrlToBuffer(credentialId));
          if (passkey === null) {
            throw challengeInvalid('凭据未注册', 'verify_failed', 'credential_not_registered');
          }
          if (challenge.user_id !== null && challenge.user_id !== passkey.user_id) {
            throw challengeInvalid('挑战与凭据不匹配', 'verify_failed', 'challenge_user_mismatch');
          }
          accountKey = accountKeyForUser(passkey.user_id);
          failureUserId = passkey.user_id;
          // 停用账号：Passkey 断言正确也不能签发会话（与密码路径一致，避免“登录成功但立刻被踢”）。
          const account = await findUserById(tx, passkey.user_id);
          if (account === null || account.status !== 'active') {
            throw roleForbidden('账号已停用，请联系家庭管理员恢复');
          }
          // 发现式挑战开始时没有账号维度；解析出凭证归属后补查 IP/账号+IP 锁定。
          // 账号维度（密码/恢复码锁定）只读取信号、不拒绝 Passkey 断言：Passkey 不可爆破，
          // 若被密码失败连带锁定，分布式触发即可形成账号锁定 DoS。
          if (challenge.user_id === null) {
            await this.throttle.assertAllowedIn(tx, {
              accountKey,
              ip: meta.ip,
              includeAccount: false,
            });
          }
          passwordAccountLockSeconds = await this.throttle.accountLockRetryAfter(tx, { accountKey });
          const verified = await this.verifyAuthentication(input.credential, challenge.id, {
            id: credentialId,
            publicKey: passkey.public_key,
            counter: Number(passkey.counter),
            transports: passkey.transports,
          });
          const newCounter = verified.newCounter;
          await updatePasskeyUsage(tx, passkey.id, newCounter, now);
          await consumeChallenge(tx, challenge.id, now);
          const membership = await findFirstMembership(tx, passkey.user_id);
          const session = await this.createSession(
            tx,
            passkey.user_id,
            membership?.family_id ?? null,
            meta,
            now,
            { authMethod: 'passkey' },
          );
          await this.throttle.clearInTx(tx, { accountKey, ip: meta.ip });
          await touchLastLogin(tx, passkey.user_id, now);
          await insertAuditLog(
            tx,
            {
              familyId: membership?.family_id ?? null,
              actorUserId: passkey.user_id,
              sessionId: session.sessionId,
              action: EVENTS.LOGIN_PASSKEY,
              entityType: 'user',
              entityId: passkey.user_id,
              // 风险信号：Passkey 成功时密码/恢复码账号锁定仍在生效（该锁定不阻断本次登录）。
              ...(passwordAccountLockSeconds > 0
                ? {
                    summary: {
                      passwordAccountLockSeconds,
                    },
                  }
                : {}),
              requestId: meta.requestId,
              ip: meta.ip,
              userAgent: meta.userAgent,
            },
            now,
          );
          return { session };
        },
      );
    } catch (error) {
      const code =
        typeof error === 'object' && error !== null && typeof (error as { code?: unknown }).code === 'string'
          ? (error as { code: string }).code
          : null;
      if (code !== null && isCountableAuthFailure(code)) {
        await this.throttle.recordFailure({
          ...(accountKey === undefined ? {} : { accountKey }),
          ip: meta.ip,
          surface: 'passkey',
          failureCode: code,
          meta,
          userId: failureUserId,
          includeAccount: false,
        });
      }
      throw error;
    }
  }
}
