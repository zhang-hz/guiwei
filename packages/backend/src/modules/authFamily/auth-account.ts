/**
 * 账号页、Passkey step-up 与登录后添加 Passkey。
 *
 * 职责：实现账号体系的账号自我管理端点服务层：
 * - `GET /auth/account`：账号身份、家庭、密码状态、Passkey/会话摘要、恢复状态与 step-up 状态；
 * - `POST /auth/step-up/begin|finish`：5 分钟新鲜 Passkey UV 验证（不签发新会话）；
 * - `POST /auth/passkeys/begin|finish`：已登录 + step-up 后为账号添加新 Passkey（excludeCredentials）；
 * - `PATCH /auth/passkeys/:id`：重命名用户可读标签。
 *
 * 边界：不提供 Passkey 删除（见 `auth-security`，含最后认证因子保护）；不生成 HTTP 响应/Cookie；
 * 所有查询限定当前用户，跨用户凭据按不存在处理。
 *
 * 依赖方向：`AuthServiceCore` + 认证域仓储；被路由与门面组合。所有写操作在单一系统事务内完成。
 */

import { verify as argon2Verify } from '@node-rs/argon2';
import type {
  AddPasskeyBeginRequest,
  AddPasskeyFinishRequest,
  PasskeySummary,
} from '@guiwei/shared';

import {
  AuthFamilyError,
  challengeInvalid,
  invalidCredentials,
  resourceNotFound,
} from './errors.js';
import { EVENTS } from './events.js';
import {
  describeRecoveryCodeStatus,
  consumeChallenge,
  ensureUserWebAuthnHandle,
  findFamilyById,
  findFirstMembership,
  findMemberByUser,
  findPasswordHash,
  findPasskeyByCredentialId,
  findUserById,
  insertAuditLog,
  insertChallenge,
  insertPasskey,
  listPasskeySummaries,
  listPasskeysByUser,
  listSessionsByUser,
  recordSessionStepUp,
  renamePasskey,
  updatePasskeyUsage,
} from './repository.js';
import { describeSessionDevice } from './device-label.js';
import { passkeyDisplayName, toPasskeySummary } from './passkey-summary.js';
import { normalizeSettings, toApiRole } from './support.js';
import { accountKeyForUser, isCountableAuthFailure } from './auth-throttle.js';
import {
  CHALLENGE_TTL_MS,
  challengeFromId,
  hashSecret,
  newId,
  STEP_UP_TTL_MS,
  type AuthenticatedSession,
  type RequestMeta,
} from './types.js';
import { base64UrlToBuffer, bufferToBase64Url, readCredentialId } from './web-authn.js';
import { AuthServiceCore } from './auth-core.js';

/** step-up 所需的新鲜窗口（与 `STEP_UP_TTL_MS` 一致）。 */
const STEP_UP_WINDOW_MS = STEP_UP_TTL_MS;

/**
 * 账号与设备管理职责（mixin 组合进 `AuthService`）。
 */
export class AccountAuthMethods extends AuthServiceCore {
  /**
   * 账号摘要（仅本人会话）：用户名、显示名、家庭、密码状态、Passkey/会话摘要、恢复状态。
   *
   * @param session 当前会话。
   * @returns `AccountResponse` 形状（不含任何公钥/令牌）。
   */
  async describeAccount(session: AuthenticatedSession): Promise<Record<string, unknown>> {
    const now = this.clock();
    const user = await findUserById(this.executor(), session.userId);
    if (user === null) {
      throw resourceNotFound('用户不存在');
    }
    const familyId =
      session.familyId ?? (await findFirstMembership(this.executor(), user.id))?.family_id ?? null;
    let family: Record<string, unknown> | null = null;
    /** 展示用家庭时区；无家庭时回退用户个人时区（账号页时间统一按此时区渲染）。 */
    let familyTimezone: string | null = null;
    if (familyId !== null) {
      const familyRow = await findFamilyById(this.executor(), familyId);
      const member = await findMemberByUser(this.executor(), familyId, user.id);
      if (familyRow !== null && member !== null) {
        family = {
          id: familyRow.id,
          name: familyRow.name,
          role: toApiRole(member.role),
          ownerUserId: familyRow.owner_user_id,
        };
        familyTimezone = normalizeSettings(familyRow.settings).timezone;
      }
    }
    const passkeys = await this.passkeySummaries(user.id);
    const absoluteCutoff = new Date(
      now.getTime() - this.config.session.absoluteDays * 24 * 60 * 60 * 1000,
    );
    const sessions = (await listSessionsByUser(this.executor(), user.id, now)).filter(
      (row) => row.created_at.getTime() > absoluteCutoff.getTime(),
    );
    const [recoveryStatus, passwordSet] = await Promise.all([
      describeRecoveryCodeStatus(this.executor(), user.id, now),
      this.hasPassword(user.id),
    ]);
    // 格式只描述「当前可用」的码：旧格式是可用集合的子集，不能与总数并排相加。
    const recoveryFormat =
      recoveryStatus.modernAvailable > 0 && recoveryStatus.legacyAvailable > 0
        ? 'mixed'
        : recoveryStatus.modernAvailable > 0
          ? 'modern'
          : recoveryStatus.legacyAvailable > 0
            ? 'legacy'
            : 'none';
    const stepUpAt = session.stepUpAt ?? null;
    return {
      user: {
        id: user.id,
        loginId: user.login_id,
        displayName: user.display_name,
        createdAt: user.created_at.toISOString(),
        lastLoginAt: user.last_login_at === null ? null : user.last_login_at.toISOString(),
        status: user.status,
      },
      family,
      timezone: familyTimezone ?? user.timezone,
      passwordSet,
      passkeys,
      sessions: sessions.map((row) => {
        const device = describeSessionDevice({
          deviceLabel: row.device_label,
          userAgent: row.user_agent,
        });
        return {
          id: row.id,
          current: row.id === session.sessionId,
          authMethod: row.auth_method,
          deviceLabel: row.device_label ?? row.user_agent,
          deviceName: device.deviceName,
          deviceKind: device.deviceKind,
          createdAt: row.created_at.toISOString(),
          lastSeenAt: row.last_seen_at.toISOString(),
          expiresAt: row.expires_at.toISOString(),
        };
      }),
      recovery: {
        // 兼容字段：未使用总数（含旧格式/已过期），仅旧客户端消费。
        codesRemaining: recoveryStatus.unusedTotal,
        legacyCodesRemaining: recoveryStatus.legacyUnusedTotal,
        availableCount: recoveryStatus.available,
        legacyAvailableCount: recoveryStatus.legacyAvailable,
        modernAvailableCount: recoveryStatus.modernAvailable,
        format: recoveryFormat,
        expiresAt: recoveryStatus.expiresAt === null ? null : recoveryStatus.expiresAt.toISOString(),
        legacyExpiresAt:
          recoveryStatus.legacyExpiresAt === null
            ? null
            : recoveryStatus.legacyExpiresAt.toISOString(),
      },
      stepUp: {
        active: this.freshStepUp(stepUpAt, now),
        at: stepUpAt === null ? null : stepUpAt.toISOString(),
      },
    };
  }

  /**
   * 开始 Passkey step-up：生成 allowCredentials=本人有效 Passkey 的断言选项。
   *
   * @param session 当前会话。
   * @returns 挑战 id、WebAuthn 选项与过期时间。
   */
  async beginStepUp(session: AuthenticatedSession): Promise<{
    challengeId: string;
    options: Record<string, unknown>;
    expiresAt: string;
  }> {
    const now = this.clock();
    const passkeys = await listPasskeysByUser(this.executor(), session.userId);
    if (passkeys.length === 0) {
      throw new AuthFamilyError(
        'FORBIDDEN',
        '当前账号没有可用 Passkey，无法完成身份重验；请先用密码设置 Passkey',
        undefined,
        { stepUpRequired: true },
      );
    }
    const challengeId = newId();
    const expiresAt = new Date(now.getTime() + CHALLENGE_TTL_MS);
    const options = await this.webAuthn.createAuthenticationOptions({
      rpId: this.relyingParty().rpId,
      challenge: challengeFromId(challengeId),
      allowCredentialIds: passkeys.map((passkey) => bufferToBase64Url(passkey.credential_id)),
    });
    await this.uow.runSystem({ requestId: 'auth:stepup:begin' }, async (tx) => {
      await insertChallenge(tx, {
        id: challengeId,
        challengeHash: hashSecret(challengeFromId(challengeId)),
        purpose: 'step_up',
        userId: session.userId,
        expiresAt,
      });
    });
    return { challengeId, options, expiresAt: expiresAt.toISOString() };
  }

  /**
   * 完成 Passkey step-up：校验断言、更新 Passkey 计数器并记录会话 step-up 时间。
   *
   * @param input 挑战 id 与断言凭据。
   * @param session 当前会话。
   * @param meta 请求元信息（审计）。
   * @returns step-up 生效时间。
   * @remarks Passkey 断言不可爆破：密码/恢复码入口产生的账号锁定不阻断本入口，仅受 IP 与
   * 账号+IP 维度限流；Step-up 失败也不累计账号维度，避免反向锁号。
   */
  async finishStepUp(
    input: { challengeId: string; credential: Record<string, unknown> },
    session: AuthenticatedSession,
    meta: RequestMeta,
  ): Promise<{ stepUpAt: string }> {
    const now = this.clock();
    const accountKey = accountKeyForUser(session.userId);
    await this.throttle.assertAllowed({ accountKey, ip: meta.ip, includeAccount: false });
    try {
      return await this.uow.runSystem(
        { requestId: meta.requestId ?? 'auth:stepup:finish' },
        async (tx) => {
          const challenge = await this.lockUsableChallenge(tx, input.challengeId, 'step_up', now);
          if (challenge.user_id !== session.userId) {
            throw challengeInvalid('验证与当前账号不匹配', 'verify_failed', 'stepup_user_mismatch');
          }
          let credentialId: string;
          try {
            credentialId = readCredentialId(input.credential);
          } catch {
            throw challengeInvalid('凭据格式非法', 'verify_failed', 'malformed_credential');
          }
          const passkey = await findPasskeyByCredentialId(tx, base64UrlToBuffer(credentialId));
          if (passkey === null || passkey.user_id !== session.userId) {
            throw challengeInvalid('凭据未注册', 'verify_failed', 'credential_not_registered');
          }
          const verified = await this.verifyAuthentication(input.credential, challenge.id, {
            id: credentialId,
            publicKey: passkey.public_key,
            counter: Number(passkey.counter),
            transports: passkey.transports,
          });
          await updatePasskeyUsage(tx, passkey.id, verified.newCounter, now);
          await consumeChallenge(tx, challenge.id, now);
          const recorded = await recordSessionStepUp(
            tx,
            session.sessionId,
            session.userId,
            'passkey',
            now,
          );
          if (!recorded) {
            throw challengeInvalid('会话已失效，请重新登录', 'verify_failed', 'session_revoked');
          }
          await insertAuditLog(
            tx,
            {
              familyId: session.familyId,
              actorUserId: session.userId,
              sessionId: session.sessionId,
              action: EVENTS.STEPUP_SUCCEEDED,
              entityType: 'session',
              entityId: session.sessionId,
              summary: { method: 'passkey' },
              requestId: meta.requestId,
              ip: meta.ip,
              userAgent: meta.userAgent,
            },
            now,
          );
          await this.throttle.clearInTx(tx, { accountKey, ip: meta.ip });
          return { stepUpAt: now.toISOString() };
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
          surface: 'step_up',
          failureCode: code,
          meta,
          userId: session.userId,
          includeAccount: false,
        });
      }
      throw error;
    }
  }

  /**
   * 开始添加 Passkey：要求新鲜 step-up，或当前密码重验（成功即记录 step-up）。
   *
   * @param input 可选当前密码。
   * @param session 当前会话。
   * @param meta 请求元信息（审计）。
   * @returns 挑战 id、注册选项（excludeCredentials=本人现有凭据）与过期时间。
   */
  async beginAddPasskey(
    input: AddPasskeyBeginRequest,
    session: AuthenticatedSession,
    meta: RequestMeta,
  ): Promise<{ challengeId: string; options: Record<string, unknown>; expiresAt: string }> {
    const now = this.clock();
    await this.assertStepUp(session, input.currentPassword, meta, now);
    const user = await findUserById(this.executor(), session.userId);
    if (user === null) {
      throw resourceNotFound('用户不存在');
    }
    const userHandle = await ensureUserWebAuthnHandle(this.executor(), session.userId);
    if (userHandle === null) {
      throw resourceNotFound('用户不存在');
    }
    const existing = await listPasskeysByUser(this.executor(), session.userId);
    const challengeId = newId();
    const expiresAt = new Date(now.getTime() + CHALLENGE_TTL_MS);
    const options = await this.webAuthn.createRegistrationOptions({
      rpName: this.relyingParty().rpName,
      rpId: this.relyingParty().rpId,
      userName: user.login_id,
      userDisplayName: user.display_name,
      userHandle: new Uint8Array(userHandle),
      challenge: challengeFromId(challengeId),
      excludeCredentialIds: existing.map((passkey) => bufferToBase64Url(passkey.credential_id)),
    });
    await this.uow.runSystem({ requestId: 'auth:passkey:add:begin' }, async (tx) => {
      await insertChallenge(tx, {
        id: challengeId,
        challengeHash: hashSecret(challengeFromId(challengeId)),
        purpose: 'passkey_add',
        userId: session.userId,
        expiresAt,
      });
    });
    return { challengeId, options, expiresAt: expiresAt.toISOString() };
  }

  /**
   * 完成添加 Passkey：校验 attestation、写入凭据（label/created_via=device_add）并审计。
   *
   * @param input 挑战 id、注册凭据与可选标签。
   * @param session 当前会话（必须仍处于 step-up 有效期）。
   * @param meta 请求元信息（审计）。
   * @returns 新 Passkey 摘要。
   */
  async finishAddPasskey(
    input: AddPasskeyFinishRequest,
    session: AuthenticatedSession,
    meta: RequestMeta,
  ): Promise<{ passkey: PasskeySummary }> {
    const now = this.clock();
    if (!this.isStepUpFresh(session, now)) {
      throw new AuthFamilyError(
        'FORBIDDEN',
        '添加 Passkey 需要重新验证身份',
        undefined,
        { stepUpRequired: true },
      );
    }
    return this.uow.runSystem(
      { requestId: meta.requestId ?? 'auth:passkey:add:finish' },
      async (tx) => {
        const challenge = await this.lockUsableChallenge(tx, input.challengeId, 'passkey_add', now);
        if (challenge.user_id !== session.userId) {
          throw challengeInvalid('验证与当前账号不匹配', 'verify_failed', 'passkey_add_user_mismatch');
        }
        const registration = await this.verifyRegistration(input.credential, challenge.id);
        const passkeyId = newId();
        await insertPasskey(tx, {
          id: passkeyId,
          userId: session.userId,
          credentialId: registration.credentialId,
          publicKey: registration.publicKey,
          counter: registration.counter,
          transports: registration.transports,
          deviceName: registration.deviceName,
          backupEligible: registration.backupEligible,
          backupState: registration.backupState,
          label: input.label ?? null,
          createdVia: 'device_add',
        });
        await consumeChallenge(tx, challenge.id, now);
        await insertAuditLog(
          tx,
          {
            familyId: session.familyId,
            actorUserId: session.userId,
            sessionId: session.sessionId,
            action: EVENTS.PASSKEY_ADDED,
            entityType: 'passkey',
            entityId: passkeyId,
            summary: { label: input.label ?? null, transports: registration.transports },
            requestId: meta.requestId,
            ip: meta.ip,
            userAgent: meta.userAgent,
          },
          now,
        );
        const rows = await listPasskeySummaries(tx, session.userId);
        const row = rows.find((entry) => entry.id === passkeyId);
        return {
          passkey:
            row === undefined
              ? {
                  id: passkeyId,
                  deviceName: passkeyDisplayName(
                    input.label,
                    registration.deviceName,
                    registration.transports,
                  ),
                  label: input.label ?? null,
                  createdVia: 'device_add',
                  createdAt: now.toISOString(),
                  lastUsedAt: null,
                  transports: registration.transports,
                  backupEligible: registration.backupEligible,
                }
              : toPasskeySummary(row),
        };
      },
    );
  }

  /**
   * 重命名自己的 Passkey 标签（不改变凭据本身）。
   *
   * @param passkeyId 凭证 id。
   * @param label 新标签（1–60 字符，schema 已校验）。
   * @param session 当前会话。
   * @param meta 请求元信息（审计）。
   */
  async renamePasskey(
    passkeyId: string,
    label: string,
    session: AuthenticatedSession,
    meta: RequestMeta,
  ): Promise<PasskeySummary> {
    const now = this.clock();
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu.test(passkeyId)) {
      throw resourceNotFound('Passkey 不存在');
    }
    return this.uow.runSystem({ requestId: meta.requestId ?? 'auth:passkey:rename' }, async (tx) => {
      const updated = await renamePasskey(tx, session.userId, passkeyId, label);
      if (!updated) {
        throw resourceNotFound('Passkey 不存在');
      }
      const rows = await listPasskeySummaries(tx, session.userId);
      const row = rows.find((entry) => entry.id === passkeyId);
      await insertAuditLog(
        tx,
        {
          familyId: session.familyId,
          actorUserId: session.userId,
          sessionId: session.sessionId,
          action: EVENTS.PASSKEY_RENAMED,
          entityType: 'passkey',
          entityId: passkeyId,
          summary: { label },
          requestId: meta.requestId,
          ip: meta.ip,
          userAgent: meta.userAgent,
        },
        now,
      );
      return row === undefined
        ? {
            id: passkeyId,
            deviceName: label,
            label,
            createdVia: 'unknown' as const,
            createdAt: now.toISOString(),
            lastUsedAt: null,
            transports: [],
            backupEligible: false,
          }
        : toPasskeySummary(row);
    });
  }

  /**
   * 断言当前会话已具备新鲜 step-up；否则允许用当前密码重验并记录 step-up。
   *
   * @param session 当前会话。
   * @param currentPassword 可选当前密码（仅无新鲜 Passkey step-up 时使用）。
   * @param meta 请求元信息。
   * @param now 当前时间。
   * @throws {@link AuthFamilyError} 403 `FORBIDDEN`（stepUpRequired=true）或 401 密码错误。
   */
  protected async assertStepUp(
    session: AuthenticatedSession,
    currentPassword: string | undefined,
    meta: RequestMeta,
    now: Date,
  ): Promise<void> {
    if (this.isStepUpFresh(session, now)) {
      return;
    }
    if (currentPassword === undefined) {
      throw new AuthFamilyError(
        'FORBIDDEN',
        '需要先验证身份（Passkey step-up 或输入当前密码）',
        undefined,
        { stepUpRequired: true },
      );
    }
    const accountKey = accountKeyForUser(session.userId);
    await this.throttle.assertAllowed({ accountKey, ip: meta.ip });
    const stored = await findPasswordHash(this.executor(), session.userId);
    const ok = stored !== null && (await argon2Verify(stored, currentPassword).catch(() => false));
    if (!ok) {
      await this.throttle.recordFailure({
        accountKey,
        ip: meta.ip,
        surface: 'step_up',
        failureCode: 'INVALID_CREDENTIALS',
        meta,
        userId: session.userId,
      });
      throw invalidCredentials();
    }
    await this.uow.runSystem({ requestId: 'auth:stepup:password' }, async (tx) => {
      const recorded = await recordSessionStepUp(
        tx,
        session.sessionId,
        session.userId,
        'password',
        now,
      );
      if (!recorded) {
        throw challengeInvalid('会话已失效，请重新登录', 'verify_failed', 'session_revoked');
      }
      await this.throttle.clearInTx(tx, { accountKey, ip: meta.ip });
    });
  }

  /** 判断 step-up 时间是否在 5 分钟窗口内（容忍时钟回拨：未来时间按新鲜处理之外的 false）。 */
  protected freshStepUp(stepUpAt: Date | null, now: Date): boolean {
    if (stepUpAt === null) {
      return false;
    }
    const age = now.getTime() - stepUpAt.getTime();
    return age >= 0 && age <= STEP_UP_WINDOW_MS;
  }

  /** 读取密码是否已设置（不返回哈希）。 */
  private async hasPassword(userId: string): Promise<boolean> {
    return (await findPasswordHash(this.executor(), userId)) !== null;
  }

  /** 把 Passkey 行映射为客户端摘要（统一 label/deviceName 回退）。 */
  private async passkeySummaries(userId: string): Promise<PasskeySummary[]> {
    const rows = await listPasskeySummaries(this.executor(), userId);
    return rows.map((row) => toPasskeySummary(row));
  }
}
