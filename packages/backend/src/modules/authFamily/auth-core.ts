import type { Config } from '../../config.js';
import type { SystemTx, UnitOfWork as UoW } from '../../db/uow.js';

import { challengeInvalid } from './errors.js';
import { AuthThrottle } from './auth-throttle.js';
import type { Queryable } from './repository.js';
import { insertSession, lockChallenge } from './repository.js';
import { newSessionDeviceLabel } from './device-label.js';
import {
  challengeFromId,
  generateToken,
  hashSecret,
  newId,
  sessionExpiresAt,
  STEP_UP_TTL_MS,
  type AuthenticatedSession,
  type RequestMeta,
} from './types.js';
import type { WebAuthnPort } from './web-authn.js';
import { classifyWebAuthnFailure } from './web-authn.js';

/**
 * 认证服务公共内核：配置/时钟/WebAuthn 端口与跨流程复用的私有能力。
 *
 * 职责：为 Passkey、密码、恢复码、邀请接受、会话与账号安全职责文件提供同一基类，
 * 由薄门面 `AuthService` 以 mixin 组合；同时持有数据库限流器与绝对过期封顶的会话签发能力。
 *
 * 边界：本文件不导出具体业务方法；不生成 HTTP 响应/Cookie 头（路由层负责）。
 */

/** 创建会话结果（token 只在 Set-Cookie 中使用，不进响应体）。 */
export interface CreatedSession {
  readonly sessionId: string;
  readonly userId: string;
  readonly token: string;
  readonly createdAt: Date;
  readonly expiresAt: Date;
}

/** 认证服务选项。 */
export interface AuthServiceOptions {
  readonly uow: UoW;
  readonly config: Config;
  readonly webAuthn: WebAuthnPort;
  readonly clock?: () => Date;
}

/** WebAuthn 依赖的 RP 信息（由 PUBLIC_ORIGIN 派生）。 */
interface RelyingParty {
  readonly rpId: string;
  readonly origin: string;
  readonly rpName: string;
}

/**
 * 认证服务内核基类。
 *
 * @remarks 子职责类只依赖本类的 `protected` 能力；门面负责组合，不重复实现。
 */
export class AuthServiceCore {
  /** 事务边界（认证发生在家庭成员上下文之前，使用系统作用域）。 */
  protected readonly uow: UoW;
  /** 部署配置（会话 TTL、能力开关、PUBLIC_ORIGIN）。 */
  protected readonly config: Config;
  /** WebAuthn 端口（测试可注入确定性实现）。 */
  protected readonly webAuthn: WebAuthnPort;
  /** 可注入时钟（挑战/会话过期与审计时间）。 */
  protected readonly clock: () => Date;
  /** 登录/恢复入口限流与临时锁定（数据库持久化，多实例一致）。 */
  protected readonly throttle: AuthThrottle;

  /**
   * @param options UoW、配置、WebAuthn 端口与时钟。
   */
  constructor(options: AuthServiceOptions) {
    this.uow = options.uow;
    this.config = options.config;
    this.webAuthn = options.webAuthn;
    this.clock = options.clock ?? (() => new Date());
    this.throttle = new AuthThrottle({ uow: options.uow, config: options.config, clock: this.clock });
  }

  /** 依赖 PUBLIC_ORIGIN 的 RP 信息；服务进程启动时已校验必填。 */
  protected relyingParty(): RelyingParty {
    const origin = this.config.publicOrigin;
    if (origin === undefined) {
      throw new Error('认证服务需要 PUBLIC_ORIGIN 配置');
    }
    return { rpId: new URL(origin).hostname, origin, rpName: '归位 GUIWEI' };
  }

  /** 只读查询执行器（连接池形状收敛为 QueryFn）。 */
  protected executor(): Queryable {
    return this.uow.pool as unknown as Queryable;
  }

  /** 签发会话（token 仅用于 Set-Cookie）。 */
  protected async createSession(
    tx: SystemTx,
    userId: string,
    activeFamilyId: string | null,
    meta: RequestMeta,
    now: Date,
    options: { authMethod?: string | null; deviceLabel?: string | null } = {},
  ): Promise<CreatedSession> {
    const token = generateToken();
    const expiresAt = sessionExpiresAt(
      now,
      this.config.session.ttlDays,
      this.config.session.absoluteDays,
    );
    const row = await insertSession(tx, {
      id: newId(),
      userId,
      tokenHash: hashSecret(token),
      activeFamilyId,
      userAgent: meta.userAgent ?? null,
      ip: meta.ip ?? null,
      createdAt: now,
      expiresAt,
      authMethod: options.authMethod ?? null,
      // 只写 UA 摘要（不保存原始 UA 作为设备标签）；历史会话的标签由展示层归一。
      deviceLabel: options.deviceLabel ?? newSessionDeviceLabel(meta.userAgent),
    });
    return { sessionId: row.id, userId, token, createdAt: row.created_at, expiresAt: row.expires_at };
  }

  /** 取未消费且未过期挑战并加锁；用途/过期不合法时抛 AUTH_CHALLENGE_INVALID。 */
  protected async lockUsableChallenge(
    tx: SystemTx,
    challengeId: string,
    purpose: 'register' | 'login' | 'recovery' | 'device_approve' | 'step_up' | 'passkey_add',
    now: Date,
  ): Promise<NonNullable<Awaited<ReturnType<typeof lockChallenge>>>> {
    // 非 UUID 的 challengeId 直接按无效挑战处理，避免数据库类型转换错误变成 500。
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu.test(challengeId)) {
      throw challengeInvalid('挑战无效或已过期，请重新开始', 'not_found', 'invalid_challenge_id');
    }
    const challenge = await lockChallenge(tx, challengeId);
    if (challenge === null) {
      throw challengeInvalid('挑战无效或已过期，请重新开始', 'not_found', 'challenge_not_found');
    }
    if (challenge.consumed_at !== null) {
      throw challengeInvalid('挑战无效或已过期，请重新开始', 'consumed', 'challenge_consumed');
    }
    if (challenge.expires_at.getTime() <= now.getTime()) {
      throw challengeInvalid('挑战无效或已过期，请重新开始', 'expired', 'challenge_expired');
    }
    if (challenge.purpose !== purpose) {
      throw challengeInvalid('挑战无效或已过期，请重新开始', 'purpose_mismatch', 'challenge_purpose_mismatch');
    }
    return challenge;
  }

  /** 校验注册凭据；底层错误按稳定原因分类后统一转挑战无效。 */
  protected async verifyRegistration(
    credential: Record<string, unknown>,
    challengeId: string,
  ): Promise<Awaited<ReturnType<WebAuthnPort['verifyRegistration']>>> {
    const relyingParty = this.relyingParty();
    try {
      return await this.webAuthn.verifyRegistration({
        credential,
        expectedChallenge: challengeFromId(challengeId),
        expectedOrigin: relyingParty.origin,
        expectedRpId: relyingParty.rpId,
      });
    } catch (error) {
      // diagnostic 只含原因枚举/错误类型，不含挑战、凭据或底层消息（消息里可能带挑战值）。
      throw challengeInvalid('注册凭据校验失败', 'verify_failed', classifyWebAuthnFailure(error));
    }
  }

  /** 校验登录断言；与注册同口径分类，避免把确定性失败伪装成过期。 */
  protected async verifyAuthentication(
    credential: Record<string, unknown>,
    challengeId: string,
    storedCredential: { id: string; publicKey: Buffer; counter: number; transports: string[] },
  ): Promise<Awaited<ReturnType<WebAuthnPort['verifyAuthentication']>>> {
    const relyingParty = this.relyingParty();
    try {
      return await this.webAuthn.verifyAuthentication({
        credential,
        expectedChallenge: challengeFromId(challengeId),
        expectedOrigin: relyingParty.origin,
        expectedRpId: relyingParty.rpId,
        storedCredential,
      });
    } catch (error) {
      throw challengeInvalid('凭据校验失败', 'verify_failed', classifyWebAuthnFailure(error));
    }
  }

  /**
   * 判断会话是否处于 step-up 有效期内（5 分钟窗口）。
   *
   * @param session 当前会话。
   * @param now 当前时间。
   * @returns 新鲜 Passkey step-up 返回 true；旧会话/密码重验过期为 false。
   */
  protected isStepUpFresh(session: AuthenticatedSession, now: Date): boolean {
    const at = session.stepUpAt;
    if (at === null || at === undefined) {
      return false;
    }
    const age = now.getTime() - at.getTime();
    return age >= 0 && age <= STEP_UP_TTL_MS;
  }

  /** 邀请状态：null=可用；否则为预览失败原因。 */
  protected invitationState(
    invitation: {
      expires_at: Date;
      revoked_at: Date | null;
      used_count: number;
      max_uses: number;
    },
    now: Date,
  ): 'expired' | 'exhausted' | 'revoked' | null {
    if (invitation.revoked_at !== null) {
      return 'revoked';
    }
    if (invitation.used_count >= invitation.max_uses) {
      return 'exhausted';
    }
    if (invitation.expires_at.getTime() <= now.getTime()) {
      return 'expired';
    }
    return null;
  }
}
