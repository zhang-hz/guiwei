/**
 * 认证/家庭真实链路行为用例（P3a 后端已落地）。
 *
 * 链路：真实 PostgreSQL（本机 5432 SSH 隧道，仓库外 secrets）+ 真实 HTTP 监听 + 数据库 Cookie 会话解析。
 * WebAuthn 成功链路需要真实认证器，留给浏览器 E2E/真机；本套覆盖密码/恢复码/会话/邀请/成员/偏好等
 * 可在 API 层完整驱动的高价值行为，以及 Passkey begin/finish 的错误路径契约。
 *
 * 运行（仓库根目录，先确保 dev DB 隧道已建立）：
 *   pnpm -w exec vitest run --config tests/security/auth/vitest.real-link.config.ts
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { SESSION_COOKIE_NAME } from './fixtures.ts';
import {
  createClientForToken,
  createInvitation,
  createMemberSession,
  createRealApiContext,
  createSession,
  insertRecoveryCode,
  readFamilyVersion,
  setInvitationState,
  setSessionExpiry,
  type RealApiContext,
} from '../../../apps/api/test/support/real-link-api-context.ts';

let context: RealApiContext;

beforeAll(async () => {
  context = await createRealApiContext();
}, 120_000);

afterAll(async () => {
  await context?.close();
});

/** 读取 Problem.code。 */
function codeOf(response: { problem?: { code?: string } }): string | undefined {
  return response.problem?.code;
}

describe('真实链路：认证与会话', () => {
  it('注册 begin（邀请路径）返回 WebAuthn 创建选项', async () => {
    const invitation = await createInvitation(context, { role: 'editor' });
    const client = createClientForToken(context);
    const response = await client.post<Record<string, unknown>>('/auth/register/begin', {
      body: { inviteToken: invitation.token },
    });
    expect(response.status).toBe(200);
    expect(typeof response.body.challengeId).toBe('string');
    expect(typeof response.body.options).toBe('object');
    expect(typeof response.body.expiresAt).toBe('string');
    expect(response.body.bootstrap).toBeTypeOf('boolean');
  });

  it('已有家庭时无邀请注册返回 403 BOOTSTRAP_CLOSED', async () => {
    const client = createClientForToken(context);
    const response = await client.post('/auth/register/begin', { body: {} });
    expect(response.status).toBe(403);
    expect(codeOf(response)).toBe('BOOTSTRAP_CLOSED');
  });

  it('Passkey 登录 begin 返回挑战形状', async () => {
    const client = createClientForToken(context);
    const begin = await client.post<Record<string, unknown>>('/auth/passkey/begin', { body: {} });
    expect(begin.status).toBe(200);
    expect(typeof begin.body.challengeId).toBe('string');
  });

  it('无效 challenge finish 返回 401 AUTH_CHALLENGE_INVALID', async () => {
    const client = createClientForToken(context);
    const finish = await client.post('/auth/passkey/finish', {
      body: { challengeId: 'invalid-challenge-id', credential: {} },
    });
    expect(finish.status).toBe(401);
    expect(codeOf(finish)).toBe('AUTH_CHALLENGE_INVALID');
  });

  it('未登录访问会话/家庭/偏好统一 401 AUTH_REQUIRED', async () => {
    const client = createClientForToken(context);
    for (const path of ['/auth/session', '/family', '/family/members', '/me/preferences']) {
      const response = await client.get(path);
      expect(response.status).toBe(401);
      expect(codeOf(response)).toBe('AUTH_REQUIRED');
    }
  });

  it('密码错误返回统一 401 INVALID_CREDENTIALS（不区分账号是否存在）', async () => {
    const client = createClientForToken(context);
    const unknown = await client.post('/auth/login/password', {
      body: { loginId: 'not-exists@fixture.test', password: 'wrong-password' },
    });
    expect(unknown.status).toBe(401);
    expect(codeOf(unknown)).toBe('INVALID_CREDENTIALS');

    const wrong = await client.post('/auth/login/password', {
      body: { loginId: `fixture-${context.family.userId.slice(0, 8)}`, password: 'wrong-password' },
    });
    expect(wrong.status).toBe(401);
    expect(codeOf(wrong)).toBe('INVALID_CREDENTIALS');
  });

  it('恢复码换新密码后可密码登录，Cookie 安全属性合规，恢复码一次性', async () => {
    const ownerLoginId = `fixture-${context.family.userId.slice(0, 8)}`;
    const recoveryCode = await insertRecoveryCode(context, context.family.userId);
    const anonymous = createClientForToken(context);
    const change = await anonymous.post('/auth/recovery/change', {
      body: { loginId: ownerLoginId, recoveryCode, newPassword: 'new-password-123456' },
      idempotencyKey: `real-link-recovery-${context.family.userId}`,
    });
    expect(change.status).toBe(200);
    const changeCookie = change.headers.getSetCookie().find((value) => value.startsWith(SESSION_COOKIE_NAME));
    expect(changeCookie).toBeTruthy();
    expect(changeCookie).toContain('HttpOnly');
    expect(changeCookie).toContain('Secure');
    expect(changeCookie).toContain('SameSite=Lax');
    expect(changeCookie).toContain('Path=/');

    // 恢复码一次性：同码再次 change → 401 RECOVERY_CODE_INVALID（task-57 已修复，下方为回归断言）。

    // 新密码登录成功并返回会话 Cookie
    const loginClient = createClientForToken(context);
    const login = await loginClient.post('/auth/login/password', {
      body: { loginId: ownerLoginId, password: 'new-password-123456' },
    });
    expect(login.status).toBe(200);
    const session = await loginClient.get('/auth/session');
    expect(session.status).toBe(200);
  });

  it('已消费恢复码再次 change 返回 401 RECOVERY_CODE_INVALID', async () => {
    const ownerLoginId = `fixture-${context.family.userId.slice(0, 8)}`;
    const recoveryCode = await insertRecoveryCode(context, context.family.userId);
    const client = createClientForToken(context);
    const first = await client.post('/auth/recovery/change', {
      body: { loginId: ownerLoginId, recoveryCode, newPassword: 'another-password-123456' },
      idempotencyKey: `real-link-recovery-once-${context.family.userId}`,
    });
    expect(first.status).toBe(200);
    const reuse = await createClientForToken(context).post('/auth/recovery/change', {
      body: { loginId: ownerLoginId, recoveryCode, newPassword: 'third-password-123456' },
      idempotencyKey: `real-link-recovery-reuse-${context.family.userId}`,
    });
    expect(reuse.status).toBe(401);
    expect(codeOf(reuse)).toBe('RECOVERY_CODE_INVALID');
  });

  it('会话吊销：自己吊销后旧 Cookie 失效；吊销他人会话 404', async () => {
    const ownerSession = await createSession(context, {
      userId: context.family.userId,
      familyId: context.family.familyId,
      memberId: context.family.memberId,
      role: 'owner',
    });
    const ownerClient = createClientForToken(context, ownerSession.token);
    expect((await ownerClient.get('/auth/session')).status).toBe(200);

    const victim = await createMemberSession(context, 'editor');
    const revokeOther = await ownerClient.delete(`/auth/sessions/${victim.sessionId}`);
    expect(revokeOther.status).toBe(404);

    const revokeOwn = await ownerClient.delete(`/auth/sessions/${ownerSession.sessionId}`);
    // ADR-160：无响应体操作统一 204 No Content。
    expect(revokeOwn.status).toBe(204);
    expect(revokeOwn.body).toBeUndefined();
    const afterRevoke = await ownerClient.get('/auth/session');
    expect(afterRevoke.status).toBe(401);
  });

  it('已吊销会话返回 SESSION_REVOKED', async () => {
    const session = await createSession(context, {
      userId: context.family.userId,
      familyId: context.family.familyId,
      memberId: context.family.memberId,
      role: 'owner',
    });
    const client = createClientForToken(context, session.token);
    await client.delete(`/auth/sessions/${session.sessionId}`);
    const afterRevoke = await client.get('/auth/session');
    expect(codeOf(afterRevoke)).toBe('SESSION_REVOKED');
  });

  it('会话过期后返回 401', async () => {
    const session = await createSession(context, {
      userId: context.family.userId,
      familyId: context.family.familyId,
      memberId: context.family.memberId,
      role: 'owner',
    });
    const client = createClientForToken(context, session.token);
    expect((await client.get('/auth/session')).status).toBe(200);
    await setSessionExpiry(context, session.sessionId, new Date(Date.now() - 60_000));
    const expired = await client.get('/auth/session');
    expect(expired.status).toBe(401);
  });

  it('过期会话返回 SESSION_REVOKED', async () => {
    const session = await createSession(context, {
      userId: context.family.userId,
      familyId: context.family.familyId,
      memberId: context.family.memberId,
      role: 'owner',
    });
    const client = createClientForToken(context, session.token);
    await setSessionExpiry(context, session.sessionId, new Date(Date.now() - 60_000));
    const expired = await client.get('/auth/session');
    expect(codeOf(expired)).toBe('SESSION_REVOKED');
  });

  it('登出后旧 Cookie 失效', async () => {
    const session = await createSession(context, {
      userId: context.family.userId,
      familyId: context.family.familyId,
      memberId: context.family.memberId,
      role: 'owner',
    });
    const client = createClientForToken(context, session.token);
    const logout = await client.post('/auth/logout', { body: {} });
    // ADR-160：无响应体操作统一 204 No Content。
    expect(logout.status).toBe(204);
    expect(logout.body).toBeUndefined();
    const after = await client.get('/auth/session');
    expect(after.status).toBe(401);
  });
});

describe('真实链路：邀请生命周期', () => {
  it('已知 token 预校验 200 + valid/role', async () => {
    const invitation = await createInvitation(context, { role: 'editor' });
    const client = createClientForToken(context);
    const preview = await client.get<Record<string, unknown>>(`/auth/invite/${invitation.token}`);
    expect(preview.status).toBe(200);
    expect(preview.body.valid).toBe(true);
    expect(preview.body.role).toBe('editor');
    expect(typeof preview.body.familyName).toBe('string');
  });

  it('未知邀请 token 预校验返回 404', async () => {
    const client = createClientForToken(context);
    const unknown = await client.get('/auth/invite/unknown-token-0123456789abcdef');
    expect(unknown.status).toBe(404);
  });

  it('过期/用尽/撤销邀请预校验 200 + valid=false + reason', async () => {
    const client = createClientForToken(context);
    const expired = await createInvitation(context);
    await setInvitationState(context, expired.invitationId, { expiresAt: new Date(Date.now() - 60_000) });
    const expiredPreview = await client.get<Record<string, unknown>>(`/auth/invite/${expired.token}`);
    expect(expiredPreview.status).toBe(200);
    expect(expiredPreview.body).toMatchObject({ valid: false, reason: 'expired' });

    const exhausted = await createInvitation(context, { maxUses: 1 });
    await setInvitationState(context, exhausted.invitationId, { usedCount: 1 });
    const exhaustedPreview = await client.get<Record<string, unknown>>(`/auth/invite/${exhausted.token}`);
    expect(exhaustedPreview.status).toBe(200);
    expect(exhaustedPreview.body).toMatchObject({ valid: false, reason: 'exhausted' });

    const revoked = await createInvitation(context);
    await setInvitationState(context, revoked.invitationId, { revokedAt: new Date() });
    const revokedPreview = await client.get<Record<string, unknown>>(`/auth/invite/${revoked.token}`);
    expect(revokedPreview.status).toBe(200);
    expect(revokedPreview.body).toMatchObject({ valid: false, reason: 'revoked' });
  });

  it('接受邀请缺 Idempotency-Key → 422；无效邀请 → 410 INVITE_INVALID', async () => {
    const invitation = await createInvitation(context);
    const client = createClientForToken(context);
    const missingKey = await client.post(`/auth/invite/${invitation.token}/accept`, {
      body: { loginId: 'accept-user@fixture.test', password: 'password-123456' },
    });
    expect(missingKey.status).toBe(422);

    const invalid = await client.post('/auth/invite/unknown-token-0123456789abcdef/accept', {
      body: { loginId: 'accept-user-2@fixture.test', password: 'password-123456' },
      idempotencyKey: 'real-link-invalid-invite',
    });
    expect(invalid.status).toBe(410);
    expect(codeOf(invalid)).toBe('INVITE_INVALID');
  });

  it('创建邀请角色上限：admin/owner 不可授予（422 VALIDATION_FAILED）', async () => {
    const ownerSession = await createSession(context, {
      userId: context.family.userId,
      familyId: context.family.familyId,
      memberId: context.family.memberId,
      role: 'owner',
    });
    const ownerClient = createClientForToken(context, ownerSession.token);
    const response = await ownerClient.post('/family/invitations', {
      body: { role: 'admin', ttlDays: 7, maxUses: 1 },
    });
    expect(response.status).toBe(422);
    expect(codeOf(response)).toBe('VALIDATION_FAILED');
  });
});

describe('真实链路：家庭与成员', () => {
  it('PATCH /family 缺 If-Match 返回 428 PRECONDITION_REQUIRED', async () => {
    const ownerSession = await createSession(context, {
      userId: context.family.userId,
      familyId: context.family.familyId,
      memberId: context.family.memberId,
      role: 'owner',
    });
    const ownerClient = createClientForToken(context, ownerSession.token);
    const missing = await ownerClient.patch('/family', { body: { name: '新名字' } });
    expect(missing.status).toBe(428);
    expect(codeOf(missing)).toBe('PRECONDITION_REQUIRED');
  });

  it('PATCH /family 过期版本 → 409 CONFLICT（含 current/currentVersion）', async () => {
    const ownerSession = await createSession(context, {
      userId: context.family.userId,
      familyId: context.family.familyId,
      memberId: context.family.memberId,
      role: 'owner',
    });
    const ownerClient = createClientForToken(context, ownerSession.token);
    const currentVersion = await readFamilyVersion(context);
    const stale = await ownerClient.patch('/family', {
      body: { name: '新名字' },
      ifMatch: `W/"${currentVersion + 5}"`,
    });
    expect(stale.status).toBe(409);
    expect(codeOf(stale)).toBe('CONFLICT');
  });

  it('If-Match 冲突响应带 current/currentVersion', async () => {
    const ownerSession = await createSession(context, {
      userId: context.family.userId,
      familyId: context.family.familyId,
      memberId: context.family.memberId,
      role: 'owner',
    });
    const ownerClient = createClientForToken(context, ownerSession.token);
    const currentVersion = await readFamilyVersion(context);
    const stale = await ownerClient.patch('/family', {
      body: { name: '新名字' },
      ifMatch: String(currentVersion + 7),
    });
    const problem = stale.problem as unknown as Record<string, unknown>;
    expect(problem.current).toBeDefined();
    expect(problem.currentVersion).toBeDefined();
  });

  it('PATCH /family 正确 If-Match 成功且 version 递增', async () => {
    const ownerSession = await createSession(context, {
      userId: context.family.userId,
      familyId: context.family.familyId,
      memberId: context.family.memberId,
      role: 'owner',
    });
    const ownerClient = createClientForToken(context, ownerSession.token);
    const before = await readFamilyVersion(context);
    const patched = await ownerClient.patch('/family', {
      body: { name: '真实链路家庭' },
      ifMatch: `W/"${before}"`,
    });
    expect(patched.status).toBe(200);
    const after = await readFamilyVersion(context);
    expect(after).toBe(before + 1);
  });

  it('授予 admin 仅 owner 可执行（admin 自行授予 admin → 403）', async () => {
    const ownerSession = await createSession(context, {
      userId: context.family.userId,
      familyId: context.family.familyId,
      memberId: context.family.memberId,
      role: 'owner',
    });
    const ownerClient = createClientForToken(context, ownerSession.token);
    const admin = await createMemberSession(context, 'admin');

    const editor = await createMemberSession(context, 'editor');
    const promote = await ownerClient.patch(`/family/members/${editor.memberId}`, {
      body: { role: 'admin' },
    });
    expect(promote.status).toBe(200);

    const adminClient = createClientForToken(context, admin.token);
    const editor2 = await createMemberSession(context, 'editor');
    const forbidden = await adminClient.patch(`/family/members/${editor2.memberId}`, {
      body: { role: 'admin' },
    });
    expect(forbidden.status).toBe(403);
    expect(codeOf(forbidden)).toBe('FORBIDDEN');
  });

  it('last owner 降级返回 409 LAST_OWNER_REQUIRED', async () => {
    const ownerSession = await createSession(context, {
      userId: context.family.userId,
      familyId: context.family.familyId,
      memberId: context.family.memberId,
      role: 'owner',
    });
    const ownerClient = createClientForToken(context, ownerSession.token);
    const demoteOwner = await ownerClient.patch(`/family/members/${context.family.memberId}`, {
      body: { role: 'admin' },
    });
    expect(demoteOwner.status).toBe(409);
    expect(codeOf(demoteOwner)).toBe('LAST_OWNER_REQUIRED');
  });

  it('移除成员成功（200/204）', async () => {
    const ownerSession = await createSession(context, {
      userId: context.family.userId,
      familyId: context.family.familyId,
      memberId: context.family.memberId,
      role: 'owner',
    });
    const ownerClient = createClientForToken(context, ownerSession.token);
    const victim = await createMemberSession(context, 'viewer');
    const removed = await ownerClient.delete(`/family/members/${victim.memberId}`);
    // ADR-160：无响应体操作统一 204 No Content。
    expect(removed.status).toBe(204);
    expect(removed.body).toBeUndefined();
    const members = await ownerClient.get<{ items: Array<{ id: string }> }>('/family/members');
    expect(members.status).toBe(200);
    expect(members.body.items.some((member) => member.id === victim.memberId)).toBe(false);
  });

  it('移除成员后其旧会话立即失效（S1 安全回归）', async () => {
    const ownerSession = await createSession(context, {
      userId: context.family.userId,
      familyId: context.family.familyId,
      memberId: context.family.memberId,
      role: 'owner',
    });
    const ownerClient = createClientForToken(context, ownerSession.token);
    const victim = await createMemberSession(context, 'viewer');
    const victimClient = createClientForToken(context, victim.token);
    await ownerClient.delete(`/family/members/${victim.memberId}`);
    const afterRemoval = await victimClient.get('/auth/session');
    expect(afterRemoval.status).toBe(401);
  });

  it('个人偏好 self：recentSearches 更新且成员间互不污染', async () => {
    const ownerSession = await createSession(context, {
      userId: context.family.userId,
      familyId: context.family.familyId,
      memberId: context.family.memberId,
      role: 'owner',
    });
    const ownerClient = createClientForToken(context, ownerSession.token);
    const member = await createMemberSession(context, 'editor');
    const memberClient = createClientForToken(context, member.token);

    const patched = await ownerClient.patch('/me/preferences', {
      body: { recentSearches: ['找剪刀', '找充电器'] },
    });
    expect(patched.status).toBe(200);
    const ownerPrefs = await ownerClient.get<{ preferences: { recentSearches: string[] } }>('/me/preferences');
    expect(ownerPrefs.body.preferences.recentSearches).toEqual(['找剪刀', '找充电器']);
    const memberPrefs = await memberClient.get<{ preferences: { recentSearches: string[] } }>('/me/preferences');
    expect(memberPrefs.body.preferences.recentSearches).toEqual([]);
  });
});

describe('真实链路：恢复码与恢复 Passkey begin', () => {
  it('恢复码轮换返回 10 个且仅本次返回明文', async () => {
    const session = await createSession(context, {
      userId: context.family.userId,
      familyId: context.family.familyId,
      memberId: context.family.memberId,
      role: 'owner',
    });
    const client = createClientForToken(context, session.token);
    const recoveryCode = await insertRecoveryCode(context, context.family.userId);
    const response = await client.post<{ codes: string[] }>('/auth/recovery-codes/rotate', {
      body: { recoveryCode },
    });
    expect(response.status).toBe(200);
    expect(response.body.codes).toHaveLength(10);
    const sessionResponse = await client.get<Record<string, unknown>>('/auth/session');
    expect(sessionResponse.body.recoveryCodes).toBeUndefined();
  });

  it('恢复 Passkey begin：有效恢复码返回挑战形状且可重复（不消费）', async () => {
    const ownerLoginId = `fixture-${context.family.userId.slice(0, 8)}`;
    const recoveryCode = await insertRecoveryCode(context, context.family.userId);
    const anonymous = createClientForToken(context);
    const first = await anonymous.post<Record<string, unknown>>('/auth/recovery/passkey/begin', {
      body: { loginId: ownerLoginId, recoveryCode },
    });
    expect(first.status).toBe(200);
    expect(typeof first.body.challengeId).toBe('string');
    expect(typeof first.body.options).toBe('object');
    const second = await anonymous.post<Record<string, unknown>>('/auth/recovery/passkey/begin', {
      body: { loginId: ownerLoginId, recoveryCode },
    });
    expect(second.status).toBe(200);
    expect(second.body.challengeId).not.toBe(first.body.challengeId);
  });

  it('恢复 Passkey begin：错误恢复码 401、参数非法 422', async () => {
    const ownerLoginId = `fixture-${context.family.userId.slice(0, 8)}`;
    const anonymous = createClientForToken(context);
    const invalidCode = await anonymous.post('/auth/recovery/passkey/begin', {
      body: { loginId: ownerLoginId, recoveryCode: 'AAAA-BBBB' },
    });
    expect(invalidCode.status).toBe(401);
    expect(codeOf(invalidCode)).toBe('RECOVERY_CODE_INVALID');

    const invalidParams = await anonymous.post('/auth/recovery/passkey/begin', {
      body: { loginId: ownerLoginId },
    });
    expect(invalidParams.status).toBe(422);
    expect(codeOf(invalidParams)).toBe('VALIDATION_FAILED');
  });
});
