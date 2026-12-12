/**
 * 手机扫码登录（跨设备会话转移）：PC 发起/轮询，手机已登录会话 UV step-up 批准。
 *
 * 职责：
 * - PC `start`：生成设备码/二维码 secret/用户码与 5 分钟票据；
 * - PC `poll`：用轮询凭证查询状态，`approved` 时在同一事务内消费票据并签发全新会话；
 * - 手机 `inspect`：校验二维码 secret + 用户码，返回 PC 上下文与 60 秒 step-up 挑战；
 * - 手机 `approve/deny`：严格 UV 断言通过后批准，或显式拒绝；所有动作写审计。
 *
 * 边界：不生成二维码图片（API 路由用 `qrcode` 渲染）；不依赖桌面 WebAuthn；不提供密码 step-up
 * （本项目 Passkey-only；没有 Passkey 时返回 `PAIR_STEPUP_REQUIRED`，改用恢复码兜底）。
 *
 * 安全不变量：
 * - 设备码与二维码 secret 分离且只存 SHA-256；二维码 secret 只在 URL fragment；
 * - 手机批准必须绑定 `pairId + qrSecret + userCode + session.userId + purpose=device_approve`
 *   且 UV=true；仅持有手机会话 Cookie 不能批准；
 * - `approved → consumed` 与 `createSession` 同一事务；并发轮询只有一个成功；
 * - 错误按统一码返回，审计不记录任何码/二维码/凭证内容。
 */
import type {
  PairApproveRequest,
  PairClaimRequest,
  PairClaimResponse,
  PairDenyRequest,
  PairInspectRequest,
  PairInspectResponse,
  PairStartRequest,
  PairStartResponse,
} from '@guiwei/shared';

import {
  challengeInvalid,
  domainConflict,
  pairConsumed,
  pairDenied,
  pairExpired,
  pairInvalid,
  pairStepUpRequired,
  rateLimited,
} from './errors.js';
import { EVENTS } from './events.js';
import { buildPairPcContext, buildPairQrPayload, parsePairPcContext } from './pair.js';
import {
  countPendingPairsByIpHash,
  countPendingPairsByUserCode,
  findPairByIdAndUserCode,
  findPairByQrSecret,
  findPairForMobile,
  findPairForStatus,
  findPendingPairByUserCode,
  incrementPairAttempts,
  insertPairRequest,
  markPairApproved,
  markPairConsumed,
  markPairDenied,
  markPairExpired,
} from './repository-pair.js';
import {
  consumeChallenge,
  findFirstMembership,
  findPasskeyByCredentialId,
  findUserById,
  insertAuditLog,
  insertChallenge,
  listPasskeysByUser,
  updatePasskeyUsage,
} from './repository.js';
import {
  PAIR_CHALLENGE_TTL_MS,
  PAIR_MAX_PENDING_PER_IP,
  PAIR_POLL_INTERVAL_SECONDS,
  PAIR_TTL_MS,
  challengeFromId,
  formatUserCode,
  generateToken,
  generateUserCode,
  hashSecret,
  newId,
  type AuthenticatedSession,
  type RequestMeta,
} from './types.js';
import { base64UrlToBuffer, bufferToBase64Url, readCredentialId } from './web-authn.js';
import { AuthServiceCore, type CreatedSession } from './auth-core.js';

/** PC 轮询结果：pending 或已兑换会话（或需要转成稳定错误的终态）。 */
export type PairPollOutcome =
  | { readonly kind: 'pending'; readonly expiresAt: Date; readonly intervalSeconds: number }
  | { readonly kind: 'session'; readonly session: CreatedSession; readonly userId: string };

/** 事务内轮询结果：额外携带需要提交后再抛出的终态标记。 */
type PairPollTxOutcome =
  | PairPollOutcome
  | { readonly kind: 'expired' }
  | { readonly kind: 'consumed' };

/**
 * 扫码登录职责（mixin 组合进 `AuthService`）。
 */
export class PairAuthMethods extends AuthServiceCore {
  /**
   * PC 发起扫码登录。
   *
   * @param input 可选的 PC 标签。
   * @param meta 请求元信息（IP/UA 只用于摘要与来源计数）。
   * @returns 票据 id、轮询凭证、用户码与二维码 payload（二维码图片由路由生成）。
   */
  async startPairLogin(
    input: PairStartRequest,
    meta: RequestMeta,
  ): Promise<
    Omit<PairStartResponse, 'qrDataUrl'> & {
      /** 二维码 secret 明文（仅用于本次响应生成 QR，不落库）。 */
      readonly qrSecret: string;
    }
  > {
    const now = this.clock();
    const pairId = newId();
    const pollToken = generateToken(32);
    const qrSecret = generateToken(32);
    // 用户码兜底路径按用户码查找 pending 票据：生成时避让已存在的 pending 用户码（最多重试 5 次）。
    let userCode = generateUserCode();
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const collision = await countPendingPairsByUserCode(this.executor(), userCode, now);
      if (collision === 0) {
        break;
      }
      userCode = generateUserCode();
    }
    const pcContext = buildPairPcContext({
      userAgent: meta.userAgent,
      ip: meta.ip,
      clientLabel: input.clientLabel,
      now,
    });
    const expiresAt = new Date(now.getTime() + PAIR_TTL_MS);

    const pending = await countPendingPairsByIpHash(this.executor(), pcContext.ipHash, now);
    if (pending >= PAIR_MAX_PENDING_PER_IP) {
      throw rateLimited(60, '待批准的扫码请求过多，请稍后再试');
    }

    await this.uow.runSystem({ requestId: meta.requestId ?? 'auth:pair:start' }, async (tx) => {
      await insertPairRequest(tx, {
        id: pairId,
        deviceCodeHash: hashSecret(pollToken),
        qrSecretHash: hashSecret(qrSecret),
        userCode,
        pcContext,
        expiresAt,
        now,
      });
      await insertAuditLog(
        tx,
        {
          familyId: null,
          actorUserId: null,
          sessionId: null,
          action: EVENTS.PAIR_STARTED,
          entityType: 'auth_pair_request',
          entityId: pairId,
          summary: { userAgentSummary: pcContext.userAgentSummary },
          requestId: meta.requestId,
          ip: meta.ip,
          userAgent: meta.userAgent,
        },
        now,
      );
    });

    return {
      pairId,
      pollToken,
      userCode,
      qrPayload: buildPairQrPayload(this.publicOrigin(), qrSecret, userCode),
      expiresAt: expiresAt.toISOString(),
      intervalSeconds: PAIR_POLL_INTERVAL_SECONDS,
      qrSecret,
    };
  }

  /**
   * PC 轮询状态。
   *
   * @param pairId 票据 id。
   * @param pollToken PC 本地持有的轮询凭证。
   * @param meta PC 请求元信息（用于新会话记录）。
   * @returns pending 或已签发的会话；终态以稳定错误抛出。
   */
  async pollPairLogin(
    pairId: string,
    pollToken: string,
    meta: RequestMeta,
  ): Promise<PairPollOutcome> {
    const now = this.clock();
    const deviceCodeHash = hashSecret(pollToken);
    const outcome = await this.uow.runSystem(
      { requestId: meta.requestId ?? 'auth:pair:poll' },
      async (tx): Promise<PairPollTxOutcome> => {
        const pair = await findPairForStatus(tx, pairId, deviceCodeHash, true);
        if (pair === null) {
          throw pairInvalid();
        }
        if (pair.status === 'pending') {
          if (pair.expires_at.getTime() <= now.getTime()) {
            await markPairExpired(tx, pair.id, now);
            return { kind: 'expired' };
          }
          return {
            kind: 'pending',
            expiresAt: pair.expires_at,
            intervalSeconds: PAIR_POLL_INTERVAL_SECONDS,
          };
        }
        if (pair.status === 'denied') throw pairDenied();
        if (pair.status === 'expired') throw pairExpired();
        if (pair.status === 'consumed') throw pairConsumed();
        // approved：会话必须由批准者的当前有效账号建立；与消费同一事务提交。
        const approvedBy = pair.approved_by;
        if (approvedBy === null) throw pairInvalid();
        const user = await findUserById(tx, approvedBy);
        if (user === null || user.status !== 'active') {
          throw pairInvalid('批准账号不可用');
        }
        const membership = await findFirstMembership(tx, approvedBy);
        const consumed = await markPairConsumed(tx, pair.id, now);
        if (!consumed) {
          return { kind: 'consumed' };
        }
        // 设备标签优先用 PC 在配对时提供的可读标签（含「浏览器 · 系统」摘要），
        // 其次退回轮询请求自身的 UA 摘要；二维码/设备码从不进入标签。
        const pcContext = parsePairPcContext(pair.pc_context);
        const session = await this.createSession(
          tx,
          approvedBy,
          membership?.family_id ?? null,
          meta,
          now,
          {
            authMethod: 'pair',
            deviceLabel: pcContext.userAgentSummary === '未知设备' ? null : pcContext.label,
          },
        );
        await insertAuditLog(
          tx,
          {
            familyId: membership?.family_id ?? null,
            actorUserId: approvedBy,
            sessionId: session.sessionId,
            action: EVENTS.PAIR_CONSUMED,
            entityType: 'auth_pair_request',
            entityId: pair.id,
            summary: { sessionId: session.sessionId },
            requestId: meta.requestId,
            ip: meta.ip,
            userAgent: meta.userAgent,
          },
          now,
        );
        return { kind: 'session', session, userId: approvedBy };
      },
    );

    if (outcome.kind === 'expired') throw pairExpired();
    if (outcome.kind === 'consumed') throw pairConsumed();
    return outcome;
  }

  /**
   * 用户码兜底领取（相机被拒）：按用户码找到待批准票据并签发一次 UV step-up 挑战。
   *
   * 安全边界：用户码只是「定位票据」的短码，不是 bearer token；批准仍必须通过 Passkey UV 断言
   * （挑战绑定 pairId + 当前用户），并对同一 IP/会话限流与失败审计，防止枚举。
   *
   * @param input 用户码（规范化后比对）。
   * @param session 手机已登录会话。
   * @param meta 请求元信息。
   * @returns 与扫码 inspect 同构的 PC 上下文与挑战。
   * @throws {AuthFamilyError} `PAIR_INVALID`（不存在/已失效）、`PAIR_EXPIRED`、`PAIR_STEPUP_REQUIRED`。
   */
  async claimPairLogin(
    input: PairClaimRequest,
    session: AuthenticatedSession,
    meta: RequestMeta,
  ): Promise<PairClaimResponse> {
    const now = this.clock();
    const userCode = formatUserCode(input.userCode);
    const pair = await findPendingPairByUserCode(this.executor(), userCode);
    if (pair === null) {
      await this.uow.runSystem(
        { requestId: meta.requestId ?? 'auth:pair:claim-failed' },
        async (tx) => {
          await insertAuditLog(
            tx,
            {
              familyId: session.familyId,
              actorUserId: session.userId,
              sessionId: session.sessionId,
              action: EVENTS.PAIR_CLAIM_FAILED,
              entityType: 'auth_pair_request',
              entityId: null,
              result: 'failure',
              summary: { reason: 'not_found' },
              requestId: meta.requestId,
              ip: meta.ip,
              userAgent: meta.userAgent,
            },
            now,
          );
        },
      );
      throw pairInvalid();
    }
    if (pair.expires_at.getTime() <= now.getTime()) {
      throw pairExpired();
    }
    const passkeys = await listPasskeysByUser(this.executor(), session.userId);
    if (passkeys.length === 0) {
      throw pairStepUpRequired();
    }
    return this.uow.runSystem({ requestId: meta.requestId ?? 'auth:pair:claim' }, async (tx) => {
      // 事务内复核票据仍为 pending（并发处理/过期）；随后签发一次 device_approve 挑战。
      const locked = await findPairByIdAndUserCode(tx, pair.id, userCode, true);
      if (locked === null || locked.status !== 'pending') {
        throw pairInvalid('该登录请求已处理，请在电脑上重新生成二维码');
      }
      if (locked.expires_at.getTime() <= now.getTime()) {
        throw pairExpired();
      }
      const challengeId = newId();
      const challengeExpiresAt = new Date(now.getTime() + PAIR_CHALLENGE_TTL_MS);
      const options = await this.webAuthn.createAuthenticationOptions({
        rpId: this.relyingParty().rpId,
        challenge: challengeFromId(challengeId),
        allowCredentialIds: passkeys.map((passkey) => bufferToBase64Url(passkey.credential_id)),
      });
      await insertChallenge(tx, {
        id: challengeId,
        challengeHash: hashSecret(challengeFromId(challengeId)),
        purpose: 'device_approve',
        userId: session.userId,
        contextId: locked.id,
        expiresAt: challengeExpiresAt,
      });
      await insertAuditLog(
        tx,
        {
          familyId: session.familyId,
          actorUserId: session.userId,
          sessionId: session.sessionId,
          action: EVENTS.PAIR_CLAIMED,
          entityType: 'auth_pair_request',
          entityId: locked.id,
          summary: { userCode: locked.user_code },
          requestId: meta.requestId,
          ip: meta.ip,
          userAgent: meta.userAgent,
        },
        now,
      );
      return {
        pairId: locked.id,
        userCode: locked.user_code,
        pcContext: parsePairPcContext(locked.pc_context),
        expiresAt: locked.expires_at.toISOString(),
        challengeId,
        options,
        challengeExpiresAt: challengeExpiresAt.toISOString(),
      };
    });
  }

  /**
   * 手机校验二维码并领取一次 UV step-up 挑战。
   *
   * @param input 二维码 secret 与用户码。
   * @param session 手机已登录会话。
   * @param meta 请求元信息。
   */
  async inspectPairLogin(
    input: PairInspectRequest,
    session: AuthenticatedSession,
    meta: RequestMeta,
  ): Promise<PairInspectResponse> {
    const now = this.clock();
    const qrSecretHash = hashSecret(input.qrSecret);
    const userCode = formatUserCode(input.userCode);
    return this.uow.runSystem(
      { requestId: meta.requestId ?? 'auth:pair:inspect' },
      async (tx) => {
        const pair = await findPairByQrSecret(tx, qrSecretHash, userCode);
        if (pair === null) throw pairInvalid();
        if (pair.expires_at.getTime() <= now.getTime()) throw pairExpired();
        if (pair.status !== 'pending') {
          throw pairInvalid('该登录请求已处理，请在电脑上重新生成二维码');
        }
        const passkeys = await listPasskeysByUser(tx, session.userId);
        if (passkeys.length === 0) throw pairStepUpRequired();

        const challengeId = newId();
        const challengeExpiresAt = new Date(now.getTime() + PAIR_CHALLENGE_TTL_MS);
        const options = await this.webAuthn.createAuthenticationOptions({
          rpId: this.relyingParty().rpId,
          challenge: challengeFromId(challengeId),
          allowCredentialIds: passkeys.map((passkey) => bufferToBase64Url(passkey.credential_id)),
        });
        await insertChallenge(tx, {
          id: challengeId,
          challengeHash: hashSecret(challengeFromId(challengeId)),
          purpose: 'device_approve',
          userId: session.userId,
          contextId: pair.id,
          expiresAt: challengeExpiresAt,
        });
        return {
          pairId: pair.id,
          userCode: pair.user_code,
          pcContext: parsePairPcContext(pair.pc_context),
          expiresAt: pair.expires_at.toISOString(),
          challengeId,
          options,
          challengeExpiresAt: challengeExpiresAt.toISOString(),
        };
      },
    );
  }

  /**
   * 手机批准：校验 UV 断言并置 approved（PC 仍需下一次轮询消费）。
   *
   * @param input pairId/secret/用户码/step-up 挑战与断言。
   * @param session 手机已登录会话。
   * @param meta 请求元信息（审计）。
   */
  async approvePairLogin(
    input: PairApproveRequest,
    session: AuthenticatedSession,
    meta: RequestMeta,
  ): Promise<{ status: 'approved'; userCode: string }> {
    const now = this.clock();
    const qrSecretHash = input.qrSecret === undefined ? null : hashSecret(input.qrSecret);
    const userCode = formatUserCode(input.userCode);
    const pairId = input.pairId;
    const outcome = await this.uow.runSystem(
      { requestId: meta.requestId ?? 'auth:pair:approve' },
      async (tx) => {
        // 扫码路径用 qrSecret + 用户码定位；用户码兜底路径只用 pairId + 用户码，
        // 批准凭据仍是 claim 签发的一次性 device_approve 挑战（绑 pairId + userId）。
        const pair =
          qrSecretHash === null
            ? await findPairByIdAndUserCode(tx, pairId, userCode, true)
            : await findPairForMobile(tx, pairId, qrSecretHash, userCode, true);
        if (pair === null) throw pairInvalid();
        if (pair.expires_at.getTime() <= now.getTime()) throw pairExpired();
        if (pair.status !== 'pending') throw domainConflict('该登录请求已处理');
        const challenge = await this.lockUsableChallenge(tx, input.challengeId, 'device_approve', now);
        if (challenge.context_id !== pair.id || challenge.user_id !== session.userId) {
          throw challengeInvalid('登录请求与验证挑战不匹配', 'purpose_mismatch', 'pair_context_mismatch');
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
        let verified: { newCounter: number };
        try {
          verified = await this.verifyAuthentication(input.credential, challenge.id, {
            id: credentialId,
            publicKey: passkey.public_key,
            counter: Number(passkey.counter),
            transports: passkey.transports,
          });
        } catch (error) {
          // 失败计数/审计必须在提交后写：若在同一事务抛错，UoW 回滚会把这些证据一起丢掉。
          return { kind: 'stepup_failed' as const, pairId: pair.id, error };
        }
        await updatePasskeyUsage(tx, passkey.id, verified.newCounter, now);
        await consumeChallenge(tx, challenge.id, now);
        const approved = await markPairApproved(tx, pair.id, session.userId, session.sessionId, now);
        if (!approved) {
          throw domainConflict('该登录请求已处理');
        }
        await insertAuditLog(
          tx,
          {
            familyId: session.familyId,
            actorUserId: session.userId,
            sessionId: session.sessionId,
            action: EVENTS.PAIR_APPROVED,
            entityType: 'auth_pair_request',
            entityId: pair.id,
            summary: { userCode: pair.user_code, requiresStepUp: true },
            requestId: meta.requestId,
            ip: meta.ip,
            userAgent: meta.userAgent,
          },
          now,
        );
        return { kind: 'approved' as const, userCode: pair.user_code };
      },
    );

    if (outcome.kind === 'stepup_failed') {
      await this.uow.runSystem(
        { requestId: meta.requestId ?? 'auth:pair:stepup-failed' },
        async (tx) => {
          const attempts = await incrementPairAttempts(tx, outcome.pairId);
          await insertAuditLog(
            tx,
            {
              familyId: session.familyId,
              actorUserId: session.userId,
              sessionId: session.sessionId,
              action: EVENTS.PAIR_STEPUP_FAILED,
              entityType: 'auth_pair_request',
              entityId: outcome.pairId,
              result: 'failure',
              summary: { attempts },
              requestId: meta.requestId,
              ip: meta.ip,
              userAgent: meta.userAgent,
            },
            now,
          );
        },
      );
      throw outcome.error;
    }
    return { status: 'approved', userCode: outcome.userCode };
  }

  /**
   * 手机拒绝本次登录（默认拒绝路径，允许重复调用）。
   *
   * @param input pairId/secret/用户码。
   * @param session 手机已登录会话。
   * @param meta 请求元信息（审计）。
   */
  async denyPairLogin(
    input: PairDenyRequest,
    session: AuthenticatedSession,
    meta: RequestMeta,
  ): Promise<void> {
    const now = this.clock();
    const qrSecretHash = input.qrSecret === undefined ? null : hashSecret(input.qrSecret);
    const userCode = formatUserCode(input.userCode);
    await this.uow.runSystem({ requestId: meta.requestId ?? 'auth:pair:deny' }, async (tx) => {
      const pair =
        qrSecretHash === null
          ? await findPairByIdAndUserCode(tx, input.pairId, userCode, true)
          : await findPairForMobile(tx, input.pairId, qrSecretHash, userCode, true);
      if (pair === null) throw pairInvalid();
      if (pair.status === 'denied') return;
      if (pair.status === 'expired' || pair.expires_at.getTime() <= now.getTime()) {
        throw pairExpired();
      }
      if (pair.status !== 'pending') throw pairInvalid('该登录请求已处理');
      const denied = await markPairDenied(tx, pair.id, now);
      if (!denied) throw domainConflict('该登录请求已处理');
      await insertAuditLog(
        tx,
        {
          familyId: session.familyId,
          actorUserId: session.userId,
          sessionId: session.sessionId,
          action: EVENTS.PAIR_DENIED,
          entityType: 'auth_pair_request',
          entityId: pair.id,
          summary: { userCode: pair.user_code },
          requestId: meta.requestId,
          ip: meta.ip,
          userAgent: meta.userAgent,
        },
        now,
      );
    });
  }

  /** PUBLIC_ORIGIN（构造 QR payload 用；服务启动时已校验必填）。 */
  private publicOrigin(): string {
    const origin = this.config.publicOrigin;
    if (origin === undefined) {
      throw new Error('扫码登录需要 PUBLIC_ORIGIN 配置');
    }
    return origin;
  }
}
