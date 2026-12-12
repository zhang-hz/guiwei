import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';

import { hash as argon2Hash } from '@node-rs/argon2';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { loadConfig, type Config } from '../../src/config.js';
import { createUnitOfWork } from '../../src/db/uow.js';
import type { UnitOfWork } from '../../src/db/uow.js';
import type { Pool } from '../../src/db/pool.js';
import {
  accountKeyForLoginId,
  accountKeyForUser,
  normalizeAccountKey,
} from '../../src/modules/authFamily/auth-throttle.js';
import { AuthService, type CreatedSession } from '../../src/modules/authFamily/auth-service.js';
import { FamilyService } from '../../src/modules/authFamily/family-service.js';
import { createSessionAuthResolver } from '../../src/modules/authFamily/session-resolver.js';
import { PASSWORD_HASH_OPTIONS } from '../../src/modules/authFamily/support.js';
import {
  buildClearSessionCookie,
  buildSessionCookie,
  generateToken,
  hashSecret,
  sessionExpiresAt,
  SESSION_COOKIE_NAME,
  type AuthenticatedSession,
} from '../../src/modules/authFamily/types.js';
import type { WebAuthnPort } from '../../src/modules/authFamily/web-authn.js';
import { closeTestPool, prepareMigratedDatabase } from '../support/database-fixture.js';

/**
 * S4-01/S4-02 安全回归：登录限流与临时锁定、会话闲置/绝对过期与撤权。
 *
 * 链路：真实 PostgreSQL（集成 profile 的一次性库）+ 服务层直接调用 + 数据库会话解析器；
 * WebAuthn 使用确定性端口，不依赖真实认证器。测试使用可注入时钟推进锁定窗口/会话生命周期。
 *
 * 覆盖：
 * - 密码登录在账号、账号+IP、IP 三个维度超限拒绝并返回 `RATE_LIMITED`/`retryAfter`；
 * - 单一 IP 不能锁定账号（防 DoS）、不同账号/IP 隔离、窗口过期与成功清零；
 * - Passkey 与恢复码入口失败计数；恢复码作为密码锁定后的自助恢复路径；
 * - 失败/锁定审计存在且 summary 不含密码或恢复码；
 * - 会话闲置过期、绝对过期、角色变更/移除成员/密码/Passkey/恢复码变更吊销、登出全部、
 *   Cookie 安全属性（HTTPS 默认与 HTTP 本机开发模式）。
 *
 * 边界：不测试 HTTP 状态码映射（由 routes 测试覆盖）；不访问外部网络/生产。
 */

/** 固定测试时钟（可变，模拟窗口与会话时间推进）。 */
let clockNow = new Date('2026-11-09T00:00:00.000Z');
let pool: Pool;
let uow: UnitOfWork;
let config: Config;
let auth: AuthService;
let familyService: FamilyService;
let resolver: ReturnType<typeof createSessionAuthResolver>;
let bootstrap: {
  familyId: string;
  ownerUserId: string;
  ownerLoginId: string;
  ownerPassword: string;
};

const OWNER_LOGIN = 'owner-login';
const OWNER_PASSWORD = 'OwnerPass-12345';

/** 确定性 WebAuthn 端口：每次注册生成唯一凭证，断言校验恒成功。 */
function createFakeWebAuthn(): WebAuthnPort {
  let counter = 0;
  return {
    async createRegistrationOptions() {
      return { challenge: 'fake' };
    },
    async verifyRegistration() {
      counter += 1;
      return {
        credentialId: Buffer.from(`credential-${counter}`),
        publicKey: Buffer.from('public-key'),
        counter: 0,
        transports: ['internal'],
        backupEligible: true,
        backupState: true,
        deviceName: 'test',
      };
    },
    async createAuthenticationOptions() {
      return { challenge: 'fake' };
    },
    async verifyAuthentication() {
      return { newCounter: 1, userVerified: true };
    },
  };
}

/** 构造请求元信息；IP 使用文档保留网段。 */
function meta(ip: string): { ip: string; userAgent: string; requestId: string } {
  return { ip, userAgent: 'security-test', requestId: randomUUID() };
}

/** 时钟推进（毫秒）。 */
function advance(ms: number): void {
  clockNow = new Date(clockNow.getTime() + ms);
}

/** 重置到测试基准时间。 */
function resetClock(): void {
  clockNow = new Date('2026-11-09T00:00:00.000Z');
}

/** 写入/覆盖 Argon2id 密码。 */
async function setPassword(userId: string, password: string): Promise<void> {
  await pool.query(
    `INSERT INTO password_credentials (user_id, password_hash, params_version)
     VALUES ($1, $2, 1)
     ON CONFLICT (user_id) DO UPDATE SET password_hash = EXCLUDED.password_hash`,
    [userId, await argon2Hash(password, PASSWORD_HASH_OPTIONS)],
  );
}

/** 使用密码登录并解析出认证会话（测试辅助）。 */
async function passwordSession(
  loginId: string,
  password: string,
  ip: string,
): Promise<{ created: CreatedSession; session: AuthenticatedSession }> {
  const created = await auth.passwordLogin({ loginId, password }, meta(ip));
  const session = await resolver.resolve({ cookieHeader: `${SESSION_COOKIE_NAME}=${created.session.token}` });
  return { created: created.session, session: session! };
}

/** owner 的新会话（避免长时钟推进使 beforeAll 的会话过期）。 */
async function ownerSession(): Promise<AuthenticatedSession> {
  const result = await passwordSession(OWNER_LOGIN, OWNER_PASSWORD, '198.51.100.10');
  return result.session;
}

/** 通过邀请加入家庭（返回新用户会话与明文恢复码）。 */
async function joinAs(
  role: 'editor' | 'viewer',
  loginId: string,
  displayName: string,
): Promise<{ session: CreatedSession; auth: AuthenticatedSession; recoveryCodes: string[]; userId: string }> {
  const owner = await ownerSession();
  const invitation = (await familyService.createInvitation(
    owner,
    { role, ttlDays: 7, maxUses: 1 },
    meta('198.51.100.11'),
  )) as { token: string };
  const begin = await auth.beginRegistration({ inviteToken: invitation.token });
  const accepted = await auth.acceptInvitation(
    invitation.token,
    {
      displayName,
      loginId,
      password: 'InvitedPass-12345',
      challengeId: begin.challengeId,
      credential: { id: 'x' },
    },
    meta('198.51.100.12'),
  );
  const session = await resolver.resolve({
    cookieHeader: `${SESSION_COOKIE_NAME}=${accepted.session.token}`,
  });
  return {
    session: accepted.session,
    auth: session!,
    recoveryCodes: accepted.recoveryCodes ?? [],
    userId: accepted.session.userId,
  };
}

/** 插入一个额外会话并返回其 token。 */
async function insertExtraSession(userId: string, familyId: string): Promise<string> {
  const token = generateToken();
  const now = clockNow;
  await pool.query(
    `INSERT INTO sessions
       (id, user_id, token_hash, active_family_id, user_agent, created_at, last_seen_at, expires_at)
     VALUES ($1, $2, $3, $4, 'extra-device', $5, $5, $6)`,
    [
      randomUUID(),
      userId,
      hashSecret(token),
      familyId,
      now,
      sessionExpiresAt(now, config.session.ttlDays, config.session.absoluteDays),
    ],
  );
  return token;
}

/** 断言 token 已被解析器拒绝为 SESSION_REVOKED。 */
async function expectRevoked(token: string): Promise<void> {
  await expect(
    resolver.resolve({ cookieHeader: `${SESSION_COOKIE_NAME}=${token}` }),
  ).rejects.toMatchObject({ code: 'SESSION_REVOKED', statusCode: 401 });
}

/** 断言 token 不可再解析（已轮换时查无行返回 null；已吊销时抛 401）。 */
async function expectInvalid(token: string): Promise<void> {
  try {
    const session = await resolver.resolve({ cookieHeader: `${SESSION_COOKIE_NAME}=${token}` });
    expect(session).toBeNull();
  } catch (error) {
    expect(error).toMatchObject({ code: 'SESSION_REVOKED', statusCode: 401 });
  }
}

/** 断言认证入口返回 429 RATE_LIMITED 且带 retryAfter。 */
async function expectRateLimited(promise: Promise<unknown>): Promise<{ retryAfter: number }> {
  try {
    await promise;
    throw new Error('期望被限流，但调用成功');
  } catch (error) {
    const candidate = error as { code?: string; extension?: { retryAfter?: number } };
    expect(candidate.code).toBe('RATE_LIMITED');
    const retryAfter = candidate.extension?.retryAfter;
    expect(typeof retryAfter).toBe('number');
    expect(retryAfter).toBeGreaterThan(0);
    return { retryAfter: retryAfter! };
  }
}

/** 查询密码登录失败的审计数量。 */
async function countAudit(action: string, userId?: string): Promise<number> {
  const result = userId === undefined
    ? await pool.query<{ count: string }>('SELECT count(*)::text AS count FROM audit_logs WHERE action = $1', [action])
    : await pool.query<{ count: string }>(
        'SELECT count(*)::text AS count FROM audit_logs WHERE action = $1 AND actor_user_id = $2',
        [action, userId],
      );
  return Number(result.rows[0]?.count ?? 0);
}

beforeAll(async () => {
  pool = await prepareMigratedDatabase();
  uow = createUnitOfWork({ pool });
  config = loadConfig(
    {
      NODE_ENV: 'test',
      DATABASE_URL: 'postgresql://placeholder@127.0.0.1:5432/guiwei_test',
      PUBLIC_ORIGIN: 'https://guiwei.test',
      AI_ENABLED: 'false',
      MEDIA_ROOT: tmpdir(),
      SESSION_TTL_DAYS: '2',
      SESSION_ABSOLUTE_DAYS: '30',
      AUTH_THROTTLE_WINDOW_SECONDS: '60',
      AUTH_ACCOUNT_FAILURE_LIMIT: '4',
      AUTH_ACCOUNT_DISTINCT_IP_MIN: '2',
      AUTH_PAIR_FAILURE_LIMIT: '2',
      AUTH_IP_FAILURE_LIMIT: '3',
      AUTH_LOCK_BASE_SECONDS: '1',
      AUTH_LOCK_MAX_SECONDS: '60',
    } as NodeJS.ProcessEnv,
    'api',
  );
  auth = new AuthService({ uow, config, webAuthn: createFakeWebAuthn(), clock: () => clockNow });
  familyService = new FamilyService({ uow, clock: () => clockNow });
  resolver = createSessionAuthResolver({ pool, uow, config, clock: () => clockNow });

  const begin = await auth.beginRegistration({ displayName: 'Owner One' });
  const registered = await auth.finishRegistration(
    {
      challengeId: begin.challengeId,
      credential: { id: 'x' },
      displayName: 'Owner One',
      loginId: OWNER_LOGIN,
      password: 'OwnerPass-12345',
    },
    meta('198.51.100.1'),
  );
  const family = (await familyService.createFamily(
    {
      sessionId: registered.session.sessionId,
      userId: registered.session.userId,
      familyId: null,
      memberId: null,
      role: null,
    },
    { name: '测试家庭', timezone: 'Asia/Shanghai' },
    meta('198.51.100.1'),
  )) as { family: { id: string } };
  await setPassword(registered.session.userId, OWNER_PASSWORD);
  bootstrap = {
    familyId: family.family.id,
    ownerUserId: registered.session.userId,
    ownerLoginId: OWNER_LOGIN,
    ownerPassword: OWNER_PASSWORD,
  };
});

afterAll(async () => {
  await closeTestPool(pool);
});

describe('S4-01 登录限流与临时锁定', () => {
  it('密码登录：账号+IP 与账号维度超限锁定，冷却后可用正确密码恢复并清零', async () => {
    resetClock();
    const user = await joinAs('viewer', 'lock-user', '锁定用户');
    await setPassword(user.userId, 'CorrectPass-12345');

    // 每个来源先打到账号+IP 阈值（2 次）；单一来源不足以锁定账号。
    for (const ip of ['203.0.113.1', '203.0.113.2']) {
      await expect(
        auth.passwordLogin({ loginId: 'lock-user', password: 'wrong-password' }, meta(ip)),
      ).rejects.toMatchObject({ code: 'INVALID_CREDENTIALS' });
      await expect(
        auth.passwordLogin({ loginId: 'lock-user', password: 'wrong-password' }, meta(ip)),
      ).rejects.toMatchObject({ code: 'INVALID_CREDENTIALS' });
    }
    // 第二来源的第二次失败使账号失败数达到 4、来源数达到 2 → 账号锁定。
    const blocked = await expectRateLimited(
      auth.passwordLogin({ loginId: 'lock-user', password: 'CorrectPass-12345' }, meta('203.0.113.3')),
    );
    expect(blocked.retryAfter).toBeGreaterThanOrEqual(1);

    const accountHash = hashSecret(normalizeAccountKey(accountKeyForUser(user.userId)));
    const accountRow = await pool.query<{ locked_until: Date | null; lock_level: number }>(
      'SELECT locked_until, lock_level FROM auth_login_attempts WHERE scope = $1 AND key_hash = $2',
      ['account', accountHash],
    );
    expect(accountRow.rows[0]?.lock_level).toBe(1);
    expect(accountRow.rows[0]?.locked_until).not.toBeNull();
    expect(await countAudit('auth.login.failed', user.userId)).toBeGreaterThanOrEqual(4);
    expect(await countAudit('auth.login.locked', user.userId)).toBeGreaterThanOrEqual(1);

    // 冷却到期后正确密码恢复；成功清账号与账号+IP 计数。
    advance(2_000);
    const recovered = await passwordSession('lock-user', 'CorrectPass-12345', '203.0.113.3');
    expect(recovered.session.userId).toBe(user.userId);
    const cleared = await pool.query('SELECT 1 FROM auth_login_attempts WHERE scope = $1 AND key_hash = $2', [
      'account',
      accountHash,
    ]);
    expect(cleared.rowCount).toBe(0);

    // 清零后单次失败仍返回 401，不因旧计数直接 429。
    await expect(
      auth.passwordLogin({ loginId: 'lock-user', password: 'wrong-password' }, meta('203.0.113.4')),
    ).rejects.toMatchObject({ code: 'INVALID_CREDENTIALS' });
  });

  it('单一 IP 只能锁定账号+IP，不能锁定账号（防账号锁定 DoS）', async () => {
    resetClock();
    const user = await joinAs('viewer', 'dos-user', '防锁定用户');
    await setPassword(user.userId, 'CorrectPass-12345');
    for (let index = 0; index < 2; index += 1) {
      await expect(
        auth.passwordLogin({ loginId: 'dos-user', password: 'wrong-password' }, meta('203.0.113.10')),
      ).rejects.toMatchObject({ code: 'INVALID_CREDENTIALS' });
    }
    await expectRateLimited(
      auth.passwordLogin({ loginId: 'dos-user', password: 'CorrectPass-12345' }, meta('203.0.113.10')),
    );
    const accountHash = hashSecret(normalizeAccountKey(accountKeyForUser(user.userId)));
    const accountRow = await pool.query('SELECT 1 FROM auth_login_attempts WHERE scope = $1 AND key_hash = $2', [
      'account',
      accountHash,
    ]);
    expect(accountRow.rowCount).toBe(0);

    // 另一来源可正常登录，证明账号未被单 IP 锁定。
    const recovered = await passwordSession('dos-user', 'CorrectPass-12345', '203.0.113.11');
    expect(recovered.session.userId).toBe(user.userId);
  });

  it('IP 维度：横向尝试多个账号后该来源被临时拒绝，其他来源不受影响', async () => {
    resetClock();
    const a = await joinAs('viewer', 'ip-user-a', 'IP A');
    await joinAs('viewer', 'ip-user-b', 'IP B');
    await joinAs('viewer', 'ip-user-c', 'IP C');
    await setPassword(a.userId, 'CorrectPass-12345');
    for (const loginId of ['ip-user-a', 'ip-user-b', 'ip-user-c']) {
      await expect(
        auth.passwordLogin({ loginId, password: 'wrong-password' }, meta('203.0.113.20')),
      ).rejects.toMatchObject({ code: 'INVALID_CREDENTIALS' });
    }
    await expectRateLimited(
      auth.passwordLogin({ loginId: 'ip-user-a', password: 'CorrectPass-12345' }, meta('203.0.113.20')),
    );
    const other = await passwordSession('ip-user-a', 'CorrectPass-12345', '203.0.113.21');
    expect(other.session.userId).toBe(a.userId);
  });

  it('Passkey 认证失败按 IP 计数，超限后 429；审计记录 surface=passkey', async () => {
    resetClock();
    for (let index = 0; index < 3; index += 1) {
      await expect(
        auth.finishPasskeyLogin({ challengeId: 'invalid-challenge-id', credential: {} }, meta('203.0.113.30')),
      ).rejects.toMatchObject({ code: 'AUTH_CHALLENGE_INVALID' });
    }
    await expectRateLimited(
      auth.finishPasskeyLogin({ challengeId: 'invalid-challenge-id', credential: {} }, meta('203.0.113.30')),
    );
    const audit = await pool.query<{ count: string }>(
      "SELECT count(*)::text AS count FROM audit_logs WHERE action = 'auth.login.failed' AND summary->>'surface' = 'passkey'",
    );
    expect(Number(audit.rows[0]?.count)).toBeGreaterThanOrEqual(3);
  });

  it('恢复码：错误码限流；账号密码锁定后有效恢复码仍可恢复并吊销旧会话', async () => {
    resetClock();
    const user = await joinAs('viewer', 'recovery-lock-user', '恢复锁定用户');
    await setPassword(user.userId, 'CorrectPass-12345');
    const oldSessionToken = await insertExtraSession(user.userId, bootstrap.familyId);

    // 两个来源各 2 次密码失败 → 账号锁定。
    for (const ip of ['203.0.113.40', '203.0.113.41']) {
      for (let index = 0; index < 2; index += 1) {
        await expect(
          auth.passwordLogin({ loginId: 'recovery-lock-user', password: 'wrong-password' }, meta(ip)),
        ).rejects.toMatchObject({ code: 'INVALID_CREDENTIALS' });
      }
    }
    await expectRateLimited(
      auth.passwordLogin({ loginId: 'recovery-lock-user', password: 'CorrectPass-12345' }, meta('203.0.113.42')),
    );

    // 直接确认账号锁仍有效（避免依赖毫秒级计时）。
    const accountHash = hashSecret(normalizeAccountKey(accountKeyForUser(user.userId)));
    await pool.query(
      `UPDATE auth_login_attempts SET locked_until = $2
        WHERE scope = 'account' AND key_hash = $1`,
      [accountHash, new Date(clockNow.getTime() + 10 * 60 * 1000)],
    );
    const stillBlocked = await expectRateLimited(
      auth.passwordLogin({ loginId: 'recovery-lock-user', password: 'CorrectPass-12345' }, meta('203.0.113.42')),
    );
    expect(stillBlocked.retryAfter).toBeGreaterThan(1);

    // 错误恢复码在账号+IP 维度超限后拒绝。
    for (let index = 0; index < 2; index += 1) {
      await expect(
        auth.changeByRecovery(
          { loginId: 'recovery-lock-user', recoveryCode: 'WRONG-CODE-0000', newPassword: 'NewPass-123456' },
          meta('203.0.113.43'),
        ),
      ).rejects.toMatchObject({ code: 'RECOVERY_CODE_INVALID' });
    }
    await expectRateLimited(
      auth.changeByRecovery(
        { loginId: 'recovery-lock-user', recoveryCode: 'WRONG-CODE-0000', newPassword: 'NewPass-123456' },
        meta('203.0.113.43'),
      ),
    );

    // 有效恢复码不受账号密码锁定阻断（仍受 IP/账号+IP 限制）；成功后吊销旧会话。
    const changed = await auth.changeByRecovery(
      {
        loginId: 'recovery-lock-user',
        recoveryCode: user.recoveryCodes[0]!,
        newPassword: 'RecoveredPass-12345',
      },
      meta('203.0.113.44'),
    );
    await expectRevoked(oldSessionToken);
    const recovered = await resolver.resolve({
      cookieHeader: `${SESSION_COOKIE_NAME}=${changed.session.token}`,
    });
    expect(recovered?.userId).toBe(user.userId);
    const relogin = await passwordSession('recovery-lock-user', 'RecoveredPass-12345', '203.0.113.44');
    expect(relogin.session.userId).toBe(user.userId);
  });

  it('Passkey 登录与 step-up 不受密码账号锁定阻断，且审计记录密码锁定风险信号', async () => {
    resetClock();
    const user = await joinAs('viewer', 'passkey-lock-user', 'Passkey 锁定用户');
    await setPassword(user.userId, 'CorrectPass-12345');
    // 锁定前先建立会话：后续用于验证 Passkey step-up 不被账号锁阻断。
    const preLock = await passwordSession('passkey-lock-user', 'CorrectPass-12345', '203.0.113.35');

    // 两个来源各 2 次密码失败 → 密码账号锁定（配置阈值：账号 4 次且 ≥2 个来源）。
    for (const ip of ['203.0.113.31', '203.0.113.32']) {
      for (let index = 0; index < 2; index += 1) {
        await expect(
          auth.passwordLogin({ loginId: 'passkey-lock-user', password: 'wrong-password' }, meta(ip)),
        ).rejects.toMatchObject({ code: 'INVALID_CREDENTIALS' });
      }
    }
    const accountHash = hashSecret(normalizeAccountKey(accountKeyForUser(user.userId)));
    const accountRow = await pool.query<{ locked_until: Date | null }>(
      'SELECT locked_until FROM auth_login_attempts WHERE scope = $1 AND key_hash = $2',
      ['account', accountHash],
    );
    expect(accountRow.rows[0]?.locked_until).not.toBeNull();
    // 密码入口按锁定语义拒绝。
    await expectRateLimited(
      auth.passwordLogin({ loginId: 'passkey-lock-user', password: 'CorrectPass-12345' }, meta('203.0.113.34')),
    );

    const credential = await pool.query<{ credential_id: Buffer }>(
      'SELECT credential_id FROM passkeys WHERE user_id = $1 LIMIT 1',
      [user.userId],
    );
    const credentialId = credential.rows[0]!.credential_id.toString('base64url');
    // 发现式挑战 begin 不携带 loginId；finish 解析出凭证归属后不得因密码锁定拒绝断言。
    const begin = await auth.beginPasskeyLogin({}, meta('203.0.113.33'));
    const passkeyLogin = await auth.finishPasskeyLogin(
      { challengeId: begin.challengeId, credential: { id: credentialId } },
      meta('203.0.113.33'),
    );
    expect(passkeyLogin.session.userId).toBe(user.userId);
    // 风险信号：Passkey 成功审计保留“密码锁定仍在生效”的信号（不拒绝请求）。
    const passkeyAudit = await pool.query<{ summary: { passwordAccountLockSeconds?: number } }>(
      "SELECT summary FROM audit_logs WHERE action = 'auth.login.passkey' AND actor_user_id = $1 ORDER BY created_at DESC LIMIT 1",
      [user.userId],
    );
    expect(passkeyAudit.rows[0]?.summary.passwordAccountLockSeconds).toBeGreaterThan(0);

    // Passkey step-up 断言同样跳过账号锁定（只受 IP/账号+IP 限制）。
    const stepUpBegin = await auth.beginStepUp(preLock.session);
    const stepUp = await auth.finishStepUp(
      { challengeId: stepUpBegin.challengeId, credential: { id: credentialId } },
      preLock.session,
      meta('203.0.113.33'),
    );
    expect(new Date(stepUp.stepUpAt).getTime()).toBeGreaterThanOrEqual(clockNow.getTime());
  });

  it('邀请接受口令分支：DB 三维失败计数与账号锁定、成功后清零、失败审计可查', async () => {
    resetClock();
    const userId = randomUUID();
    await pool.query('INSERT INTO users (id, login_id, display_name) VALUES ($1, $2, $3)', [
      userId,
      'invite-brute-user',
      '邀请爆破用户',
    ]);
    await setPassword(userId, 'CorrectPass-12345');
    const owner = await ownerSession();
    const invitation = (await familyService.createInvitation(
      owner,
      { role: 'editor', ttlDays: 7, maxUses: 1 },
      meta('198.51.100.20'),
    )) as { token: string };

    const attempts = [
      meta('203.0.113.60'),
      meta('203.0.113.61'),
      meta('203.0.113.60'),
      meta('203.0.113.61'),
    ];
    for (const [index, attemptMeta] of attempts.entries()) {
      // 每来源前 1 次通过入口检查后失败计数；第 2 次失败时触发账号+IP 锁定；
      // 第 4 次失败使账号维度达到阈值（4 次 + 2 个来源）并锁定账号。
      if (index === 2) {
        advance(3_000);
      }
      await expect(
        auth.acceptInvitation(
          invitation.token,
          { loginId: 'invite-brute-user', password: 'wrong-password' },
          attemptMeta,
        ),
      ).rejects.toMatchObject({ code: 'INVALID_CREDENTIALS' });
    }

    // 账号维度锁定：正确口令也被拒（与密码登录同级）。
    await expectRateLimited(
      auth.acceptInvitation(
        invitation.token,
        { loginId: 'invite-brute-user', password: 'CorrectPass-12345' },
        meta('203.0.113.62'),
      ),
    );
    const accountHash = hashSecret(normalizeAccountKey(accountKeyForUser(userId)));
    const accountRow = await pool.query<{ locked_until: Date | null; lock_level: number }>(
      'SELECT locked_until, lock_level FROM auth_login_attempts WHERE scope = $1 AND key_hash = $2',
      ['account', accountHash],
    );
    expect(accountRow.rows[0]?.locked_until).not.toBeNull();
    expect(accountRow.rows[0]?.lock_level).toBe(1);
    const failedAudit = await pool.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM audit_logs
        WHERE action = 'auth.login.failed' AND actor_user_id = $1 AND summary->>'surface' = 'password'`,
      [userId],
    );
    expect(Number(failedAudit.rows[0]?.count)).toBeGreaterThanOrEqual(4);
    const lockedAudit = await pool.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM audit_logs
        WHERE action = 'auth.login.locked' AND actor_user_id = $1`,
      [userId],
    );
    expect(Number(lockedAudit.rows[0]?.count)).toBeGreaterThanOrEqual(1);

    // 锁定到期后正确口令完成加入：邀请消费一次、成为成员、账号计数清零。
    advance(2_000);
    const accepted = await auth.acceptInvitation(
      invitation.token,
      { loginId: 'invite-brute-user', password: 'CorrectPass-12345' },
      meta('203.0.113.62'),
    );
    expect(accepted.session.userId).toBe(userId);
    const member = await pool.query('SELECT 1 FROM family_members WHERE user_id = $1', [userId]);
    expect(member.rowCount).toBe(1);
    const cleared = await pool.query('SELECT 1 FROM auth_login_attempts WHERE scope = $1 AND key_hash = $2', [
      'account',
      accountHash,
    ]);
    expect(cleared.rowCount).toBe(0);
  });

  it('邀请接受口令分支：未知登录名同样计数（账号+IP 维度），审计实体为 login', async () => {
    resetClock();
    const owner = await ownerSession();
    const invitation = (await familyService.createInvitation(
      owner,
      { role: 'viewer', ttlDays: 7, maxUses: 1 },
      meta('198.51.100.21'),
    )) as { token: string };
    const ghostMetaA = meta('203.0.113.70');
    const ghostMetaB = meta('203.0.113.71');
    for (const attemptMeta of [ghostMetaA, ghostMetaB]) {
      await expect(
        auth.acceptInvitation(
          invitation.token,
          { loginId: 'ghost-invite-user', password: 'wrong-password-1234' },
          attemptMeta,
        ),
      ).rejects.toMatchObject({ code: 'INVALID_CREDENTIALS' });
    }
    // `account_ip` 行的 `account_hash` 是账号键的域分离摘要（`account-hash:` 前缀），与账号维度
    // 的 `key_hash`（`account:<key>` 摘要）不同域；定位计数行时必须按前者归组。
    const unknownHash = hashSecret(
      `account-hash:${normalizeAccountKey(accountKeyForLoginId('ghost-invite-user'))}`,
    );
    const counted = await pool.query<{ scope: string; failure_count: number }>(
      'SELECT scope, failure_count FROM auth_login_attempts WHERE account_hash = $1',
      [unknownHash],
    );
    const scopes = counted.rows.map((row) => row.scope);
    expect(scopes).toContain('account_ip');
    expect(counted.rows.find((row) => row.scope === 'account_ip')?.failure_count).toBe(1);
    const audit = await pool.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM audit_logs
        WHERE action = 'auth.login.failed' AND request_id = ANY($1) AND entity_type = 'login'`,
      [[ghostMetaA.requestId, ghostMetaB.requestId]],
    );
    expect(Number(audit.rows[0]?.count)).toBe(2);
  });

  it('审计 summary 不含密码/恢复码明文，失败与锁定事件可查', async () => {
    const secretPassword = 'CorrectPass-12345';
    const secretCode = 'WRONG-CODE-0000';
    const rows = await pool.query<{ action: string; summary: string; failure_code: string | null }>(
      `SELECT action, summary::text AS summary, failure_code
         FROM audit_logs
        WHERE action IN ('auth.login.failed', 'auth.login.locked')
        ORDER BY created_at DESC
        LIMIT 100`,
    );
    expect(rows.rowCount).toBeGreaterThan(0);
    for (const row of rows.rows) {
      expect(row.summary).not.toContain(secretPassword);
      expect(row.summary).not.toContain(secretCode);
      expect(row.failure_code === null || row.failure_code === 'RATE_LIMITED' || row.failure_code === 'INVALID_CREDENTIALS' || row.failure_code === 'AUTH_CHALLENGE_INVALID' || row.failure_code === 'RECOVERY_CODE_INVALID').toBe(true);
    }
  });
});

describe('S4-02 会话过期与撤权', () => {
  it('闲置过期：超过 SESSION_TTL_DAYS 未活动后解析 401', async () => {
    resetClock();
    const user = await joinAs('viewer', 'idle-user', '闲置用户');
    await setPassword(user.userId, 'CorrectPass-12345');
    const first = await passwordSession('idle-user', 'CorrectPass-12345', '203.0.113.50');
    advance(3 * 24 * 60 * 60 * 1000);
    await expectRevoked(first.created.token);
  });

  it('绝对过期：滑动续期不能突破 created_at + SESSION_ABSOLUTE_DAYS', async () => {
    resetClock();
    const user = await joinAs('viewer', 'absolute-user', '绝对过期用户');
    await setPassword(user.userId, 'CorrectPass-12345');
    const login = await passwordSession('absolute-user', 'CorrectPass-12345', '203.0.113.51');
    const createdAt = login.created.createdAt;

    // 第 1–29 天每日活动：仍需有效，滑动过期被绝对上限封顶。
    const day = 24 * 60 * 60 * 1000;
    for (let offset = 1; offset <= 29; offset += 1) {
      clockNow = new Date(createdAt.getTime() + offset * day);
      const alive = await resolver.resolve({
        cookieHeader: `${SESSION_COOKIE_NAME}=${login.created.token}`,
      });
      expect(alive?.userId).toBe(user.userId);
    }
    const row = await pool.query<{ expires_at: Date }>('SELECT expires_at FROM sessions WHERE id = $1', [
      login.created.sessionId,
    ]);
    expect(row.rows[0]?.expires_at.getTime()).toBeLessThanOrEqual(
      createdAt.getTime() + 30 * 24 * 60 * 60 * 1000,
    );

    // 第 30 天 1 分钟后：闲置窗口仍有 1 天多，但绝对上限已到 → 401。
    clockNow = new Date(createdAt.getTime() + 30 * day + 60_000);
    await expectRevoked(login.created.token);
  });

  it('角色变更立即吊销目标会话；其他成员会话不受影响', async () => {
    resetClock();
    const owner = await ownerSession();
    const target = await joinAs('viewer', 'role-revoke-user', '降权用户');
    const siblings = await joinAs('viewer', 'role-sibling-user', '旁路用户');
    expect(
      (await resolver.resolve({ cookieHeader: `${SESSION_COOKIE_NAME}=${target.session.token}` }))?.role,
    ).toBe('viewer');

    await familyService.patchMember(owner, target.auth.memberId!, { role: 'editor' }, meta('198.51.100.13'));
    await expectRevoked(target.session.token);
    expect(
      (await resolver.resolve({ cookieHeader: `${SESSION_COOKIE_NAME}=${siblings.session.token}` }))?.role,
    ).toBe('viewer');
  });

  it('修改密码：旧 token 与其它会话立即失效，轮换后的当前 token 可用', async () => {
    resetClock();
    const user = await joinAs('viewer', 'password-revoke-user', '改密用户');
    await setPassword(user.userId, 'OldPass-123456');
    const current = await passwordSession('password-revoke-user', 'OldPass-123456', '203.0.113.60');
    const extra = await insertExtraSession(user.userId, bootstrap.familyId);

    const rotated = await auth.changePassword(
      { currentPassword: 'OldPass-123456', newPassword: 'NewPass-123456' },
      current.session,
      meta('203.0.113.60'),
    );
    await expectInvalid(current.created.token);
    await expectRevoked(extra);
    const fresh = await resolver.resolve({ cookieHeader: `${SESSION_COOKIE_NAME}=${rotated.token}` });
    expect(fresh?.userId).toBe(user.userId);
  });

  it('恢复码重置：吊销用户全部旧会话，只保留新签发会话', async () => {
    resetClock();
    const user = await joinAs('viewer', 'recovery-revoke-user', '恢复撤权用户');
    await setPassword(user.userId, 'OldPass-123456');
    const first = await passwordSession('recovery-revoke-user', 'OldPass-123456', '203.0.113.61');
    const second = await passwordSession('recovery-revoke-user', 'OldPass-123456', '203.0.113.62');
    const changed = await auth.changeByRecovery(
      {
        loginId: 'recovery-revoke-user',
        recoveryCode: user.recoveryCodes[0]!,
        newPassword: 'NewPass-123456',
      },
      meta('203.0.113.63'),
    );
    await expectRevoked(first.created.token);
    await expectRevoked(second.created.token);
    const fresh = await resolver.resolve({
      cookieHeader: `${SESSION_COOKIE_NAME}=${changed.session.token}`,
    });
    expect(fresh?.userId).toBe(user.userId);
  });

  it('撤销 Passkey：吊销同用户其它会话，当前会话保留', async () => {
    resetClock();
    const user = await joinAs('viewer', 'passkey-revoke-user', '凭证撤权用户');
    await setPassword(user.userId, 'CorrectPass-12345');
    const current = await passwordSession('passkey-revoke-user', 'CorrectPass-12345', '203.0.113.64');
    const extra = await insertExtraSession(user.userId, bootstrap.familyId);
    const passkeys = await auth.listPasskeys(current.session);
    expect(passkeys.passkeys.length).toBeGreaterThanOrEqual(1);
    await auth.revokePasskey(passkeys.passkeys[0]!.id, {}, current.session, meta('203.0.113.64'));
    await expectRevoked(extra);
    expect(
      (await resolver.resolve({ cookieHeader: `${SESSION_COOKIE_NAME}=${current.created.token}` }))?.userId,
    ).toBe(user.userId);
  });

  it('登出全部设备：默认保留当前，keepCurrent=false 时当前会话也不可复用', async () => {
    resetClock();
    const user = await joinAs('viewer', 'logout-all-user', '登出全部用户');
    await setPassword(user.userId, 'CorrectPass-12345');
    const current = await passwordSession('logout-all-user', 'CorrectPass-12345', '203.0.113.65');
    const extraA = await insertExtraSession(user.userId, bootstrap.familyId);
    const extraB = await insertExtraSession(user.userId, bootstrap.familyId);
    const kept = await auth.revokeAllSessions({ keepCurrent: true }, current.session, meta('203.0.113.65'));
    expect(kept.revoked).toBeGreaterThanOrEqual(2);
    await expectRevoked(extraA);
    await expectRevoked(extraB);
    await auth.revokeAllSessions({ keepCurrent: false }, current.session, meta('203.0.113.65'));
    await expectRevoked(current.created.token);
  });

  it('Cookie：HTTPS 默认 __Host-/Secure/HttpOnly/SameSite，本机 HTTP 模式使用非前缀 Cookie', () => {
    const expiresAt = new Date(clockNow.getTime() + 60_000);
    const secure = buildSessionCookie('token-value', expiresAt);
    expect(secure.startsWith(`${SESSION_COOKIE_NAME}=`)).toBe(true);
    expect(secure).toContain('HttpOnly');
    expect(secure).toContain('Secure');
    expect(secure).toContain('SameSite=Lax');
    expect(secure).toContain('Path=/');
    expect(secure).not.toContain('Domain=');

    const insecure = buildSessionCookie('token-value', expiresAt, { secure: false });
    expect(insecure.startsWith('guiwei_sid=')).toBe(true);
    expect(insecure).not.toContain('Secure');
    expect(insecure).toContain('HttpOnly');
    expect(insecure).toContain('SameSite=Lax');
    expect(buildClearSessionCookie({ secure: false })).toContain('guiwei_sid=;');
  });

  it('移除成员：同事务吊销其家庭会话（与角色变更共同覆盖撤权路径）', async () => {
    resetClock();
    const owner = await ownerSession();
    const target = await joinAs('editor', 'removed-revoke-user', '移除撤权用户');
    await familyService.removeMember(owner, target.auth.memberId!, meta('198.51.100.14'));
    await expectRevoked(target.session.token);
  });
});
