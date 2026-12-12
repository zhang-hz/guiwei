import { hash as argon2Hash, verify as argon2Verify } from '@node-rs/argon2';
import type { InviteAcceptRequest } from '@guiwei/shared';

import {
  AuthFamilyError,
  challengeInvalid,
  invalidCredentials,
  invitationExhausted,
  invitationInvalid,
  loginIdTaken,
  resourceNotFound,
} from './errors.js';
import {
  consumeChallenge,
  findFirstMembership,
  findInvitationByTokenHash,
  findPasswordHash,
  findUserByLoginId,
  incrementInvitationUse,
  insertAuditLog,
  insertMember,
  insertPasskey,
  insertRecoveryCode,
  insertUser,
  touchLastLogin,
  upsertPassword,
} from './repository.js';
import { EVENTS } from './events.js';
import {
  RECOVERY_CODE_COUNT,
  generateRecoveryCode,
  generateUserHandle,
  hashSecret,
  newId,
  type RequestMeta,
} from './types.js';
import { hashRecoveryCodes } from './recovery-codes.js';
import { PASSWORD_HASH_OPTIONS, isUniqueViolation, uniqueViolationConstraint } from './support.js';
import { assertPasswordPolicy } from './auth-password-policy.js';
import { notifyMemberJoined } from '../notify/event-notifier.js';
import { AuthServiceCore, type CreatedSession } from './auth-core.js';
import { accountKeyForLoginId, accountKeyForUser } from './auth-throttle.js';

/**
 * 邀请接受流程（新用户 Passkey 或已有用户密码加入家庭）。
 *
 * 职责：事务内 `FOR UPDATE` 锁邀请行并条件递增 `used_count`；新用户创建账户/Passkey/恢复码；
 * 已有用户校验密码；已登录无家庭用户用会话身份直接加入；跨家庭邀请按 404 处理（不泄露存在性）；
 * 签发成员会话并写审计。
 *
 * 关键安全约束：已有用户“登录标识+密码加入家庭”分支是公开的在线口令入口，必须先过与密码登录
 * 同级的 `AuthThrottle`（账号、账号+IP、IP 三维 + 临时锁定）并记录失败计数；否则持有效邀请链接
 * 者可绕过账号锁定对任意已知登录名做在线爆破。新用户 Passkey 分支不进入登录失败计数。
 *
 * 边界：邀请创建/撤销属于家庭服务；本文件不生成 HTTP 响应。
 */
export class InviteAuthMethods extends AuthServiceCore {
  /**
   * 邀请接受：新用户（Passkey）、已有用户（密码）或已登录无家庭用户（会话身份）加入家庭并签发会话。
   *
   * @param token 邀请明文 token。
   * @param input 接受请求。
   * @param meta 请求元信息。
   * @param actorSession 可选的已登录会话；提供时以该用户身份加入，忽略登录标识/密码字段。
   * @returns 会话与（新用户时）明文恢复码。
   */
  async acceptInvitation(
    token: string,
    input: InviteAcceptRequest,
    meta: RequestMeta,
    actorSession?: { readonly userId: string },
  ): Promise<{ session: CreatedSession; recoveryCodes?: string[] }> {
    const now = this.clock();
    const tokenHash = hashSecret(token);
    const creatingUser = input.challengeId !== undefined && input.credential !== undefined;
    // 受邀新用户同样必须设置密码（已登录会话身份入家庭时不要求）。
    if (creatingUser) {
      if (input.password === undefined) {
        throw new AuthFamilyError('VALIDATION_FAILED', '接受邀请需要设置密码（至少 12 位）');
      }
      assertPasswordPolicy(input.password);
    }
    // 已有用户“登录标识+密码加入家庭”是公开在线口令入口：入口检查在事务前完成，失败计数在事务
    // 回滚后单独写入（限流记录不能随业务事务回滚）。账号键与密码登录一致，保证共享账号锁定。
    const passwordBranch = !creatingUser && actorSession === undefined;
    let passwordAccountKey: string | undefined;
    let passwordFailureUserId: string | null = null;
    let passwordFailed = false;
    if (passwordBranch) {
      if (input.loginId === undefined || input.password === undefined) {
        throw invalidCredentials();
      }
      const knownUser = await findUserByLoginId(this.executor(), input.loginId);
      passwordAccountKey =
        knownUser === null ? accountKeyForLoginId(input.loginId) : accountKeyForUser(knownUser.id);
      await this.throttle.assertAllowed({ accountKey: passwordAccountKey, ip: meta.ip });
    }
    try {
      return await this.uow.runSystem({ requestId: meta.requestId ?? 'auth:invite:accept' }, async (tx) => {
        const invitation = await findInvitationByTokenHash(tx, tokenHash, { forUpdate: true });
        if (invitation === null) {
          throw invitationInvalid();
        }
        const state = this.invitationState(invitation, now);
        if (state !== null) {
          throw invitationInvalid(state === 'exhausted' ? '邀请使用次数已用尽' : '邀请不可用');
        }

        let userId: string;
        let createdRecoveryCodes: string[] | undefined;
        let authMethod: string;
        if (input.challengeId !== undefined && input.credential !== undefined) {
          authMethod = 'passkey';
          if (input.loginId === undefined) {
            throw challengeInvalid('新用户接受邀请需要登录标识', 'verify_failed', 'invite_missing_login_id');
          }
          const challenge = await this.lockUsableChallenge(tx, input.challengeId, 'register', now);
          const registration = await this.verifyRegistration(input.credential, challenge.id);
          userId = newId();
          await insertUser(tx, {
            id: userId,
            loginId: input.loginId,
            displayName: input.displayName ?? '新成员',
            webauthnUserHandle: challenge.user_handle ?? generateUserHandle(),
          });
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
          createdRecoveryCodes = Array.from({ length: RECOVERY_CODE_COUNT }, () =>
            generateRecoveryCode(),
          );
          const hashedCodes = await hashRecoveryCodes(createdRecoveryCodes);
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
          await upsertPassword(
            tx,
            userId,
            await argon2Hash(input.password!, PASSWORD_HASH_OPTIONS),
            now,
          );
        } else if (actorSession !== undefined) {
          authMethod = 'invite';
          // 已登录无家庭（含注册 finish 后未建家庭的半注册用户）：会话身份就是成员身份。
          // 忽略登录标识/密码字段，避免用他人凭据冒充或把密码当作会话身份的替代校验。
          userId = actorSession.userId;
        } else {
          authMethod = 'password';
          if (input.loginId === undefined || input.password === undefined) {
            throw invalidCredentials();
          }
          const user = await findUserByLoginId(tx, input.loginId);
          const stored = user === null ? null : await findPasswordHash(tx, user.id);
          const ok =
            user !== null &&
            stored !== null &&
            (await argon2Verify(stored, input.password).catch(() => false));
          if (!ok || user === null) {
            // 口令错误（含未知登录名）计入与密码登录相同的三维失败计数；事务回滚后由外层 catch 落库。
            passwordFailed = true;
            passwordFailureUserId = user?.id ?? null;
            throw invalidCredentials();
          }
          userId = user.id;
        }

        const existingMembership = await findFirstMembership(tx, userId);
        if (existingMembership !== null) {
          if (existingMembership.family_id === invitation.family_id) {
            throw invitationInvalid('该账号已是家庭成员');
          }
          // 跨家庭邀请：按资源不存在处理（data-and-api §6.6 不泄露存在性）。
          throw resourceNotFound('邀请不可用');
        }
        const used = await incrementInvitationUse(tx, invitation.id);
        if (used !== 1) {
          throw invitationExhausted();
        }
        const member = await insertMember(tx, {
          id: newId(),
          familyId: invitation.family_id,
          userId,
          role: invitation.role,
          aiEnabled: false,
          now,
        });
        await notifyMemberJoined(tx, {
          familyId: invitation.family_id,
          memberId: member.id,
          role: member.role,
        });
        const session = await this.createSession(
          tx,
          userId,
          invitation.family_id,
          meta,
          now,
          { authMethod },
        );
        await touchLastLogin(tx, userId, now);
        await insertAuditLog(
          tx,
          {
            familyId: invitation.family_id,
            actorUserId: userId,
            sessionId: session.sessionId,
            action: EVENTS.INVITATION_ACCEPT,
            entityType: 'invitation',
            entityId: invitation.id,
            summary: { memberId: member.id, role: member.role },
            requestId: meta.requestId,
            ip: meta.ip,
            userAgent: meta.userAgent,
          },
          now,
        );
        // 口令已验证通过：清除账号与账号+IP 计数（与密码登录成功同语义）；IP 维度保留。
        if (passwordAccountKey !== undefined) {
          await this.throttle.clearInTx(tx, { accountKey: passwordAccountKey, ip: meta.ip });
        }
        return createdRecoveryCodes === undefined
          ? { session }
          : { session, recoveryCodes: createdRecoveryCodes };
      });
    } catch (error) {
      // 失败计数必须在业务事务回滚后写入（限流计数不能随邀请/用户写入一起回滚）。
      if (passwordFailed && passwordAccountKey !== undefined) {
        await this.throttle.recordFailure({
          accountKey: passwordAccountKey,
          ip: meta.ip,
          surface: 'password',
          failureCode: 'INVALID_CREDENTIALS',
          meta,
          userId: passwordFailureUserId,
        });
      }
      if (isUniqueViolation(error)) {
        if (uniqueViolationConstraint(error) === 'passkeys_credential_id_key') {
          throw challengeInvalid(
            '此设备已注册过 Passkey，请改用已有设备登录或使用恢复码',
            'credential_duplicate',
            'credential_duplicate',
          );
        }
        // 邀请注册与 bootstrap 注册同口径：重复 loginId 返回明确 409，不落 500 INTERNAL。
        throw loginIdTaken();
      }
      throw error;
    }
  }
}
