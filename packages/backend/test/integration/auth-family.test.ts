import { tmpdir } from 'node:os';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { bufferToBase64Url, type WebAuthnPort } from '../../src/modules/authFamily/web-authn.js';
import { AuthService, type CreatedSession } from '../../src/modules/authFamily/auth-service.js';
import { FamilyService } from '../../src/modules/authFamily/family-service.js';
import { createSessionAuthResolver } from '../../src/modules/authFamily/session-resolver.js';
import {
  buildSessionCookie,
  normalizeRecoveryCode,
  SESSION_COOKIE_NAME,
  hashSecret,
} from '../../src/modules/authFamily/types.js';
import { PASSWORD_HASH_OPTIONS } from '../../src/modules/authFamily/support.js';
import { hash as argon2Hash } from '@node-rs/argon2';

import { loadConfig } from '../../src/config.js';
import type { Pool } from '../../src/db/pool.js';
import { createUnitOfWork } from '../../src/db/uow.js';
import type { UnitOfWork } from '../../src/db/uow.js';
import { closeTestPool, prepareMigratedDatabase } from '../support/database-fixture.js';

/**
 * 认证与家庭域 L2 集成测试（真实数据库：独立 schema 全量迁移）。
 *
 * 每个用例使用确定性 WebAuthn 端口（不依赖真实认证器）；覆盖 bootstrap 注册、邀请生命周期、
 * 密码/恢复码一次性、会话签发/解析/吊销、角色与所有权约束、Cookie 安全属性与审计写入。
 * 首个家庭在 `beforeAll` 中通过 bootstrap 创建，其余账号通过邀请加入。
 */

let pool: Pool;
let uow: UnitOfWork;
let auth: AuthService;
let familyService: FamilyService;
let resolver: ReturnType<typeof createSessionAuthResolver>;
const clockNow = new Date('2026-11-09T00:00:00.000Z');
const meta = { requestId: 'auth-test' } as const;

/** 首个家庭（bootstrap）数据。 */
interface BootstrapFixture {
  ownerSession: CreatedSession;
  ownerAuth: import('../../src/modules/authFamily/types.js').AuthenticatedSession;
  familyId: string;
}
let bootstrap: BootstrapFixture;

/** 确定性 WebAuthn 端口。 */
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

/** 通过邀请加入家庭（返回新用户会话与明文恢复码）。 */
async function joinAs(
  role: 'editor' | 'viewer',
  loginId: string,
  displayName: string,
): Promise<{ session: CreatedSession; recoveryCodes: string[]; auth: import('../../src/modules/authFamily/types.js').AuthenticatedSession }> {
  const invitation = (await familyService.createInvitation(
    bootstrap.ownerAuth,
    { role, ttlDays: 7, maxUses: 1 },
    meta,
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
    meta,
  );
  const authSession = await resolver.resolve({
    cookieHeader: `${SESSION_COOKIE_NAME}=${accepted.session.token}`,
  });
  return {
    session: accepted.session,
    recoveryCodes: accepted.recoveryCodes ?? [],
    auth: authSession!,
  };
}

beforeAll(async () => {
  pool = await prepareMigratedDatabase();
  uow = createUnitOfWork({ pool });
  const config = loadConfig(
    {
      NODE_ENV: 'test',
      DATABASE_URL: 'postgresql://placeholder@127.0.0.1:5432/guiwei_test',
      PUBLIC_ORIGIN: 'https://guiwei.test',
      AI_ENABLED: 'false',
      MEDIA_ROOT: tmpdir(),
    } as NodeJS.ProcessEnv,
    'api',
  );
  const clock = (): Date => clockNow;
  auth = new AuthService({ uow, config, webAuthn: createFakeWebAuthn(), clock });
  familyService = new FamilyService({ uow, clock });
  resolver = createSessionAuthResolver({ pool, uow, config, clock });

  const begin = await auth.beginRegistration({ displayName: 'Owner One' });
  const registered = await auth.finishRegistration(
    {
      challengeId: begin.challengeId,
      credential: { id: 'x' },
      displayName: 'Owner One',
      loginId: 'owner-one',
      password: 'OwnerPass-12345',
    },
    meta,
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
    meta,
  )) as { family: { id: string } };
  const ownerAuth = await resolver.resolve({
    cookieHeader: `${SESSION_COOKIE_NAME}=${registered.session.token}`,
  });
  bootstrap = {
    ownerSession: registered.session,
    ownerAuth: ownerAuth!,
    familyId: family.family.id,
  };
  expect(begin.bootstrap).toBe(true);
});

afterAll(async () => {
  await closeTestPool(pool);
});

describe('认证与家庭域', () => {
  it('Cookie 安全属性符合 __Host- 约定', () => {
    const cookie = buildSessionCookie('token-value', new Date('2026-11-10T00:00:00.000Z'));
    expect(cookie.startsWith(`${SESSION_COOKIE_NAME}=`)).toBe(true);
    expect(cookie).toContain('Path=/');
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('Secure');
    expect(cookie).toContain('SameSite=Lax');
    expect(cookie).not.toContain('Domain=');
  });

  it('bootstrap 注册 → 家庭 owner → 会话解析；重复 bootstrap 被拒', async () => {
    expect(bootstrap.ownerSession.token.length).toBeGreaterThan(20);
    const members = (await familyService.listMembers(bootstrap.ownerAuth)) as {
      items: Array<{ role: string; isSelf: boolean; aiEnabled: boolean }>;
    };
    const self = members.items.find((item) => item.isSelf)!;
    expect(self.role).toBe('owner');
    expect(self.aiEnabled).toBe(true);

    const resolved = await resolver.resolve({
      cookieHeader: `${SESSION_COOKIE_NAME}=${bootstrap.ownerSession.token}`,
    });
    expect(resolved?.familyId).toBe(bootstrap.familyId);
    expect(resolved?.role).toBe('owner');

    await expect(auth.beginRegistration({ displayName: 'Another' })).rejects.toMatchObject({
      code: 'BOOTSTRAP_CLOSED',
      statusCode: 403,
    });
  });

  it('密码登录失败统一 INVALID_CREDENTIALS；恢复码一次性', async () => {
    const joined = await joinAs('viewer', 'recover-user', 'Recover User');
    expect(joined.recoveryCodes).toHaveLength(10);
    const loginId = 'recover-user';
    await expect(
      auth.passwordLogin({ loginId, password: 'wrong-password' }, meta),
    ).rejects.toMatchObject({ code: 'INVALID_CREDENTIALS' });

    const firstCode = joined.recoveryCodes[0]!;
    const changed = await auth.changeByRecovery(
      { loginId, recoveryCode: firstCode, newPassword: 'new-password-1234' },
      meta,
    );
    expect(changed.session.userId).toBe(joined.session.userId);
    await expect(
      auth.changeByRecovery(
        { loginId, recoveryCode: firstCode, newPassword: 'another-password-1234' },
        meta,
      ),
    ).rejects.toMatchObject({ code: 'RECOVERY_CODE_INVALID' });

    // 旧的无验证轮换端点已删除；替换能力由 verified 轮换端点覆盖（见后续用例）。
    await expect(
      auth.changeByRecovery(
        { loginId, recoveryCode: firstCode, newPassword: 'blocked-password-1234' },
        meta,
      ),
    ).rejects.toMatchObject({ code: 'RECOVERY_CODE_INVALID' });
  });

  it('恢复码：新码为 Argon2id（130 bit），历史 SHA-256 码兼容并一次性消费', async () => {
    const joined = await joinAs('viewer', 'legacy-recovery', 'Legacy Recovery');
    expect(joined.recoveryCodes).toHaveLength(10);
    const newKinds = await pool.query<{ hash_kind: string; count: string }>(
      `SELECT hash_kind, count(*)::text AS count FROM recovery_codes
        WHERE user_id = $1 AND used_at IS NULL GROUP BY hash_kind`,
      [joined.session.userId],
    );
    expect(newKinds.rows).toEqual([{ hash_kind: 'argon2id', count: '10' }]);

    // 模拟迁移前的 8 位 SHA-256 旧码：仍可消费一次，之后按失效处理。
    const legacyPlain = 'LEGACY-8BIT';
    await pool.query(
      `INSERT INTO recovery_codes (id, user_id, code_hash, hash_kind, created_at)
       VALUES ($1, $2, $3, 'sha256', now())`,
      [crypto.randomUUID(), joined.session.userId, hashSecret(normalizeRecoveryCode(legacyPlain))],
    );
    const changed = await auth.changeByRecovery(
      { loginId: 'legacy-recovery', recoveryCode: legacyPlain, newPassword: 'legacy-password-1234' },
      meta,
    );
    expect(changed.session.userId).toBe(joined.session.userId);
    await expect(
      auth.changeByRecovery(
        { loginId: 'legacy-recovery', recoveryCode: legacyPlain, newPassword: 'legacy-password-5678' },
        meta,
      ),
    ).rejects.toMatchObject({ code: 'RECOVERY_CODE_INVALID' });
  });

  it('邀请：有效/接受后成为成员/用尽/撤销/过期', async () => {
    const created = (await familyService.createInvitation(
      bootstrap.ownerAuth,
      { role: 'editor', ttlDays: 7, maxUses: 1 },
      meta,
    )) as { token: string; invitation: { id: string } };
    const preview = (await familyService.previewInvitation(created.token)) as {
      valid: boolean;
      role: string;
    };
    expect(preview.valid).toBe(true);
    expect(preview.role).toBe('editor');

    const begin = await auth.beginRegistration({ inviteToken: created.token });
    expect(begin.bootstrap).toBe(false);
    const accepted = await auth.acceptInvitation(
      created.token,
      {
        displayName: 'Invited Editor',
        loginId: 'invited-user',
        password: 'InvitedPass-12345',
        challengeId: begin.challengeId,
        credential: { id: 'y' },
      },
      meta,
    );
    expect(accepted.recoveryCodes).toHaveLength(10);
    const invited = await resolver.resolve({
      cookieHeader: `${SESSION_COOKIE_NAME}=${accepted.session.token}`,
    });
    expect(invited?.role).toBe('editor');
    expect(invited?.familyId).toBe(bootstrap.familyId);

    // 用尽后再次接受被拒。
    await expect(
      auth.acceptInvitation(
        created.token,
        {
          displayName: 'Second',
          loginId: 'second-user',
          password: 'InvitedPass-12345',
          challengeId: begin.challengeId,
          credential: { id: 'z' },
        },
        meta,
      ),
    ).rejects.toMatchObject({ code: 'INVITE_INVALID' });

    // 撤销邀请。
    const second = (await familyService.createInvitation(
      bootstrap.ownerAuth,
      { role: 'viewer', ttlDays: 7, maxUses: 2 },
      meta,
    )) as { token: string; invitation: { id: string } };
    await familyService.revokeInvitation(bootstrap.ownerAuth, second.invitation.id, meta);
    const revoked = (await familyService.previewInvitation(second.token)) as {
      valid: boolean;
      reason: string;
    };
    expect(revoked.valid).toBe(false);
    expect(revoked.reason).toBe('revoked');

    // 过期邀请。
    const third = (await familyService.createInvitation(
      bootstrap.ownerAuth,
      { role: 'viewer', ttlDays: 1, maxUses: 1 },
      meta,
    )) as { token: string };
    await pool.query(
      "UPDATE invitations SET expires_at = '2026-11-08T00:00:00.000Z' WHERE token_prefix = $1",
      [third.token.slice(0, 6)],
    );
    const expired = (await familyService.previewInvitation(third.token)) as {
      valid: boolean;
      reason: string;
    };
    expect(expired.valid).toBe(false);
    expect(expired.reason).toBe('expired');
  });

  it('角色变更与所有权转移约束；登出后会话失效', async () => {
    const joined = await joinAs('viewer', 'role-member', 'Role Member');
    const members = (await familyService.listMembers(bootstrap.ownerAuth)) as {
      items: Array<{ id: string; role: string; isSelf: boolean }>;
    };
    const target = members.items.find((item) => !item.isSelf && item.role !== 'owner')!;
    const patched = (await familyService.patchMember(
      bootstrap.ownerAuth,
      target.id,
      { role: 'admin', aiEnabled: true },
      meta,
    )) as { member: { role: string; aiEnabled: boolean } };
    expect(patched.member.role).toBe('admin');
    expect(patched.member.aiEnabled).toBe(true);

    // owner 不可通过 PATCH 降级。
    await expect(
      familyService.patchMember(bootstrap.ownerAuth, bootstrap.ownerAuth.memberId!, { role: 'viewer' }, meta),
    ).rejects.toMatchObject({ code: 'LAST_OWNER_REQUIRED', statusCode: 409 });

    await familyService.transferOwner(bootstrap.ownerAuth, target.id, meta);
    const after = (await familyService.listMembers(bootstrap.ownerAuth)) as {
      items: Array<{ role: string }>;
    };
    const owners = after.items.filter((item) => item.role === 'owner');
    expect(owners).toHaveLength(1);

    await auth.logout(joined.auth);
    await expect(
      resolver.resolve({ cookieHeader: `${SESSION_COOKIE_NAME}=${joined.session.token}` }),
    ).rejects.toMatchObject({ code: 'SESSION_REVOKED' });
  });

  it('审计事件覆盖注册/邀请/角色变更/登出', async () => {
    const rows = await pool.query<{ action: string }>(
      `SELECT DISTINCT action FROM audit_logs ORDER BY action ASC`,
    );
    const actions = rows.rows.map((row) => row.action);
    expect(actions).toEqual(
      expect.arrayContaining([
        'auth.register',
        'auth.recovery.used',
        'auth.logout',
        'family.create',
        'family.invitation.accept',
        'family.invitation.create',
        'family.invitation.revoke',
        'family.member.role_changed',
        'family.member.ai_access_changed',
        'family.owner_transfer',
      ]),
    );
  });
});

describe('P3a-FIX 契约偏差与安全回归', () => {
  it('D2 无效 challenge 统一 401 AUTH_CHALLENGE_INVALID（登录/注册 finish）', async () => {
    await expect(
      auth.finishPasskeyLogin({ challengeId: 'invalid-challenge-id', credential: {} }, meta),
    ).rejects.toMatchObject({ code: 'AUTH_CHALLENGE_INVALID', statusCode: 401 });
    await expect(
      auth.finishRegistration(
        {
          challengeId: 'invalid-challenge-id',
          credential: {},
          displayName: 'X',
          loginId: 'bad-challenge-user',
          password: 'ValidPass-12345',
        },
        meta,
      ),
    ).rejects.toMatchObject({ code: 'AUTH_CHALLENGE_INVALID', statusCode: 401 });
  });

  it('D4 吊销/过期会话解析返回 401 SESSION_REVOKED', async () => {
    const revoked = await joinAs('viewer', 'revoked-session-user', 'Revoked Session');
    await pool.query('UPDATE sessions SET revoked_at = now() WHERE id = $1', [revoked.session.sessionId]);
    await expect(
      resolver.resolve({ cookieHeader: `${SESSION_COOKIE_NAME}=${revoked.session.token}` }),
    ).rejects.toMatchObject({ code: 'SESSION_REVOKED', statusCode: 401 });

    const expired = await joinAs('viewer', 'expired-session-user', 'Expired Session');
    await pool.query("UPDATE sessions SET expires_at = '2026-11-08T00:00:00.000Z' WHERE id = $1", [
      expired.session.sessionId,
    ]);
    await expect(
      resolver.resolve({ cookieHeader: `${SESSION_COOKIE_NAME}=${expired.session.token}` }),
    ).rejects.toMatchObject({ code: 'SESSION_REVOKED', statusCode: 401 });
  });

  it('D5 未知邀请 token 预校验 404 NOT_FOUND', async () => {
    await expect(familyService.previewInvitation('unknown-token-0123456789abcdef')).rejects.toMatchObject({
      code: 'NOT_FOUND',
      statusCode: 404,
    });
  });

  it('S1 移除成员同事务吊销其全部会话', async () => {
    const joined = await joinAs('viewer', 'removed-member-user', 'Removed Member');
    const before = await resolver.resolve({
      cookieHeader: `${SESSION_COOKIE_NAME}=${joined.session.token}`,
    });
    expect(before?.memberId).toBe(joined.auth.memberId);

    await familyService.removeMember(bootstrap.ownerAuth, joined.auth.memberId!, meta);
    await expect(
      resolver.resolve({ cookieHeader: `${SESSION_COOKIE_NAME}=${joined.session.token}` }),
    ).rejects.toMatchObject({ code: 'SESSION_REVOKED', statusCode: 401 });

    const rows = await pool.query<{ revoked_at: Date | null }>(
      'SELECT revoked_at FROM sessions WHERE id = $1',
      [joined.session.sessionId],
    );
    expect(rows.rows[0]?.revoked_at).not.toBeNull();
  });
});
describe('通知事件生产者（家庭事件）', () => {
  it('邀请加入触发成员加入通知；角色变更触发角色通知', async () => {
    const joined = await joinAs('viewer', 'notify-joined-user', 'Notify Joined');
    const joinedRows = await pool.query(
      "SELECT * FROM notifications WHERE family_id = $1 AND target_id = $2 AND title = '新成员加入'",
      [bootstrap.familyId, joined.auth.memberId],
    );
    expect(joinedRows.rowCount).toBe(1);
    expect(joinedRows.rows[0]).toMatchObject({ kind: 'system', member_id: null, target_type: 'family_member' });

    await familyService.patchMember(bootstrap.ownerAuth, joined.auth.memberId!, { role: 'editor' }, meta);
    const roleRows = await pool.query(
      "SELECT * FROM notifications WHERE family_id = $1 AND target_id = $2 AND title = '成员角色变更'",
      [bootstrap.familyId, joined.auth.memberId],
    );
    expect(roleRows.rowCount).toBe(1);
    expect(roleRows.rows[0]?.dedupe_key).toContain('editor');
  });

  it('所有权转移触发转移与角色变更通知', async () => {
    const joined = await joinAs('editor', 'owner-transfer-user', 'Owner Transfer');
    await familyService.transferOwner(bootstrap.ownerAuth, joined.auth.memberId!, meta);
    const transferRows = await pool.query(
      "SELECT * FROM notifications WHERE family_id = $1 AND title = '家庭所有权已转移'",
      [bootstrap.familyId],
    );
    expect(transferRows.rowCount).toBeGreaterThanOrEqual(1);
    const roleRows = await pool.query(
      "SELECT count(*)::int AS count FROM notifications WHERE family_id = $1 AND title = '成员角色变更'",
      [bootstrap.familyId],
    );
    expect(roleRows.rows[0]?.count).toBeGreaterThanOrEqual(2);
  });
});

describe('账号安全与家庭管理（task-110 L2）', () => {
  let editor: Awaited<ReturnType<typeof joinAs>>;
  let target: Awaited<ReturnType<typeof joinAs>>;

  /** 查询当前家庭 owner 的成员快照（用于 owner 会话/转移约束）。 */
  async function ownerSnapshot(): Promise<{
    userId: string;
    memberId: string;
    familyId: string;
    session: import('../../src/modules/authFamily/types.js').AuthenticatedSession;
  }> {
    const result = await pool.query<{ user_id: string; member_id: string; family_id: string }>(
      `SELECT f.owner_user_id AS user_id, fm.id AS member_id, f.id AS family_id
         FROM families f JOIN family_members fm ON fm.family_id = f.id AND fm.user_id = f.owner_user_id
        WHERE f.deleted_at IS NULL LIMIT 1`,
    );
    const row = result.rows[0]!;
    return {
      userId: row.user_id,
      memberId: row.member_id,
      familyId: row.family_id,
      session: {
        sessionId: bootstrap.ownerSession.sessionId,
        userId: row.user_id,
        familyId: row.family_id,
        memberId: row.member_id,
        role: 'owner',
      },
    };
  }

  beforeAll(async () => {
    editor = await joinAs('editor', 'security-editor', '安全编辑');
    target = await joinAs('viewer', 'security-target', '安全目标');
  });

  it('Passkey 列表不含公钥；撤销最后认证因子需恢复码（缺 422/错 401/对成功）', async () => {
    const listed = await auth.listPasskeys(editor.auth);
    expect(listed.passkeys.length).toBeGreaterThanOrEqual(1);
    for (const passkey of listed.passkeys) {
      expect(Object.keys(passkey).sort()).toEqual(
        [
          'backupEligible',
          'createdAt',
          'createdVia',
          'deviceName',
          'id',
          'label',
          'lastUsedAt',
          'transports',
        ].sort(),
      );
    }
    const passkeyId = listed.passkeys[0]!.id;
    // 受邀新用户现在必须设置密码；最后认证因子保护针对历史无密码账号，先移除密码行模拟。
    await pool.query('DELETE FROM password_credentials WHERE user_id = $1', [editor.auth.userId]);

    await expect(auth.revokePasskey(passkeyId, {}, editor.auth, meta)).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
      statusCode: 422,
    });
    await expect(
      auth.revokePasskey(passkeyId, { recoveryCode: 'WRONG-CODE-0000' }, editor.auth, meta),
    ).rejects.toMatchObject({ code: 'INVALID_CREDENTIALS', statusCode: 401 });
    await expect(auth.revokePasskey('00000000-0000-4000-8000-000000000000', {}, editor.auth, meta)).rejects.toMatchObject({
      code: 'NOT_FOUND',
      statusCode: 404,
    });

    const code = editor.recoveryCodes[0]!;
    await auth.revokePasskey(passkeyId, { recoveryCode: code }, editor.auth, meta);
    expect((await auth.listPasskeys(editor.auth)).passkeys.length).toBe(listed.passkeys.length - 1);
    const audit = await pool.query<{ count: string }>(
      "SELECT count(*)::text AS count FROM audit_logs WHERE action = 'auth.passkey.revoke' AND actor_user_id = $1",
      [editor.auth.userId],
    );
    expect(Number(audit.rows[0]?.count)).toBe(1);
  });

  it('修改密码：吊销除当前会话外全部会话、轮换当前 token、写审计', async () => {
    const password = 'SecurityPass-12345';
    await pool.query(
      `INSERT INTO password_credentials (user_id, password_hash, params_version)
       VALUES ($1, $2, 1) ON CONFLICT (user_id) DO UPDATE SET password_hash = EXCLUDED.password_hash`,
      [editor.auth.userId, await argon2Hash(password, PASSWORD_HASH_OPTIONS)],
    );
    const extra = crypto.randomUUID();
    await pool.query(
      `INSERT INTO sessions (id, user_id, token_hash, active_family_id, expires_at)
       VALUES ($1, $2, $3, $4, now() + interval '1 day')`,
      [extra, editor.auth.userId, Buffer.from(`extra-${extra}`), editor.auth.familyId],
    );
    const rotated = await auth.changePassword(
      { currentPassword: password, newPassword: 'SecurityPass-67890' },
      editor.auth,
      meta,
    );
    expect(rotated.token).toBeTruthy();
    const current = await pool.query<{ token_hash: Buffer; revoked_at: Date | null }>(
      'SELECT token_hash, revoked_at FROM sessions WHERE id = $1',
      [editor.auth.sessionId],
    );
    expect(current.rows[0]?.revoked_at).toBeNull();
    expect(Buffer.compare(current.rows[0]!.token_hash, hashSecret(rotated.token))).toBe(0);
    const revoked = await pool.query<{ count: string }>(
      'SELECT count(*)::text AS count FROM sessions WHERE user_id = $1 AND id = $2 AND revoked_at IS NOT NULL',
      [editor.auth.userId, extra],
    );
    expect(Number(revoked.rows[0]?.count)).toBe(1);
    const audit = await pool.query<{ count: string }>(
      "SELECT count(*)::text AS count FROM audit_logs WHERE action = 'auth.password.set' AND actor_user_id = $1",
      [editor.auth.userId],
    );
    expect(Number(audit.rows[0]?.count)).toBe(1);
    // 旧密码失效、新密码可验证（通过再次 change 的 401 路径确认旧密码已不可用）。
    await expect(
      auth.changePassword(
        { currentPassword: password, newPassword: 'SecurityPass-11111' },
        editor.auth,
        meta,
      ),
    ).rejects.toMatchObject({ code: 'INVALID_CREDENTIALS' });
  });

  it('登出全部设备：默认保留当前；keepCurrent=false 含当前会话', async () => {
    const extra1 = crypto.randomUUID();
    const extra2 = crypto.randomUUID();
    for (const id of [extra1, extra2]) {
      await pool.query(
        `INSERT INTO sessions (id, user_id, token_hash, active_family_id, expires_at)
         VALUES ($1, $2, $3, $4, now() + interval '1 day')`,
        [id, editor.auth.userId, Buffer.from(`extra-${id}`), editor.auth.familyId],
      );
    }
    const kept = await auth.revokeAllSessions({ keepCurrent: true }, editor.auth, meta);
    expect(kept.revoked).toBeGreaterThanOrEqual(2);
    const current = await pool.query<{ revoked_at: Date | null }>(
      'SELECT revoked_at FROM sessions WHERE id = $1',
      [editor.auth.sessionId],
    );
    expect(current.rows[0]?.revoked_at).toBeNull();
    const all = await auth.revokeAllSessions({ keepCurrent: false }, editor.auth, meta);
    expect(all.revoked).toBeGreaterThanOrEqual(1);
    const currentAfter = await pool.query<{ revoked_at: Date | null }>(
      'SELECT revoked_at FROM sessions WHERE id = $1',
      [editor.auth.sessionId],
    );
    expect(currentAfter.rows[0]?.revoked_at).not.toBeNull();
  });

  it('恢复码轮换：密码/恢复码验证，旧码失效且新 10 组仅本次返回', async () => {
    const code = editor.recoveryCodes[1]!;
    const rotated = await auth.rotateRecoveryCodesVerified(
      { recoveryCode: code },
      editor.auth,
      meta,
    );
    expect(rotated.codes).toHaveLength(10);
    const remaining = await pool.query<{ count: string }>(
      'SELECT count(*)::text AS count FROM recovery_codes WHERE user_id = $1 AND used_at IS NULL',
      [editor.auth.userId],
    );
    expect(Number(remaining.rows[0]?.count)).toBe(10);
    await expect(
      auth.rotateRecoveryCodesVerified({ recoveryCode: code }, editor.auth, meta),
    ).rejects.toMatchObject({ code: 'INVALID_CREDENTIALS' });
    await expect(
      auth.rotateRecoveryCodesVerified({ password: 'not-the-password' }, editor.auth, meta),
    ).rejects.toMatchObject({ code: 'INVALID_CREDENTIALS' });
  });

  it('退出家庭：owner 409、成员成功清 activeFamily/审计/通知', async () => {
    const owner = await ownerSnapshot();
    await expect(familyService.leaveFamily(owner.session, meta)).rejects.toMatchObject({
      code: 'LAST_OWNER_REQUIRED',
      statusCode: 409,
    });
    const before = await pool.query<{ active_family_id: string | null }>(
      'SELECT active_family_id FROM sessions WHERE id = $1',
      [target.auth.sessionId],
    );
    expect(before.rows[0]?.active_family_id).not.toBeNull();
    await familyService.leaveFamily(target.auth, meta);
    const member = await pool.query('SELECT 1 FROM family_members WHERE id = $1', [target.auth.memberId]);
    expect(member.rowCount).toBe(0);
    const session = await pool.query<{ active_family_id: string | null }>(
      'SELECT active_family_id FROM sessions WHERE id = $1',
      [target.auth.sessionId],
    );
    expect(session.rows[0]?.active_family_id).toBeNull();
    const audit = await pool.query<{ count: string }>(
      "SELECT count(*)::text AS count FROM audit_logs WHERE action = 'family.member.leave' AND actor_user_id = $1",
      [target.auth.userId],
    );
    expect(Number(audit.rows[0]?.count)).toBe(1);
    const notice = await pool.query<{ count: string }>(
      "SELECT count(*)::text AS count FROM notifications WHERE dedupe_key = 'family.member_left:' || $1",
      [target.auth.memberId],
    );
    expect(Number(notice.rows[0]?.count)).toBe(1);
  });

  it('所有权转移：双审计+通知、目标升 owner、幂等重放不重复写审计', async () => {
    // 前置守卫：本套件前序用例可能遗留多个 owner（历史 transferOwner 用例），归一为唯一 owner。
    await pool.query(
      `UPDATE family_members SET role = 'admin'
        WHERE family_id = (SELECT id FROM families WHERE deleted_at IS NULL LIMIT 1)
          AND role = 'owner'
          AND user_id <> (SELECT owner_user_id FROM families WHERE deleted_at IS NULL LIMIT 1)`,
    );
    const owner = await ownerSnapshot();
    const targetMemberId = (await joinAs('editor', 'transfer-target', '转移目标')).auth.memberId!;
    await familyService.transferOwnership(owner.session, targetMemberId, meta);
    const family = await pool.query<{ owner_user_id: string }>(
      'SELECT owner_user_id FROM families WHERE id = $1',
      [owner.familyId],
    );
    const targetRow = await pool.query<{ user_id: string; role: string }>(
      'SELECT user_id, role FROM family_members WHERE id = $1',
      [targetMemberId],
    );
    expect(family.rows[0]?.owner_user_id).toBe(targetRow.rows[0]?.user_id);
    expect(targetRow.rows[0]?.role).toBe('owner');
    const callerRow = await pool.query<{ role: string }>(
      'SELECT role FROM family_members WHERE id = $1',
      [owner.memberId],
    );
    expect(callerRow.rows[0]?.role).toBe('admin');
    const audits = await pool.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM audit_logs
        WHERE family_id = $1 AND action IN ('family.owner_transfer', 'family.member.role_changed')`,
      [owner.familyId],
    );
    const countBefore = Number(audits.rows[0]?.count);
    expect(countBefore).toBeGreaterThanOrEqual(3);

    // 幂等重放：家庭已是目标 owner、调用者已 admin → 成功且不重复写审计/通知。
    await familyService.transferOwnership(owner.session, targetMemberId, meta);
    const auditsAfter = await pool.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM audit_logs
        WHERE family_id = $1 AND action IN ('family.owner_transfer', 'family.member.role_changed')`,
      [owner.familyId],
    );
    expect(Number(auditsAfter.rows[0]?.count)).toBe(countBefore);
    // 转移给自己 → 422。
    await expect(
      familyService.transferOwnership(owner.session, owner.memberId, meta),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED', statusCode: 422 });
  });
});

describe('账号体系：密码主路径、step-up、添加 Passkey 与运维恢复', () => {
  it('账号摘要返回用户名/密码状态/Passkey/会话/恢复状态，仅本人可见', async () => {
    const joined = await joinAs('viewer', 'account-summary-user', 'Account Summary');
    const account = await auth.describeAccount(joined.auth);
    const user = account.user as { loginId: string; createdAt: string };
    expect(user.loginId).toBe('account-summary-user');
    expect(typeof user.createdAt).toBe('string');
    expect(account.passwordSet).toBe(true);
    expect((account.passkeys as unknown[]).length).toBe(1);
    expect((account.sessions as unknown[]).length).toBeGreaterThanOrEqual(1);
    expect((account.recovery as { codesRemaining: number }).codesRemaining).toBe(10);
    expect((account.stepUp as { active: boolean }).active).toBe(false);
    // 时间统一按家庭时区展示：摘要必须带时区字段（无家庭时回退个人时区）。
    expect(typeof account.timezone).toBe('string');
    // 会话设备展示字段：友好设备名永不直出原始 UA。
    const sessions = account.sessions as Array<{
      deviceName?: string;
      deviceKind?: string;
      deviceLabel: string | null;
    }>;
    expect(sessions.length).toBeGreaterThanOrEqual(1);
    for (const row of sessions) {
      expect(typeof row.deviceName).toBe('string');
      expect(row.deviceName).not.toContain('Mozilla');
      expect(['phone', 'tablet', 'desktop', 'unknown']).toContain(row.deviceKind);
    }
  });

  it('恢复码按可用/格式/到期拆分：过期旧格式不计入可用，旧格式子集不与总数相加', async () => {
    const joined = await joinAs('viewer', 'legacy-recovery-user', 'Legacy Recovery');
    const user = await pool.query<{ id: string }>('SELECT id FROM users WHERE login_id = $1', [
      'legacy-recovery-user',
    ]);
    const userId = user.rows[0]!.id;
    const unusedIds = async () =>
      (
        await pool.query<{ id: string }>(
          'SELECT id FROM recovery_codes WHERE user_id = $1 AND used_at IS NULL ORDER BY created_at',
          [userId],
        )
      ).rows.map((row) => row.id);

    // 3 组改成已过期的旧格式：兼容字段仍计 10，但可用只剩 7 组新格式。
    // 恢复状态按服务注入的确定性时钟（clockNow）判定可用性，因此到期时间必须以该时钟为基准。
    const ids = await unusedIds();
    for (const [index, id] of ids.slice(0, 3).entries()) {
      await pool.query(
        `UPDATE recovery_codes
            SET hash_kind = 'sha256', code_hash_text = NULL, code_hash = $2,
                expires_at = '2026-11-01T00:00:00Z'::timestamptz
          WHERE id = $1`,
        [id, Buffer.from(`legacy-expired-${index}`)],
      );
    }
    let account = await auth.describeAccount(joined.auth);
    let recovery = account.recovery as {
      codesRemaining: number;
      legacyCodesRemaining: number;
      availableCount: number;
      legacyAvailableCount: number;
      modernAvailableCount: number;
      format: string;
      expiresAt: string | null;
      legacyExpiresAt: string | null;
    };
    expect(recovery.codesRemaining).toBe(10);
    expect(recovery.legacyCodesRemaining).toBe(3);
    expect(recovery.availableCount).toBe(7);
    expect(recovery.legacyAvailableCount).toBe(0);
    expect(recovery.modernAvailableCount).toBe(7);
    expect(recovery.format).toBe('modern');
    expect(recovery.expiresAt).toBeNull();
    expect(recovery.legacyExpiresAt).toBeNull();

    // 再把 2 组可用码改成未过期旧格式：可用不变，格式变 mixed，并暴露最早旧码到期。
    for (const [index, id] of ids.slice(3, 5).entries()) {
      await pool.query(
        `UPDATE recovery_codes
            SET hash_kind = 'sha256', code_hash_text = NULL, code_hash = $2,
                expires_at = '2026-12-09T00:00:00Z'::timestamptz
          WHERE id = $1`,
        [id, Buffer.from(`legacy-live-${index}`)],
      );
    }
    account = await auth.describeAccount(joined.auth);
    recovery = account.recovery as typeof recovery;
    expect(recovery.availableCount).toBe(7);
    expect(recovery.legacyAvailableCount).toBe(2);
    expect(recovery.modernAvailableCount).toBe(5);
    expect(recovery.format).toBe('mixed');
    expect(recovery.legacyExpiresAt).not.toBeNull();
    expect(recovery.expiresAt).not.toBeNull();
  });

  it('注册必须设置强密码：常见弱密码/连续序列在创建账号前被拒绝', async () => {
    await expect(
      auth.finishRegistration(
        {
          challengeId: '00000000-0000-4000-8000-000000000000',
          credential: { id: 'weak' },
          displayName: 'Weak',
          loginId: 'weak-password-user',
          password: '123456789012',
        },
        meta,
      ),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    const row = await pool.query('SELECT 1 FROM users WHERE login_id = $1', ['weak-password-user']);
    expect(row.rowCount).toBe(0);
  });

  it('添加 Passkey 需要 step-up；当前密码重验成功后新凭据可列出且旧凭据保留', async () => {
    const joined = await joinAs('viewer', 'add-passkey-user', 'Add Passkey');
    await expect(auth.beginAddPasskey({}, joined.auth, meta)).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });

    const begin = await auth.beginAddPasskey(
      { currentPassword: 'InvitedPass-12345' },
      joined.auth,
      meta,
    );
    // 密码重验在 begin 内写入 step_up_at；finish 使用重新解析后的会话快照。
    const refreshed = (await resolver.resolve({
      cookieHeader: `${SESSION_COOKIE_NAME}=${joined.session.token}`,
    }))!;
    expect(refreshed.stepUpAt).not.toBeNull();
    const finished = await auth.finishAddPasskey(
      { challengeId: begin.challengeId, credential: { id: 'add-device' }, label: '这台 Windows 电脑' },
      refreshed,
      meta,
    );
    expect(finished.passkey.deviceName).toBe('这台 Windows 电脑');
    expect(finished.passkey.createdVia).toBe('device_add');
    const list = await auth.listPasskeys(refreshed);
    expect(list.passkeys).toHaveLength(2);
    expect(list.passkeys.some((passkey) => passkey.deviceName === '这台 Windows 电脑')).toBe(true);
  });

  it('Passkey step-up 成功后会话获得 5 分钟窗口；无 Passkey 账号不能 step-up', async () => {
    const joined = await joinAs('viewer', 'stepup-user', 'Step Up');
    const begin = await auth.beginStepUp(joined.auth);
    const credentialRow = await pool.query<{ credential_id: Buffer }>(
      'SELECT credential_id FROM passkeys WHERE user_id = $1 AND revoked_at IS NULL LIMIT 1',
      [joined.session.userId],
    );
    const credential = { id: bufferToBase64Url(credentialRow.rows[0]!.credential_id) };
    const result = await auth.finishStepUp(
      { challengeId: begin.challengeId, credential },
      joined.auth,
      meta,
    );
    expect(Date.parse(result.stepUpAt)).toBe(clockNow.getTime());
    const refreshed = (await resolver.resolve({
      cookieHeader: `${SESSION_COOKIE_NAME}=${joined.session.token}`,
    }))!;
    expect(refreshed.stepUpAt).not.toBeNull();
    expect(refreshed.stepUpMethod).toBe('passkey');

    const noPasskeyUserId = '00000000-0000-4000-8000-000000000001';
    await pool.query(
      'INSERT INTO users (id, login_id, display_name) VALUES ($1, $2, $3)',
      [noPasskeyUserId, 'no-passkey-user', 'No Passkey'],
    );
    await expect(
      auth.beginStepUp({
        sessionId: '00000000-0000-4000-8000-000000000002',
        userId: noPasskeyUserId,
        familyId: null,
        memberId: null,
        role: null,
      }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('撤销最后一个 Passkey 在已设置密码时允许，并软删除保留审计行', async () => {
    const joined = await joinAs('viewer', 'delete-passkey-user', 'Delete Passkey');
    const list = await auth.listPasskeys(joined.auth);
    const target = list.passkeys[0]!;
    await auth.revokePasskey(target.id, {}, joined.auth, meta);
    const afterList = await auth.listPasskeys(joined.auth);
    expect(afterList.passkeys).toHaveLength(0);
    const row = await pool.query<{ revoked_at: Date | null }>(
      'SELECT revoked_at FROM passkeys WHERE id = $1',
      [target.id],
    );
    expect(row.rows[0]?.revoked_at).not.toBeNull();
  });

  it('恢复码重置密码时可同时注册新 Passkey，并吊销旧会话', async () => {
    const joined = await joinAs('viewer', 'recovery-passkey-user', 'Recovery Passkey');
    const loginId = 'recovery-passkey-user';
    const recoveryCode = joined.recoveryCodes[0]!;
    const begin = await auth.beginRecoveryPasskey({ loginId, recoveryCode }, meta);
    const changed = await auth.changeByRecovery(
      {
        loginId,
        recoveryCode,
        newPassword: 'RecoveredPass-12345',
        newPasskey: { challengeId: begin.challengeId, credential: { id: 'recovered' } },
      },
      meta,
    );
    expect(changed.session.userId).toBe(joined.session.userId);
    const passkeys = await auth.listPasskeys(
      (await resolver.resolve({
        cookieHeader: `${SESSION_COOKIE_NAME}=${changed.session.token}`,
      }))!,
    );
    expect(passkeys.passkeys).toHaveLength(2);
    await expect(
      resolver.resolve({ cookieHeader: `${SESSION_COOKIE_NAME}=${joined.session.token}` }),
    ).rejects.toMatchObject({ code: 'SESSION_REVOKED' });
  });

  it('运维一次性恢复：token 单次有效，设置新密码并吊销全部旧会话', async () => {
    const joined = await joinAs('viewer', 'ops-recovery-user', 'Ops Recovery');
    const loginId = 'ops-recovery-user';
    const grant = await auth.issueOpsRecoveryGrant({
      loginId,
      issuedBy: 'ops-test',
      reason: '用户丢失全部设备与恢复码，已离线核实身份',
    });
    expect(grant.token.length).toBeGreaterThanOrEqual(32);
    const consumed = await auth.consumeOpsRecovery(
      { token: grant.token, newPassword: 'OpsRecovered-12345' },
      meta,
    );
    expect(consumed.session.userId).toBe(joined.session.userId);
    const session = (await resolver.resolve({
      cookieHeader: `${SESSION_COOKIE_NAME}=${consumed.session.token}`,
    }))!;
    expect(session.authMethod).toBe('ops_recovery');
    await expect(
      resolver.resolve({ cookieHeader: `${SESSION_COOKIE_NAME}=${joined.session.token}` }),
    ).rejects.toMatchObject({ code: 'SESSION_REVOKED' });
    const login = await auth.passwordLogin(
      { loginId, password: 'OpsRecovered-12345' },
      { ...meta, ip: '203.0.113.77' },
    );
    expect(login.session.userId).toBe(joined.session.userId);

    await expect(
      auth.consumeOpsRecovery({ token: grant.token, newPassword: 'AnotherPass-12345' }, meta),
    ).rejects.toMatchObject({ code: 'RECOVERY_CODE_INVALID' });
    const audit = await pool.query(
      "SELECT 1 FROM audit_logs WHERE action = 'auth.account.ops_recovery.consumed' AND entity_id = $1",
      [joined.session.userId],
    );
    expect(audit.rowCount).toBeGreaterThanOrEqual(1);
  });
});


describe('运维修正用户名（仅 CLI）', () => {
  it('修正后旧用户名不可登录、新用户名可登录，并写审计；占用冲突 409', async () => {
    const joined = await joinAs('viewer', 'rename-old-user', 'Rename Old');
    const renamed = await auth.opsRenameLoginId({
      loginId: 'rename-old-user',
      newLoginId: 'rename-new-user',
      operator: 'ops-test',
      reason: '用户注册时拼写错误，已离线核实',
    });
    expect(renamed.previousLoginId).toBe('rename-old-user');
    expect(renamed.loginId).toBe('rename-new-user');
    await expect(
      auth.passwordLogin({ loginId: 'rename-old-user', password: 'InvitedPass-12345' }, meta),
    ).rejects.toMatchObject({ code: 'INVALID_CREDENTIALS' });
    const login = await auth.passwordLogin(
      { loginId: 'rename-new-user', password: 'InvitedPass-12345' },
      meta,
    );
    expect(login.session.userId).toBe(joined.session.userId);
    const audit = await pool.query(
      "SELECT summary FROM audit_logs WHERE action = 'auth.account.username.changed' AND entity_id = $1",
      [joined.session.userId],
    );
    expect(audit.rowCount).toBe(1);
    expect((audit.rows[0]!.summary as { loginId: string }).loginId).toBe('rename-new-user');

    await joinAs('viewer', 'rename-occupied-user', 'Rename Occupied');
    await expect(
      auth.opsRenameLoginId({
        loginId: 'rename-new-user',
        newLoginId: 'rename-occupied-user',
        operator: 'ops-test',
        reason: '测试唯一冲突',
      }),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
  });
});
