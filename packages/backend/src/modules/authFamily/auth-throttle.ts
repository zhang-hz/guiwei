import type { Config } from '../../config.js';
import type { SystemTx, UnitOfWork } from '../../db/uow.js';

import { rateLimited } from './errors.js';
import { EVENTS } from './events.js';
import {
  deleteAccountThrottle,
  deletePairThrottle,
  findActiveThrottle,
  insertThrottleIfAbsent,
  lockThrottleRow,
  sumAccountSources,
  updateThrottleRow,
  type ThrottleRow,
  type ThrottleScope,
} from './repository-throttle.js';
import { insertAuditLog } from './repository.js';
import type { Queryable } from './repository.js';
import { hashSecret, type RequestMeta } from './types.js';

/**
 * 认证限流与临时锁定（数据库持久化，多实例一致）。
 *
 * 职责：在密码登录、Passkey 认证、恢复码/重置入口执行「入口拒绝 → 失败计数 → 临时锁定 →
 * 冷却/成功清零」；按账号、来源 IP 与账号+IP 三个维度共享固定时间窗。
 *
 * 关键安全约束：
 * - 状态写 `auth_login_attempts`（数据库行锁），进程重启或多 API 实例不会绕过；
 * - 账号锁定必须同时满足失败阈值与「不同来源 IP 数下限」，单一 IP 只能触发账号+IP 锁定，
 *   不能无限造成账号锁定（防账号锁定 DoS）；客户端 IP 缺失时按同一占位来源计数；
 * - 锁定只保留有限时长（账号按 2 的幂递增并封顶），到期自动恢复；成功认证清账号与账号+IP 计数；
 * - 账号锁定只覆盖可猜测秘密入口（密码/邀请口令/恢复码等）。Passkey/step-up 断言在
 *   `includeAccount:false` 下只受 IP 与账号+IP 维度限制：密码失败锁定不得连带阻断不可爆破的
 *   Passkey 登录；读到账号锁定信号只用于审计（不拒绝请求）；
 * - 恢复码入口只受 IP/账号+IP 限制，不受密码锁定阻断，保证合法用户可用一次性恢复码恢复；
 * - 审计只写失败码、入口类型、锁定范围与建议等待秒数，不写登录标识、密码、恢复码或 IP 明文。
 *
 * 边界：不含 HTTP 响应/Cookie；不验证密码或 WebAuthn 凭证；不清理全表过期行（由 UoW 事务内
 * 清理触点或后续运维任务负责）。所有时间来自注入时钟，测试可确定性推进。
 */

/** 认证入口类型（审计与限流键共用）。 */
export type AuthFailureSurface =
  | 'password'
  | 'passkey'
  | 'recovery'
  | 'password_change'
  | 'recovery_codes'
  | 'step_up';

/** 入口检查参数。 */
export interface AuthThrottleCheck {
  /** 账号键：已解析用户用 `user:<id>`，未知登录标识用 `login:<规范化标识>`；缺省仅按 IP 限制。 */
  readonly accountKey?: string | undefined;
  /** 来源 IP（可缺失；缺失按 `unknown` 来源计数）。 */
  readonly ip?: string | undefined;
  /**
   * 是否检查（失败记录时也决定是否累计）账号维度锁定。
   *
   * 恢复码入口与 Passkey/step-up 断言传 false：账号锁定只覆盖可猜测秘密入口，避免密码失败
   * 连带阻断不可爆破的认证通道；IP 与账号+IP 维度始终生效。
   */
  readonly includeAccount?: boolean | undefined;
}

/** 失败记录参数。 */
export interface AuthThrottleFailure extends AuthThrottleCheck {
  /** 入口类型。 */
  readonly surface: AuthFailureSurface;
  /** 稳定失败码（不包含敏感值）。 */
  readonly failureCode: string;
  /** 请求元信息（IP/UA/requestId）。 */
  readonly meta: RequestMeta;
  /** 已解析的用户 id；未知账号为 null。 */
  readonly userId?: string | null;
}

/** 一次失败记录的判定结果（供调用方与测试观察）。 */
export interface AuthThrottleFailureResult {
  /** 本次新产生的锁定；未产生锁定时 null。 */
  readonly locked: {
    readonly scope: ThrottleScope;
    readonly retryAfterSeconds: number;
  } | null;
}

/** 限流键摘要集合。 */
interface ThrottleKeys {
  readonly accountKeyHash: Buffer | null;
  readonly accountHash: Buffer | null;
  readonly ipHash: Buffer;
  readonly pairKeyHash: Buffer | null;
}

/** 单维度检查结果。 */
interface LockDecision {
  readonly locked: boolean;
  readonly retryAfterSeconds: number;
}

/** 服务选项。 */
export interface AuthThrottleOptions {
  readonly uow: UnitOfWork;
  readonly config: Config;
  readonly clock?: () => Date;
}

/**
 * 账号锁定退避秒数：首次锁定为基础值，之后每次翻倍，封顶最大值。
 *
 * @param lockLevel 本次锁定序号（从 1 开始）。
 * @param baseSeconds 基础退避秒数（≥1）。
 * @param maxSeconds 退避上限秒数（≥base）。
 * @returns 退避秒数，范围 [base, max]。
 */
export function progressiveLockSeconds(
  lockLevel: number,
  baseSeconds: number,
  maxSeconds: number,
): number {
  const level = Math.max(1, Math.trunc(lockLevel));
  const raw = baseSeconds * 2 ** Math.min(level - 1, 30);
  return Math.min(maxSeconds, Math.max(baseSeconds, raw));
}

/** 账号锁定所需的最小不同来源 IP 数（配置下限 1；默认 2 用于防单 IP 锁定 DoS）。 */
export function requiredAccountSources(config: Config): number {
  return Math.max(1, Math.trunc(config.authSecurity.accountDistinctIpMin));
}

/** 把账号键规范化为稳定的限流键；登录标识大小写不敏感（与 citext 登录标识一致）。 */
export function normalizeAccountKey(accountKey: string): string {
  return `account:${accountKey.trim().toLowerCase()}`;
}

/** 已解析用户的账号键。 */
export function accountKeyForUser(userId: string): string {
  return `user:${userId.toLowerCase()}`;
}

/** 未知登录标识的账号键。 */
export function accountKeyForLoginId(loginId: string): string {
  return `login:${loginId.trim().toLowerCase()}`;
}

/**
 * 判断领域错误码是否属于「认证失败」并应计入限流。
 *
 * @param code 稳定错误码。
 * @returns 属于可计数失败时 true；限流/内部错误不计入，避免自我放大。
 */
export function isCountableAuthFailure(code: string): boolean {
  return code === 'INVALID_CREDENTIALS' || code === 'AUTH_CHALLENGE_INVALID' || code === 'RECOVERY_CODE_INVALID';
}

/** 认证限流服务。 */
export class AuthThrottle {
  private readonly uow: UnitOfWork;
  private readonly config: Config;
  private readonly clock: () => Date;

  /**
   * @param options UoW、部署配置与可注入时钟。
   */
  constructor(options: AuthThrottleOptions) {
    this.uow = options.uow;
    this.config = options.config;
    this.clock = options.clock ?? (() => new Date());
  }

  /**
   * 入口检查：已锁定则抛出 429 `RATE_LIMITED`（带 `retryAfter`）。
   *
   * @param input 账号/IP 键与是否检查账号锁定。
   * @throws {@link import('./errors.js').AuthFamilyError} 命中任一维度锁定时。
   */
  async assertAllowed(input: AuthThrottleCheck): Promise<void> {
    const keys = this.keysFor(input);
    await this.assertAllowedOn(this.uow.pool as unknown as Queryable, keys, input.includeAccount !== false);
  }

  /**
   * 在已存在事务内执行入口检查（Passkey finish 解析出用户后补查账号维度）。
   *
   * @param tx 系统事务。
   * @param input 账号/IP 键与是否检查账号锁定。
   * @throws {@link import('./errors.js').AuthFamilyError} 命中锁定时。
   */
  async assertAllowedIn(tx: SystemTx, input: AuthThrottleCheck): Promise<void> {
    const keys = this.keysFor(input);
    await this.assertAllowedOn(tx, keys, input.includeAccount !== false);
  }

  /**
   * 只读查询账号维度的剩余锁定秒数（不拒绝请求）。
   *
   * @param db SQL 执行器（连接池或系统事务）。
   * @param input 账号键；缺省时返回 0。
   * @returns 剩余锁定秒数；未锁定、行不存在或键缺失时返回 0。
   * @remarks 供 Passkey/step-up 在跳过账号锁定后，把「密码/恢复码锁定仍生效」作为风险信号
   * 写入审计与日志，而不是把锁定变成请求拒绝。
   */
  async accountLockRetryAfter(
    db: Queryable,
    input: Pick<AuthThrottleCheck, 'accountKey'>,
  ): Promise<number> {
    if (input.accountKey === undefined) {
      return 0;
    }
    const { accountKeyHash } = this.keysFor({ accountKey: input.accountKey });
    if (accountKeyHash === null) {
      return 0;
    }
    const now = this.clock();
    const row = await findActiveThrottle(db, 'account', accountKeyHash, now);
    return retryAfterSecondsFor(row, now);
  }

  /**
   * 记录一次认证失败、更新各维度计数与锁定，并写脱敏审计。
   *
   * @param input 入口、账号/IP 键、失败码、请求元信息与用户 id；`includeAccount:false` 时只累计
   * IP 与账号+IP 维度，不累计账号维度（Passkey/step-up 等不可爆破入口）。
   * @returns 本次新产生的锁定（未产生时为 null）；调用方仍应按原错误拒绝请求。
   */
  async recordFailure(input: AuthThrottleFailure): Promise<AuthThrottleFailureResult> {
    const keys = this.keysFor(input);
    const now = this.clock();
    const windowMs = this.config.authSecurity.throttleWindowSeconds * 1_000;
    const windowEnd = new Date(now.getTime() + windowMs);
    const { lockBaseSeconds, lockMaxSeconds, ipFailureLimit, pairFailureLimit } = this.config.authSecurity;
    const pairLockSeconds = progressiveLockSeconds(1, lockBaseSeconds, lockMaxSeconds);
    const ipLockSeconds = progressiveLockSeconds(2, lockBaseSeconds, lockMaxSeconds);

    return this.uow.runSystem(
      { requestId: input.meta.requestId ?? 'auth:throttle:failure' },
      async (tx) => {
        let locked: AuthThrottleFailureResult['locked'] = null;
        if (keys.ipHash !== null) {
          const outcome = await this.bumpCounter(
            tx,
            'ip',
            keys.ipHash,
            null,
            keys.ipHash,
            now,
            windowEnd,
            ipFailureLimit,
            ipLockSeconds,
          );
          if (outcome.lockedNow) {
            locked = { scope: 'ip', retryAfterSeconds: ipLockSeconds };
          }
        }
        if (keys.pairKeyHash !== null && keys.accountHash !== null && keys.ipHash !== null) {
          const outcome = await this.bumpCounter(
            tx,
            'account_ip',
            keys.pairKeyHash,
            keys.accountHash,
            keys.ipHash,
            now,
            windowEnd,
            pairFailureLimit,
            pairLockSeconds,
          );
          if (outcome.lockedNow && locked === null) {
            locked = { scope: 'account_ip', retryAfterSeconds: pairLockSeconds };
          }
        }
        if (
          input.includeAccount !== false &&
          keys.accountKeyHash !== null &&
          keys.accountHash !== null
        ) {
          const sourceSummary = await sumAccountSources(tx, keys.accountHash, now);
          const shouldLock =
            sourceSummary.failures >= this.config.authSecurity.accountFailureLimit &&
            sourceSummary.sources >= requiredAccountSources(this.config);
          if (shouldLock) {
            const outcome = await this.bumpAccount(
              tx,
              keys.accountKeyHash,
              keys.accountHash,
              now,
              windowEnd,
              sourceSummary.failures,
            );
            if (outcome.lockedNow) {
              locked = { scope: 'account', retryAfterSeconds: outcome.retryAfterSeconds };
            }
          }
        }

        await insertAuditLog(
          tx,
          {
            familyId: null,
            actorUserId: input.userId ?? null,
            sessionId: null,
            action: EVENTS.LOGIN_FAILED,
            entityType: input.userId === null || input.userId === undefined ? 'login' : 'user',
            entityId: input.userId ?? null,
            result: 'failure',
            failureCode: input.failureCode,
            summary: {
              surface: input.surface,
              accountKnown: (input.userId ?? null) !== null,
            },
            requestId: input.meta.requestId,
            ip: input.meta.ip,
            userAgent: input.meta.userAgent,
          },
          now,
        );
        if (locked !== null) {
          await insertAuditLog(
            tx,
            {
              familyId: null,
              actorUserId: input.userId ?? null,
              sessionId: null,
              action: EVENTS.LOGIN_LOCKED,
              entityType: input.userId === null || input.userId === undefined ? 'login' : 'user',
              entityId: input.userId ?? null,
              result: 'failure',
              failureCode: 'RATE_LIMITED',
              summary: {
                surface: input.surface,
                lockScope: locked.scope,
                retryAfterSeconds: locked.retryAfterSeconds,
              },
              requestId: input.meta.requestId,
              ip: input.meta.ip,
              userAgent: input.meta.userAgent,
            },
            now,
          );
        }
        return { locked };
      },
    );
  }

  /**
   * 成功认证后清除账号与账号+IP 计数（不清理 IP 维度，避免用自有账号重置整个来源的限制）。
   *
   * @param tx 当前系统事务。
   * @param input 账号/IP 键。
   */
  async clearInTx(tx: SystemTx, input: AuthThrottleCheck): Promise<void> {
    const keys = this.keysFor(input);
    if (keys.accountKeyHash !== null && keys.accountHash !== null) {
      await deleteAccountThrottle(tx, keys.accountHash, keys.accountKeyHash);
      return;
    }
    if (keys.pairKeyHash !== null) {
      await deletePairThrottle(tx, keys.pairKeyHash);
    }
  }

  /** 组装键摘要；账号键与 IP 都缺失时仍返回 IP 占位键，保证入口总有限流。 */
  private keysFor(input: AuthThrottleCheck): ThrottleKeys {
    const accountKey = input.accountKey === undefined ? null : normalizeAccountKey(input.accountKey);
    const ipKey = `ip:${(input.ip ?? '').trim().toLowerCase() || 'unknown'}`;
    const accountKeyHash = accountKey === null ? null : hashSecret(accountKey);
    const accountHash = accountKey === null ? null : hashSecret(`account-hash:${accountKey}`);
    const ipHash = hashSecret(ipKey);
    const pairKeyHash =
      accountKey === null ? null : hashSecret(`${accountKey}\u0000${ipKey}`);
    return { accountKeyHash, accountHash, ipHash, pairKeyHash };
  }

  /** 检查三个维度是否仍在锁定期。 */
  private async assertAllowedOn(
    db: Queryable,
    keys: ThrottleKeys,
    includeAccount: boolean,
  ): Promise<void> {
    const now = this.clock();
    const ipDecision = await this.lockDecision(db, 'ip', keys.ipHash, now);
    if (ipDecision.locked) {
      throw rateLimited(ipDecision.retryAfterSeconds);
    }
    if (keys.pairKeyHash !== null) {
      const pairDecision = await this.lockDecision(db, 'account_ip', keys.pairKeyHash, now);
      if (pairDecision.locked) {
        throw rateLimited(pairDecision.retryAfterSeconds);
      }
    }
    if (includeAccount && keys.accountKeyHash !== null) {
      const accountDecision = await this.lockDecision(db, 'account', keys.accountKeyHash, now);
      if (accountDecision.locked) {
        throw rateLimited(accountDecision.retryAfterSeconds);
      }
    }
  }

  /** 读取一行的锁定状态并换算建议等待秒数。 */
  private async lockDecision(
    db: Queryable,
    scope: ThrottleScope,
    keyHash: Buffer,
    now: Date,
  ): Promise<LockDecision> {
    const row = await findActiveThrottle(db, scope, keyHash, now);
    const retryAfterSeconds = retryAfterSecondsFor(row, now);
    return retryAfterSeconds === 0
      ? { locked: false, retryAfterSeconds: 0 }
      : { locked: true, retryAfterSeconds };
  }

  /** 递增固定窗口计数并在达到阈值时加锁（IP 与账号+IP 维度）。 */
  private async bumpCounter(
    tx: SystemTx,
    scope: ThrottleScope,
    keyHash: Buffer,
    accountHash: Buffer | null,
    ipHash: Buffer | null,
    now: Date,
    windowEnd: Date,
    threshold: number,
    lockSeconds: number,
  ): Promise<{ lockedNow: boolean }> {
    await insertThrottleIfAbsent(tx, {
      scope,
      keyHash,
      accountHash,
      ipHash,
      windowExpiresAt: windowEnd,
      now,
    });
    const row = await lockThrottleRow(tx, scope, keyHash);
    if (row === null) {
      throw new Error('限流计数行加锁失败：行不存在');
    }
    const expired = row.window_expires_at.getTime() <= now.getTime();
    const failureCount = (expired ? 0 : row.failure_count) + 1;
    const activeLock = row.locked_until !== null && row.locked_until.getTime() > now.getTime();
    const lockedNow = !activeLock && failureCount >= threshold;
    const lockedUntil = activeLock
      ? row.locked_until
      : lockedNow
        ? new Date(now.getTime() + lockSeconds * 1_000)
        : null;
    await updateThrottleRow(tx, {
      scope,
      keyHash,
      failureCount,
      windowExpiresAt: expired ? windowEnd : row.window_expires_at,
      lockedUntil,
      lockLevel: activeLock ? row.lock_level : lockedNow ? row.lock_level + 1 : expired ? 0 : row.lock_level,
      now,
    });
    return { lockedNow };
  }

  /** 更新账号维度聚合计数并在达到阈值时按 2 的幂退避锁定。 */
  private async bumpAccount(
    tx: SystemTx,
    accountKeyHash: Buffer,
    accountHash: Buffer,
    now: Date,
    windowEnd: Date,
    failureCount: number,
  ): Promise<{ lockedNow: boolean; retryAfterSeconds: number }> {
    await insertThrottleIfAbsent(tx, {
      scope: 'account',
      keyHash: accountKeyHash,
      accountHash,
      ipHash: null,
      windowExpiresAt: windowEnd,
      now,
    });
    const row = await lockThrottleRow(tx, 'account', accountKeyHash);
    if (row === null) {
      throw new Error('账号限流计数行加锁失败：行不存在');
    }
    const expired = row.window_expires_at.getTime() <= now.getTime();
    const activeLock = row.locked_until !== null && row.locked_until.getTime() > now.getTime();
    const previousLevel = expired ? 0 : row.lock_level;
    const lockedNow = !activeLock;
    const nextLevel = previousLevel + 1;
    const retryAfterSeconds = progressiveLockSeconds(
      nextLevel,
      this.config.authSecurity.lockBaseSeconds,
      this.config.authSecurity.lockMaxSeconds,
    );
    const lockedUntil = activeLock
      ? row.locked_until
      : lockedNow
        ? new Date(now.getTime() + retryAfterSeconds * 1_000)
        : null;
    await updateThrottleRow(tx, {
      scope: 'account',
      keyHash: accountKeyHash,
      failureCount,
      windowExpiresAt: expired ? windowEnd : row.window_expires_at,
      lockedUntil,
      lockLevel: activeLock ? row.lock_level : lockedNow ? nextLevel : previousLevel,
      now,
    });
    return {
      lockedNow,
      retryAfterSeconds: activeLock && row.locked_until !== null
        ? Math.max(1, Math.ceil((row.locked_until.getTime() - now.getTime()) / 1_000))
        : retryAfterSeconds,
    };
  }
}

/** 读取锁定剩余秒数；行缺失/锁已到期返回 0。 */
function retryAfterSecondsFor(row: ThrottleRow | null, now: Date): number {
  if (row === null || row.locked_until === null) {
    return 0;
  }
  const remainingMs = row.locked_until.getTime() - now.getTime();
  return remainingMs <= 0 ? 0 : Math.max(1, Math.ceil(remainingMs / 1_000));
}
