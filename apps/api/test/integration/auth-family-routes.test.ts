import {
  FamilyResponse,
  InvitationListResponse,
  MemberListResponse,
  PasskeyListResponse,
  PreferencesResponse,
  Problem,
  RecoveryCodesResponse,
  SessionResponse,
  SessionRevokeAllResponse,
} from '@guiwei/shared';
import { hashSecret, normalizeRecoveryCode, type WebAuthnPort } from '@guiwei/backend';
import { createHash } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';

import { createFamilyFixture } from '../../../../packages/backend/test/support/database-fixture';
import { injectJson } from '../../../../tests/helpers/fastify-inject';
import { asInjectable } from '../support/inject-adapter';
import { createApiTestContext, type ApiTestContext } from '../support/api-test-fixture';

/**
 * 认证与家庭域端点级契约与授权测试（L3 路由/传输层）。
 *
 * 与 `packages/backend/test/integration/auth-family.test.ts` 互补：服务层用例证明业务不变量；
 * 本文件从 Fastify inject 层断言请求校验、Problem+JSON 错误码、响应 schema、权限标签矩阵、
 * If-Match、幂等键必填、限流 429 与跨家庭 404（不泄露存在性）。
 *
 * 权威文档：`data-and-api.md` §6.3（幂等）、§6.6（权限标签）、§7.1–7.2（端点契约）；
 * `auth-and-security.md` §6（会话）、§9.6（限流）。
 */

const contexts: ApiTestContext[] = [];

afterEach(async () => {
  while (contexts.length > 0) {
    await contexts.pop()?.close();
  }
});

/** 创建并登记上下文。 */
async function createContext(
  ...args: Parameters<typeof createApiTestContext>
): Promise<ApiTestContext> {
  const context = await createApiTestContext(...args);
  contexts.push(context);
  return context;
}

/** 确定性 WebAuthn 端口：邀请接受新用户分支只需可完成注册校验的任意凭据。 */
function createInviteWebAuthn(): WebAuthnPort {
  let counter = 0;
  return {
    async createRegistrationOptions() {
      return { challenge: 'fake' };
    },
    async verifyRegistration() {
      counter += 1;
      return {
        credentialId: Buffer.from(`invite-credential-${counter}`),
        publicKey: Buffer.from('invite-public-key'),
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
      counter += 1;
      return { newCounter: counter, userVerified: true };
    },
  };
}

/** 为当前家庭插入一条邀请并返回明文 token。 */
async function insertInvitation(context: ApiTestContext, role: 'editor' | 'viewer' = 'viewer'): Promise<string> {
  const token = `invite-${crypto.randomUUID()}`;
  await context.pool.query(
    `INSERT INTO invitations
       (id, family_id, token_hash, token_prefix, role, created_by, expires_at)
     VALUES ($1, $2, $3, $4, $5, $6, now() + interval '1 day')`,
    [
      crypto.randomUUID(),
      context.family.familyId,
      hashSecret(token),
      token.slice(0, 8),
      role,
      context.family.userId,
    ],
  );
  return token;
}

/** 发请求并断言 Problem+JSON 错误码/状态。 */
async function expectProblem(
  context: ApiTestContext,
  request: Parameters<typeof injectJson>[1],
  expectedStatus: number,
  expectedCode: string,
): Promise<void> {
  const response = await injectJson<Record<string, unknown>>(asInjectable(context.app), request);
  expect(response.statusCode).toBe(expectedStatus);
  expect(String(response.headers['content-type'])).toContain('application/problem+json');
  const problem = Problem.parse(response.body);
  expect(problem.code).toBe(expectedCode);
  expect(problem.status).toBe(expectedStatus);
  expect(problem.requestId).toBeTruthy();
}

describe('认证与家庭端点：未登录与权限矩阵', () => {
  it('未登录访问成员端点统一 401 Problem+JSON', async () => {
    const context = await createContext({ session: null });
    for (const [method, url] of [
      ['GET', '/api/v1/family'],
      ['GET', '/api/v1/family/members'],
      ['GET', '/api/v1/me/preferences'],
      ['GET', '/api/v1/auth/session'],
      ['POST', '/api/v1/family'],
    ] as const) {
      await expectProblem(context, { method, url }, 401, 'AUTH_REQUIRED');
    }
    const publicPreview = await injectJson(asInjectable(context.app), {
      method: 'GET',
      url: '/api/v1/auth/invite/invalid-token-1234567890',
    });
    expect(publicPreview.statusCode).toBeGreaterThanOrEqual(400);
    expect(publicPreview.statusCode).toBeLessThan(500);
  });

  it('角色矩阵：读端点全员可读；写端点按角色 403/允许', async () => {
    const owner = await createContext();
    const ownerRead = await injectJson(asInjectable(owner.app), {
      method: 'GET',
      url: '/api/v1/family',
    });
    expect(ownerRead.statusCode).toBe(200);
    const version = FamilyResponse.parse(ownerRead.body).family.version;

    // owner：PATCH 家庭 200（If-Match 正确）、邀请列表 200、成员列表 schema、偏好 schema。
    const ownerPatch = await injectJson(asInjectable(owner.app), {
      method: 'PATCH',
      url: '/api/v1/family',
      payload: { name: 'owner 改名' },
      headers: { 'if-match': String(version) },
    });
    if (ownerPatch.statusCode !== 200) console.log('OWNER_PATCH_BODY=' + JSON.stringify(ownerPatch.body));
    expect(ownerPatch.statusCode).toBe(200);
    const patched = FamilyResponse.parse(ownerPatch.body);
    expect(patched.family.name).toBe('owner 改名');
    expect(patched.family.version).toBe(version + 1);

    const invitations = await injectJson(asInjectable(owner.app), {
      method: 'GET',
      url: '/api/v1/family/invitations',
    });
    expect(invitations.statusCode).toBe(200);

    const members = await injectJson(asInjectable(owner.app), {
      method: 'GET',
      url: '/api/v1/family/members',
    });
    expect(members.statusCode).toBe(200);
    MemberListResponse.parse(members.body);

    const preferences = await injectJson(asInjectable(owner.app), {
      method: 'GET',
      url: '/api/v1/me/preferences',
    });
    expect(preferences.statusCode).toBe(200);
    PreferencesResponse.parse(preferences.body);

    // 非管理角色：读成员 200；PATCH 家庭 / 创建邀请 / 转移所有权 403。
    for (const role of ['admin', 'editor', 'viewer', 'child'] as const) {
      const context = await createContext({ sessionRole: role });
      const read = await injectJson(asInjectable(context.app), {
        method: 'GET',
        url: '/api/v1/family/members',
      });
      expect(read.statusCode).toBe(200);
      MemberListResponse.parse(read.body);

      const write = await injectJson(asInjectable(context.app), {
        method: 'PATCH',
        url: '/api/v1/family',
        payload: { name: `改名-${role}` },
        headers: { 'if-match': '1' },
      });
      const expected = role === 'admin' ? 200 : 403;
      expect(write.statusCode).toBe(expected);
      if (expected === 403) {
        expect(Problem.parse(write.body as Record<string, unknown>).code).toBe('FORBIDDEN');
      }

      if (role !== 'admin') {
        await expectProblem(
          context,
          {
            method: 'POST',
            url: '/api/v1/family/invitations',
            payload: { role: 'viewer', ttlDays: 7, maxUses: 1 },
          },
          403,
          'FORBIDDEN',
        );
        await expectProblem(
          context,
          {
            method: 'POST',
            url: '/api/v1/family/transfer-owner',
            payload: { memberId: context.family.memberId },
          },
          403,
          'FORBIDDEN',
        );
      }
    }
  });

  it('请求体校验失败统一 422 且带字段错误；成员不存在 404', async () => {
    const context = await createContext();
    await expectProblem(
      context,
      { method: 'POST', url: '/api/v1/family', payload: { name: 'x', unknown: true } },
      422,
      'VALIDATION_FAILED',
    );
    await expectProblem(
      context,
      { method: 'POST', url: '/api/v1/family', payload: {} },
      422,
      'VALIDATION_FAILED',
    );
    await expectProblem(
      context,
      {
        method: 'PATCH',
        url: `/api/v1/family/members/${crypto.randomUUID()}`,
        payload: { aiEnabled: false },
      },
      404,
      'NOT_FOUND',
    );
  });

  it('If-Match：缺失 428、过期版本 409、正确版本 200', async () => {
    const context = await createContext();
    const current = await injectJson(asInjectable(context.app), {
      method: 'GET',
      url: '/api/v1/family',
    });
    const version = FamilyResponse.parse(current.body).family.version;

    await expectProblem(
      context,
      { method: 'PATCH', url: '/api/v1/family', payload: { name: '无版本' } },
      428,
      'PRECONDITION_REQUIRED',
    );
    await expectProblem(
      context,
      {
        method: 'PATCH',
        url: '/api/v1/family',
        payload: { name: '过期版本' },
        headers: { 'if-match': '999999' },
      },
      409,
      'CONFLICT',
    );
    const ok = await injectJson(asInjectable(context.app), {
      method: 'PATCH',
      url: '/api/v1/family',
      payload: { name: '正确版本' },
      headers: { 'if-match': String(version) },
    });
    expect(ok.statusCode).toBe(200);
    expect(FamilyResponse.parse(ok.body).family.name).toBe('正确版本');
  });

  it('跨家庭成员/邀请按不存在处理（404，不泄露存在性）', async () => {
    const context = await createContext();
    const other = await createFamilyFixture(context.pool);
    await expectProblem(
      context,
      {
        method: 'PATCH',
        url: `/api/v1/family/members/${other.memberId}`,
        payload: { aiEnabled: true },
      },
      404,
      'NOT_FOUND',
    );
    await expectProblem(
      context,
      { method: 'DELETE', url: `/api/v1/family/members/${other.memberId}` },
      404,
      'NOT_FOUND',
    );
    await expectProblem(
      context,
      { method: 'DELETE', url: `/api/v1/family/invitations/${crypto.randomUUID()}` },
      404,
      'NOT_FOUND',
    );
  });

  it('公开幂等端点缺少 Idempotency-Key 返回 422', async () => {
    const context = await createContext({ session: null });
    await expectProblem(
      context,
      { method: 'POST', url: '/api/v1/auth/invite/invalid-token-1234567890/accept', payload: {} },
      422,
      'VALIDATION_FAILED',
    );
    await expectProblem(
      context,
      {
        method: 'POST',
        url: '/api/v1/auth/recovery/change',
        payload: { loginId: 'some-user', recoveryCode: 'AAAA-AAAA', newPassword: 'new-password-1234' },
      },
      422,
      'VALIDATION_FAILED',
    );
  });

  it('POST /family：缺幂等键 422；带键 201；同键重放不重复；同键异体 409；换键再建 FAMILY_EXISTS', async () => {
    const context = await createContext({ sessionMode: 'no-family' });
    const userId = context.session!.userId;
    const missing = await injectJson<Record<string, unknown>>(asInjectable(context.app), {
      method: 'POST',
      url: '/api/v1/family',
      payload: { name: '首个家庭' },
    });
    expect(missing.statusCode).toBe(422);
    const missingProblem = Problem.parse(missing.body);
    expect(missingProblem.code).toBe('VALIDATION_FAILED');
    expect(missingProblem.errors?.[0]).toMatchObject({ path: 'Idempotency-Key' });

    const key = `family-create-${crypto.randomUUID()}`;
    const created = await injectJson<Record<string, unknown>>(asInjectable(context.app), {
      method: 'POST',
      url: '/api/v1/family',
      headers: { 'idempotency-key': key },
      payload: { name: '首个家庭' },
    });
    expect(created.statusCode).toBe(201);
    const familyBody = FamilyResponse.parse(created.body);
    expect(familyBody.family.name).toBe('首个家庭');

    const storedScope = await context.pool.query<{
      family_id: string | null;
      user_id: string | null;
    }>(
      `SELECT family_id, user_id FROM idempotency_keys
        WHERE endpoint = 'POST /family' AND key = $1`,
      [key],
    );
    // bootstrap 会话没有 scope：幂等作用域仍必须落在当前 userId，而不是 (NULL,NULL) 全局命名空间。
    expect(storedScope.rows[0]?.family_id).toBeNull();
    expect(storedScope.rows[0]?.user_id).toBe(userId);

    const families = await context.pool.query<{ count: string }>(
      'SELECT count(*)::text AS count FROM families WHERE owner_user_id = $1',
      [userId],
    );
    expect(families.rows[0]?.count).toBe('1');
    const member = await context.pool.query<{ id: string }>(
      'SELECT id FROM family_members WHERE user_id = $1',
      [userId],
    );
    expect(member.rows).toHaveLength(1);

    // 首次响应丢失后的真实重试：会话解析器已能从成员关系派生新家庭作用域。
    const sessionId = context.session!.sessionId;
    context.setSession({
      sessionId,
      userId,
      scope: {
        familyId: familyBody.family.id,
        userId,
        memberId: member.rows[0]!.id,
        role: 'owner' as const,
      },
    });

    const replay = await injectJson<Record<string, unknown>>(asInjectable(context.app), {
      method: 'POST',
      url: '/api/v1/family',
      headers: { 'idempotency-key': key },
      payload: { name: '首个家庭' },
    });
    expect(replay.statusCode).toBe(201);
    expect(String(replay.headers['idempotent-replayed'])).toBe('true');
    expect(FamilyResponse.parse(replay.body).family.id).toBe(familyBody.family.id);

    const reused = await injectJson<Record<string, unknown>>(asInjectable(context.app), {
      method: 'POST',
      url: '/api/v1/family',
      headers: { 'idempotency-key': key },
      payload: { name: '另一个家庭名' },
    });
    expect(reused.statusCode).toBe(409);
    expect(Problem.parse(reused.body).code).toBe('IDEMPOTENCY_KEY_REUSED');

    const secondFamily = await injectJson<Record<string, unknown>>(asInjectable(context.app), {
      method: 'POST',
      url: '/api/v1/family',
      headers: { 'idempotency-key': `family-create-${crypto.randomUUID()}` },
      payload: { name: '第二个家庭' },
    });
    expect(secondFamily.statusCode).toBe(409);
    expect(Problem.parse(secondFamily.body).code).toBe('FAMILY_EXISTS');
  });

  it('已登录无家庭用户接受邀请：空 body 即加入，不要求密码；跨家庭 404', async () => {
    const context = await createContext({ sessionMode: 'no-family' });
    const token = `invite-${crypto.randomUUID()}`;
    const invitationId = crypto.randomUUID();
    await context.pool.query(
      `INSERT INTO invitations
         (id, family_id, token_hash, token_prefix, role, created_by, expires_at)
       VALUES ($1, $2, $3, $4, 'viewer', $5, now() + interval '1 day')`,
      [
        invitationId,
        context.family.familyId,
        hashSecret(token),
        token.slice(0, 8),
        context.family.userId,
      ],
    );
    const key = `invite-session-${crypto.randomUUID()}`;
    const accepted = await injectJson<Record<string, unknown>>(asInjectable(context.app), {
      method: 'POST',
      url: `/api/v1/auth/invite/${token}/accept`,
      headers: { 'idempotency-key': key },
      payload: {},
    });
    expect(accepted.statusCode).toBe(200);
    const sessionBody = SessionResponse.parse(accepted.body);
    expect(sessionBody.family?.id).toBe(context.family.familyId);
    expect(String(accepted.headers['set-cookie'])).toContain('guiwei_sid');

    const membership = await context.pool.query<{ role: string }>(
      'SELECT role FROM family_members WHERE family_id = $1 AND user_id = $2',
      [context.family.familyId, context.session!.userId],
    );
    expect(membership.rows[0]?.role).toBe('viewer');
    const invitation = await context.pool.query<{ used_count: number }>(
      'SELECT used_count FROM invitations WHERE id = $1',
      [invitationId],
    );
    expect(invitation.rows[0]?.used_count).toBe(1);

    // 响应丢失后的真实重试：会话解析器已从成员关系派生出新家庭作用域。
    const invitedMember = await context.pool.query<{ id: string }>(
      'SELECT id FROM family_members WHERE family_id = $1 AND user_id = $2',
      [context.family.familyId, context.session!.userId],
    );
    context.setSession({
      sessionId: context.session!.sessionId,
      userId: context.session!.userId,
      scope: {
        familyId: context.family.familyId,
        userId: context.session!.userId,
        memberId: invitedMember.rows[0]!.id,
        role: 'viewer' as const,
      },
    });

    // 同键重放：回退 NULL 家庭作用域返回首次响应，不重复消费邀请/新增成员。
    const replay = await injectJson<Record<string, unknown>>(asInjectable(context.app), {
      method: 'POST',
      url: `/api/v1/auth/invite/${token}/accept`,
      headers: { 'idempotency-key': key },
      payload: {},
    });
    expect(replay.statusCode).toBe(200);
    expect(String(replay.headers['idempotent-replayed'])).toBe('true');

    // 已是成员后再接受另一家庭的邀请：按资源不存在处理（不泄露存在性）。
    const otherFamilyId = crypto.randomUUID();
    await context.pool.query('INSERT INTO families (id, name, owner_user_id) VALUES ($1,$2,$3)', [
      otherFamilyId,
      '另一个家庭',
      context.family.userId,
    ]);
    const otherToken = `invite-${crypto.randomUUID()}`;
    await context.pool.query(
      `INSERT INTO invitations
         (id, family_id, token_hash, token_prefix, role, created_by, expires_at)
       VALUES ($1, $2, $3, $4, 'viewer', $5, now() + interval '1 day')`,
      [
        crypto.randomUUID(),
        otherFamilyId,
        hashSecret(otherToken),
        otherToken.slice(0, 8),
        context.family.userId,
      ],
    );
    await expectProblem(
      context,
      {
        method: 'POST',
        url: `/api/v1/auth/invite/${otherToken}/accept`,
        headers: { 'idempotency-key': `invite-cross-${crypto.randomUUID()}` },
        payload: {},
      },
      404,
      'NOT_FOUND',
    );
  });

  it('匿名幂等作用域（NULL,NULL）重放：同键直接返回首次响应，不再执行 handler', async () => {
    const context = await createContext({ session: null });
    const key = `invite-anon-${crypto.randomUUID()}`;
    const requestHash = createHash('sha256').update('{}', 'utf8').digest();
    await context.pool.query(
      `INSERT INTO idempotency_keys
         (id, family_id, user_id, endpoint, key, request_hash, status_code, response_body, expires_at)
       VALUES ($1, NULL, NULL, $2, $3, $4, 200, '{"replayed":true}'::jsonb, now() + interval '1 hour')`,
      [crypto.randomUUID(), 'POST /auth/invite/:token/accept', key, requestHash],
    );
    const response = await injectJson<Record<string, unknown>>(asInjectable(context.app), {
      method: 'POST',
      url: '/api/v1/auth/invite/not-a-real-token/accept',
      headers: { 'idempotency-key': key },
      payload: {},
    });
    expect(response.statusCode).toBe(200);
    expect(String(response.headers['idempotent-replayed'])).toBe('true');
    expect(response.body).toEqual({ replayed: true });
  });

  it('匿名接受邀请仍要求密码：空 body 返回 401 而不是被会话旁路', async () => {
    const context = await createContext({ session: null });
    const token = `invite-${crypto.randomUUID()}`;
    await context.pool.query(
      `INSERT INTO invitations
         (id, family_id, token_hash, token_prefix, role, created_by, expires_at)
       VALUES ($1, $2, $3, $4, 'viewer', $5, now() + interval '1 day')`,
      [
        crypto.randomUUID(),
        context.family.familyId,
        hashSecret(token),
        token.slice(0, 8),
        context.family.userId,
      ],
    );
    await expectProblem(
      context,
      {
        method: 'POST',
        url: `/api/v1/auth/invite/${token}/accept`,
        headers: { 'idempotency-key': `invite-anon-${crypto.randomUUID()}` },
        payload: {},
      },
      401,
      'INVALID_CREDENTIALS',
    );
  });

  it('邀请接受口令分支：HTTP 5 次/分/IP 限流，失败写 DB 计数与审计（在线爆破被限）', async () => {
    const context = await createContext({ session: null });
    const token = await insertInvitation(context);
    const loginId = `unknown-${crypto.randomUUID().slice(0, 8)}`;
    const payload = { loginId, password: 'wrong-password-1234' };
    for (let index = 0; index < 5; index += 1) {
      const response = await injectJson(asInjectable(context.app), {
        method: 'POST',
        url: `/api/v1/auth/invite/${token}/accept`,
        headers: { 'idempotency-key': `invite-brute-${index}-${crypto.randomUUID()}` },
        payload,
      });
      expect(response.statusCode).toBe(401);
    }
    const blocked = await injectJson<Record<string, unknown>>(asInjectable(context.app), {
      method: 'POST',
      url: `/api/v1/auth/invite/${token}/accept`,
      headers: { 'idempotency-key': `invite-brute-blocked-${crypto.randomUUID()}` },
      payload,
    });
    expect(blocked.statusCode).toBe(429);
    expect(Problem.parse(blocked.body).code).toBe('RATE_LIMITED');
    expect(blocked.headers['ratelimit-limit']).toBe('5');

    // DB 层：失败计入 IP 与账号+IP 维度（未知登录名也计数），并写脱敏审计。
    const throttleRows = await context.pool.query<{ scope: string; failure_count: number }>(
      'SELECT scope, failure_count FROM auth_login_attempts',
    );
    expect(throttleRows.rows.find((row) => row.scope === 'ip')?.failure_count).toBe(5);
    expect(throttleRows.rows.find((row) => row.scope === 'account_ip')?.failure_count).toBe(5);
    const audit = await context.pool.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM audit_logs
        WHERE action = 'auth.login.failed' AND summary->>'surface' = 'password'`,
    );
    expect(Number(audit.rows[0]?.count)).toBeGreaterThanOrEqual(5);
    // 邀请未被失败尝试消费。
    const invitation = await context.pool.query<{ used_count: number }>(
      'SELECT used_count FROM invitations WHERE token_hash = $1',
      [hashSecret(token)],
    );
    expect(invitation.rows[0]?.used_count).toBe(0);
  });

  it('邀请接受响应：恢复码明文不进入幂等缓存，重放返回脱敏响应', async () => {
    const context = await createContext({ session: null, webAuthn: createInviteWebAuthn() });
    const token = await insertInvitation(context, 'editor');
    const begin = await injectJson<Record<string, unknown>>(asInjectable(context.app), {
      method: 'POST',
      url: '/api/v1/auth/register/begin',
      payload: { inviteToken: token },
    });
    expect(begin.statusCode).toBe(200);
    const challengeId = begin.body['challengeId'];
    expect(typeof challengeId).toBe('string');
    const key = `invite-redact-${crypto.randomUUID()}`;
    const payload = {
      displayName: '受邀成员',
      loginId: `invited-${crypto.randomUUID().slice(0, 8)}`,
      password: 'InvitedPass-12345',
      challengeId,
      credential: { id: 'x' },
    };
    const accepted = await injectJson<Record<string, unknown>>(asInjectable(context.app), {
      method: 'POST',
      url: `/api/v1/auth/invite/${token}/accept`,
      headers: { 'idempotency-key': key },
      payload,
    });
    expect(accepted.statusCode).toBe(200);
    const acceptedSession = SessionResponse.parse(accepted.body);
    expect(acceptedSession.recoveryCodes).toHaveLength(10);
    const recoveryCodes = acceptedSession.recoveryCodes!;

    // 持久化副本不得含恢复码明文（含旧记录兼容：重放读取时脱敏）。
    const stored = await context.pool.query<{ response_body: Record<string, unknown> }>(
      `SELECT response_body FROM idempotency_keys
        WHERE endpoint = 'POST /auth/invite/:token/accept' AND key = $1`,
      [key],
    );
    expect(stored.rows).toHaveLength(1);
    expect(Object.hasOwn(stored.rows[0]!.response_body, 'recoveryCodes')).toBe(false);
    const storedText = JSON.stringify(stored.rows[0]!.response_body);
    for (const code of recoveryCodes) {
      expect(storedText).not.toContain(code);
    }

    const replay = await injectJson<Record<string, unknown>>(asInjectable(context.app), {
      method: 'POST',
      url: `/api/v1/auth/invite/${token}/accept`,
      headers: { 'idempotency-key': key },
      payload,
    });
    expect(replay.statusCode).toBe(200);
    expect(String(replay.headers['idempotent-replayed'])).toBe('true');
    const replaySession = SessionResponse.parse(replay.body);
    expect(replaySession.recoveryCodes).toBeUndefined();
    const replayText = replay.rawBody;
    for (const code of recoveryCodes) {
      expect(replayText).not.toContain(code);
    }
  });

  it('登录限流：前 10 次 401，第 11 次 429 RATE_LIMITED', async () => {
    const context = await createContext({ session: null });
    for (let index = 0; index < 10; index += 1) {
      const response = await injectJson(asInjectable(context.app), {
        method: 'POST',
        url: '/api/v1/auth/login/password',
        payload: { loginId: 'nobody-here', password: 'wrong-password' },
      });
      expect(response.statusCode).toBe(401);
    }
    const blocked = await injectJson<Record<string, unknown>>(asInjectable(context.app), {
      method: 'POST',
      url: '/api/v1/auth/login/password',
      payload: { loginId: 'nobody-here', password: 'wrong-password' },
    });
    expect(blocked.statusCode).toBe(429);
    expect(Problem.parse(blocked.body).code).toBe('RATE_LIMITED');
    expect(blocked.headers['ratelimit-limit']).toBe('10');
  });

  it('注册完成校验 422；passkey begin 返回契约响应 schema', async () => {
    const context = await createContext({ session: null });
    await expectProblem(
      context,
      {
        method: 'POST',
        url: '/api/v1/auth/register/finish',
        payload: { challengeId: crypto.randomUUID(), credential: {}, displayName: 'X', loginId: 'ab' },
      },
      422,
      'VALIDATION_FAILED',
    );
    const begin = await injectJson<Record<string, unknown>>(asInjectable(context.app), {
      method: 'POST',
      url: '/api/v1/auth/passkey/begin',
      payload: {},
    });
    expect(begin.statusCode).toBe(200);
    expect(typeof begin.body['challengeId']).toBe('string');
    expect(typeof begin.body['options']).toBe('object');
    expect(typeof begin.body['expiresAt']).toBe('string');
  });
  it('恢复码换新 Passkey：begin 校验恢复码，change 挑战绑定用户', async () => {
    const context = await createContext();
    const { hashSecret, normalizeRecoveryCode } = await import('@guiwei/backend');
    const userId = crypto.randomUUID();
    await context.pool.query('INSERT INTO users (id, login_id, display_name) VALUES ($1, $2, $3)', [
      userId,
      'recovery-begin-user',
      '恢复用户',
    ]);
    const code = 'ABCD-EFGH';
    await context.pool.query(
      'INSERT INTO recovery_codes (id, user_id, code_hash) VALUES ($1, $2, $3)',
      [crypto.randomUUID(), userId, hashSecret(normalizeRecoveryCode(code))],
    );
    const begin = await injectJson<Record<string, unknown>>(asInjectable(context.app), {
      method: 'POST',
      url: '/api/v1/auth/recovery/passkey/begin',
      payload: { loginId: 'recovery-begin-user', recoveryCode: code },
    });
    expect(begin.statusCode).toBe(200);
    expect(typeof begin.body['challengeId']).toBe('string');
    expect(typeof begin.body['options']).toBe('object');
    expect(typeof begin.body['expiresAt']).toBe('string');

    const bad = await injectJson<Record<string, unknown>>(asInjectable(context.app), {
      method: 'POST',
      url: '/api/v1/auth/recovery/passkey/begin',
      payload: { loginId: 'recovery-begin-user', recoveryCode: 'ZZZZ-ZZZZ' },
    });
    expect(bad.statusCode).toBe(401);
    expect(Problem.parse(bad.body).code).toBe('RECOVERY_CODE_INVALID');

    const change = await injectJson<Record<string, unknown>>(asInjectable(context.app), {
      method: 'POST',
      url: '/api/v1/auth/recovery/change',
      payload: {
        loginId: 'recovery-begin-user',
        recoveryCode: code,
        newPassword: 'new-password-1234',
        newPasskey: { challengeId: crypto.randomUUID(), credential: {} },
      },
      headers: { 'idempotency-key': 'recovery-change-key-1' },
    });
    expect([401, 422]).toContain(change.statusCode);
  });

  it('ADR-160/§8 契约：BOOTSTRAP_CLOSED、AUTH_CHALLENGE_INVALID、未知邀请 404、last owner、当前版本扩展', async () => {
    const context = await createContext();
    await expectProblem(
      context,
      { method: 'POST', url: '/api/v1/auth/register/begin', payload: {} },
      403,
      'BOOTSTRAP_CLOSED',
    );
    await expectProblem(
      context,
      {
        method: 'POST',
        url: '/api/v1/auth/passkey/finish',
        payload: { challengeId: 'invalid-challenge-id', credential: {} },
      },
      401,
      'AUTH_CHALLENGE_INVALID',
    );
    await expectProblem(
      context,
      { method: 'GET', url: '/api/v1/auth/invite/unknown-token-0123456789abcdef' },
      404,
      'NOT_FOUND',
    );

    const members = await injectJson<Record<string, unknown>>(asInjectable(context.app), {
      method: 'GET',
      url: '/api/v1/family/members',
    });
    expect(members.statusCode).toBe(200);
    const self = MemberListResponse.parse(members.body).items.find((item) => item.isSelf);
    expect(self).toBeDefined();
    await expectProblem(
      context,
      {
        method: 'PATCH',
        url: `/api/v1/family/members/${self!.id}`,
        payload: { role: 'admin' },
      },
      409,
      'LAST_OWNER_REQUIRED',
    );

    const current = await injectJson<Record<string, unknown>>(asInjectable(context.app), {
      method: 'GET',
      url: '/api/v1/family',
    });
    const version = FamilyResponse.parse(current.body).family.version;
    const stale = await injectJson<Record<string, unknown>>(asInjectable(context.app), {
      method: 'PATCH',
      url: '/api/v1/family',
      payload: { name: '过期版本带当前' },
      headers: { 'if-match': String(version + 7) },
    });
    expect(stale.statusCode).toBe(409);
    const problem = Problem.parse(stale.body);
    expect(problem.code).toBe('CONFLICT');
    expect(stale.body['current']).toBeDefined();
    expect(stale.body['currentVersion']).toBeDefined();
  });
});

describe('账号安全与家庭管理端点（task-110 L3）', () => {
  /** 插入一条已知明文的恢复码。 */
  async function insertRecoveryCode(context: ApiTestContext, userId: string, code: string): Promise<void> {
    await context.pool.query(
      `INSERT INTO recovery_codes (id, user_id, code_hash) VALUES ($1, $2, $3)`,
      [crypto.randomUUID(), userId, hashSecret(normalizeRecoveryCode(code))],
    );
  }

  /** 插入一条 Passkey 凭证行。 */
  async function insertPasskey(context: ApiTestContext, userId: string): Promise<string> {
    const id = crypto.randomUUID();
    await context.pool.query(
      `INSERT INTO passkeys
         (id, user_id, credential_id, public_key, counter, transports, device_name, backup_eligible, backup_state, created_at)
       VALUES ($1,$2,$3,$4,0,'{internal}',$5,true,false,now())`,
      [id, userId, Buffer.from(`cred-${id}`), Buffer.from(`pk-${id}`), `设备-${id.slice(0, 4)}`],
    );
    return id;
  }

  /** 插入一条额外会话。 */
  async function insertSession(context: ApiTestContext, userId: string, familyId: string): Promise<string> {
    const id = crypto.randomUUID();
    await context.pool.query(
      `INSERT INTO sessions (id, user_id, token_hash, active_family_id, expires_at)
       VALUES ($1,$2,$3,$4, now() + interval '1 day')`,
      [id, userId, Buffer.from(`extra-${id}`), familyId],
    );
    return id;
  }

  it('未登录访问账号安全/家庭管理端点统一 401', async () => {
    const anonymous = await createContext({ session: null });
    for (const [method, url] of [
      ['POST', '/api/v1/auth/password/change'],
      ['GET', '/api/v1/auth/passkeys'],
      ['DELETE', `/api/v1/auth/passkeys/${crypto.randomUUID()}`],
      ['POST', '/api/v1/auth/sessions/revoke-all'],
      ['POST', '/api/v1/auth/recovery-codes/rotate'],
      ['POST', '/api/v1/family/leave'],
      ['POST', '/api/v1/family/ownership-transfer'],
    ] as const) {
      await expectProblem(anonymous, { method, url, payload: {} }, 401, 'AUTH_REQUIRED');
    }
  });

  it('修改密码：恢复码验证 → 204+cookie、吊销其它会话、轮换 token；错误码 401/422', async () => {
    const context = await createContext();
    const userId = context.family.scope.userId;
    await insertRecoveryCode(context, userId, 'RECOV-1111-2222');
    const extraA = await insertSession(context, userId, context.family.familyId);
    const extraB = await insertSession(context, userId, context.family.familyId);

    await expectProblem(
      context,
      { method: 'POST', url: '/api/v1/auth/password/change', payload: { currentPassword: 'x', newPassword: 'short' } },
      422,
      'VALIDATION_FAILED',
    );
    await expectProblem(
      context,
      {
        method: 'POST',
        url: '/api/v1/auth/password/change',
        payload: { recoveryCode: 'WRONG-CODE-9999', newPassword: 'NewPass-123456' },
      },
      401,
      'INVALID_CREDENTIALS',
    );

    const changed = await injectJson(asInjectable(context.app), {
      method: 'POST',
      url: '/api/v1/auth/password/change',
      payload: { recoveryCode: 'RECOV-1111-2222', newPassword: 'NewPass-123456' },
    });
    expect(changed.statusCode).toBe(204);
    const cookie = String(changed.headers['set-cookie']);
    expect(cookie).toContain('__Host-guiwei_sid=');
    const token = cookie.split(';')[0]!.split('=')[1]!;
    const currentRow = await context.pool.query<{ token_hash: Buffer; revoked_at: Date | null }>(
      'SELECT token_hash, revoked_at FROM sessions WHERE id = $1',
      [context.session!.sessionId],
    );
    expect(currentRow.rows[0]?.revoked_at).toBeNull();
    expect(Buffer.compare(currentRow.rows[0]!.token_hash, hashSecret(token))).toBe(0);
    for (const id of [extraA, extraB]) {
      const row = await context.pool.query<{ revoked_at: Date | null }>(
        'SELECT revoked_at FROM sessions WHERE id = $1',
        [id],
      );
      expect(row.rows[0]?.revoked_at).not.toBeNull();
    }
    const audit = await context.pool.query<{ count: string }>(
      "SELECT count(*)::text AS count FROM audit_logs WHERE action = 'auth.password.set' AND actor_user_id = $1",
      [userId],
    );
    expect(Number(audit.rows[0]?.count)).toBe(1);
  });

  it('Passkey 列表/撤销：不返回公钥、归属 404、最后认证因子缺码 422、正确恢复码 204', async () => {
    const context = await createContext();
    const userId = context.family.scope.userId;
    const first = await insertPasskey(context, userId);
    const second = await insertPasskey(context, userId);
    await insertRecoveryCode(context, userId, 'RECOV-3333-4444');
    await insertRecoveryCode(context, userId, 'RECOV-5555-6666');

    const listed = await injectJson(asInjectable(context.app), { method: 'GET', url: '/api/v1/auth/passkeys' });
    expect(listed.statusCode).toBe(200);
    const passkeys = PasskeyListResponse.parse(listed.body).passkeys;
    expect(passkeys.map((passkey) => passkey.id).sort()).toEqual([first, second].sort());
    expect(Object.keys(passkeys[0]!)).not.toContain('public_key');

    await expectProblem(
      context,
      { method: 'DELETE', url: `/api/v1/auth/passkeys/${crypto.randomUUID()}` },
      404,
      'NOT_FOUND',
    );
    // 删除第 1 个（仍有 1 个 Passkey，无需恢复码）。
    const deleted = await injectJson(asInjectable(context.app), {
      method: 'DELETE',
      url: `/api/v1/auth/passkeys/${first}`,
    });
    expect(deleted.statusCode).toBe(204);
    // 删除最后一个（无密码 → 需恢复码二次验证）。
    await expectProblem(
      context,
      { method: 'DELETE', url: `/api/v1/auth/passkeys/${second}` },
      422,
      'VALIDATION_FAILED',
    );
    await expectProblem(
      context,
      { method: 'DELETE', url: `/api/v1/auth/passkeys/${second}?recoveryCode=WRONG-CODE-9999` },
      401,
      'INVALID_CREDENTIALS',
    );
    const lastDeleted = await injectJson(asInjectable(context.app), {
      method: 'DELETE',
      url: `/api/v1/auth/passkeys/${second}?recoveryCode=RECOV-5555-6666`,
    });
    expect(lastDeleted.statusCode).toBe(204);
    const remaining = await context.pool.query<{ active: string; revoked: string }>(
      `SELECT count(*) FILTER (WHERE revoked_at IS NULL)::text AS active,
              count(*) FILTER (WHERE revoked_at IS NOT NULL)::text AS revoked
         FROM passkeys WHERE user_id = $1`,
      [userId],
    );
    expect(remaining.rows[0]?.active).toBe('0');
    expect(remaining.rows[0]?.revoked).toBe('2');
  });

  it('登出全部设备：keepCurrent 默认保留当前、返回 revoked；keepCurrent=false 含当前', async () => {
    const context = await createContext();
    const userId = context.family.scope.userId;
    await insertSession(context, userId, context.family.familyId);
    await insertSession(context, userId, context.family.familyId);
    const kept = await injectJson(asInjectable(context.app), {
      method: 'POST',
      url: '/api/v1/auth/sessions/revoke-all',
      payload: {},
    });
    expect(kept.statusCode).toBe(200);
    expect(SessionRevokeAllResponse.parse(kept.body).revoked).toBeGreaterThanOrEqual(2);
    const current = await context.pool.query<{ revoked_at: Date | null }>(
      'SELECT revoked_at FROM sessions WHERE id = $1',
      [context.session!.sessionId],
    );
    expect(current.rows[0]?.revoked_at).toBeNull();
    const all = await injectJson(asInjectable(context.app), {
      method: 'POST',
      url: '/api/v1/auth/sessions/revoke-all',
      payload: { keepCurrent: false },
    });
    expect(all.statusCode).toBe(200);
    expect(SessionRevokeAllResponse.parse(all.body).revoked).toBeGreaterThanOrEqual(1);
    const currentAfter = await context.pool.query<{ revoked_at: Date | null }>(
      'SELECT revoked_at FROM sessions WHERE id = $1',
      [context.session!.sessionId],
    );
    expect(currentAfter.rows[0]?.revoked_at).not.toBeNull();
  });

  it('恢复码轮换：验证后返回 10 个新码、旧码失效、错误验证 401/422', async () => {
    const context = await createContext();
    const userId = context.family.scope.userId;
    await insertRecoveryCode(context, userId, 'RECOV-7777-8888');
    await expectProblem(
      context,
      { method: 'POST', url: '/api/v1/auth/recovery-codes/rotate', payload: { password: 'wrong-password' } },
      401,
      'INVALID_CREDENTIALS',
    );
    await expectProblem(
      context,
      { method: 'POST', url: '/api/v1/auth/recovery-codes/rotate', payload: {} },
      422,
      'VALIDATION_FAILED',
    );
    const rotated = await injectJson(asInjectable(context.app), {
      method: 'POST',
      url: '/api/v1/auth/recovery-codes/rotate',
      payload: { recoveryCode: 'RECOV-7777-8888' },
    });
    expect(rotated.statusCode).toBe(200);
    expect(RecoveryCodesResponse.parse(rotated.body).codes).toHaveLength(10);
    const replay = await injectJson(asInjectable(context.app), {
      method: 'POST',
      url: '/api/v1/auth/recovery-codes/rotate',
      payload: { recoveryCode: 'RECOV-7777-8888' },
    });
    expect(replay.statusCode).toBe(401);
    const count = await context.pool.query<{ count: string }>(
      'SELECT count(*)::text AS count FROM recovery_codes WHERE user_id = $1 AND used_at IS NULL',
      [userId],
    );
    expect(Number(count.rows[0]?.count)).toBe(10);
  });

  it('退出家庭：成员 204（成员删除/activeFamily 清空）；owner 409', async () => {
    const viewer = await createContext({ sessionRole: 'viewer' });
    const memberId = viewer.session!.scope!.memberId!;
    const left = await injectJson(asInjectable(viewer.app), {
      method: 'POST',
      url: '/api/v1/family/leave',
      payload: {},
    });
    expect(left.statusCode).toBe(204);
    const member = await viewer.pool.query('SELECT 1 FROM family_members WHERE id = $1', [memberId]);
    expect(member.rowCount).toBe(0);
    const session = await viewer.pool.query<{ active_family_id: string | null }>(
      'SELECT active_family_id FROM sessions WHERE id = $1',
      [viewer.session!.sessionId],
    );
    expect(session.rows[0]?.active_family_id).toBeNull();

    const owner = await createContext();
    await expectProblem(
      owner,
      { method: 'POST', url: '/api/v1/family/leave', payload: {} },
      409,
      'LAST_OWNER_REQUIRED',
    );
  });

  it('所有权转移：幂等 204、目标升 owner、自身 422、未知 404、viewer 403、缺幂等键 422', async () => {
    const owner = await createContext();
    const targetUserId = crypto.randomUUID();
    const targetMemberId = crypto.randomUUID();
    await owner.pool.query('INSERT INTO users (id, login_id, display_name) VALUES ($1,$2,$3)', [
      targetUserId,
      `transfer-${targetUserId.slice(0, 8)}`,
      '转移目标',
    ]);
    await owner.pool.query(
      "INSERT INTO family_members (id, family_id, user_id, role) VALUES ($1,$2,$3,'viewer')",
      [targetMemberId, owner.family.familyId, targetUserId],
    );
    const missingIdem = await injectJson<Record<string, unknown>>(asInjectable(owner.app), {
      method: 'POST',
      url: '/api/v1/family/ownership-transfer',
      payload: { targetMemberId },
    });
    expect(missingIdem.statusCode).toBe(422);
    await expectProblem(
      owner,
      {
        method: 'POST',
        url: '/api/v1/family/ownership-transfer',
        payload: { targetMemberId: owner.session!.scope!.memberId! },
        headers: { 'idempotency-key': `transfer-self-${crypto.randomUUID()}` },
      },
      422,
      'VALIDATION_FAILED',
    );
    await expectProblem(
      owner,
      {
        method: 'POST',
        url: '/api/v1/family/ownership-transfer',
        payload: { targetMemberId: crypto.randomUUID() },
        headers: { 'idempotency-key': `transfer-unknown-${crypto.randomUUID()}` },
      },
      404,
      'NOT_FOUND',
    );
    const headers = { 'idempotency-key': `transfer-owner-${crypto.randomUUID()}` };
    const transferred = await injectJson(asInjectable(owner.app), {
      method: 'POST',
      url: '/api/v1/family/ownership-transfer',
      payload: { targetMemberId },
      headers,
    });
    expect(transferred.statusCode).toBe(204);
    const family = await owner.pool.query<{ owner_user_id: string }>(
      'SELECT owner_user_id FROM families WHERE id = $1',
      [owner.family.familyId],
    );
    expect(family.rows[0]?.owner_user_id).toBe(targetUserId);
    const auditsBefore = await owner.pool.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM audit_logs
        WHERE family_id = $1 AND action IN ('family.owner_transfer', 'family.member.role_changed')`,
      [owner.family.familyId],
    );
    const replay = await injectJson(asInjectable(owner.app), {
      method: 'POST',
      url: '/api/v1/family/ownership-transfer',
      payload: { targetMemberId },
      headers,
    });
    // 幂等重放：命中已存响应（204；Fastify 对空体回放可能归一为 200），且不产生重复审计副作用。
    expect([200, 204]).toContain(replay.statusCode);
    expect(String(replay.headers['idempotent-replayed'])).toBe('true');
    const auditsAfter = await owner.pool.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM audit_logs
        WHERE family_id = $1 AND action IN ('family.owner_transfer', 'family.member.role_changed')`,
      [owner.family.familyId],
    );
    expect(Number(auditsAfter.rows[0]?.count)).toBe(Number(auditsBefore.rows[0]?.count));

    const viewer = await createContext({ sessionRole: 'viewer' });
    await expectProblem(
      viewer,
      {
        method: 'POST',
        url: '/api/v1/family/ownership-transfer',
        payload: { targetMemberId: viewer.session!.scope!.memberId! },
        headers: { 'idempotency-key': `transfer-viewer-${crypto.randomUUID()}` },
      },
      403,
      'FORBIDDEN',
    );
  });
});

/** 插入一条指定状态的邀请并返回 id（pending/revoked/expired/exhausted）。 */
async function insertInvitationState(
  context: ApiTestContext,
  state: 'pending' | 'revoked' | 'expired' | 'exhausted',
  createdMinutesAgo: number,
): Promise<string> {
  const id = crypto.randomUUID();
  const token = `invite-${id}`;
  const now = Date.now();
  await context.pool.query(
    `INSERT INTO invitations
       (id, family_id, token_hash, token_prefix, role, created_by, expires_at,
        max_uses, used_count, revoked_at, created_at)
     VALUES ($1, $2, $3, $4, 'viewer', $5, $6, $7, $8, $9, $10)`,
    [
      id,
      context.family.familyId,
      hashSecret(token),
      token.slice(0, 8),
      context.family.userId,
      new Date(now + (state === 'expired' ? -24 * 60 * 60 * 1_000 : 24 * 60 * 60 * 1_000)),
      state === 'exhausted' ? 1 : 3,
      state === 'exhausted' ? 1 : 0,
      state === 'revoked' ? new Date(now - 60 * 60 * 1_000) : null,
      new Date(now - createdMinutesAgo * 60 * 1_000),
    ],
  );
  return id;
}

describe('邀请列表：默认只看待处理 + status/limit 契约', () => {
  it('默认 pending 只返回待处理；all 才含终态历史；limit 收敛与非法参数 422', async () => {
    const context = await createContext();
    const pendingId = await insertInvitationState(context, 'pending', 1);
    const revokedId = await insertInvitationState(context, 'revoked', 2);
    const expiredId = await insertInvitationState(context, 'expired', 3);
    const exhaustedId = await insertInvitationState(context, 'exhausted', 4);

    // 无参数 = 默认 pending：终态历史（已撤销/已过期/已用尽）不返回，摘要计数分别给出。
    const defaults = await injectJson(asInjectable(context.app), {
      method: 'GET',
      url: '/api/v1/family/invitations',
    });
    expect(defaults.statusCode).toBe(200);
    const pendingPage = InvitationListResponse.parse(defaults.body);
    expect(pendingPage.items.map((item) => item.id)).toEqual([pendingId]);
    expect(pendingPage.pendingCount).toBe(1);
    expect(pendingPage.total).toBe(4);
    expect(pendingPage.hasMore).toBe(false);

    // status=all：终态历史可查看（30 天保留期内），默认按创建时间倒序返回全部 4 条。
    const all = await injectJson(asInjectable(context.app), {
      method: 'GET',
      url: '/api/v1/family/invitations?status=all',
    });
    expect(all.statusCode).toBe(200);
    const allPage = InvitationListResponse.parse(all.body);
    expect(allPage.items.map((item) => item.id)).toEqual([
      pendingId,
      revokedId,
      expiredId,
      exhaustedId,
    ]);
    expect(allPage.pendingCount).toBe(1);
    expect(allPage.total).toBe(4);

    // limit 生效且 hasMore 反映截断；limit 上限 100。
    const limited = await injectJson(asInjectable(context.app), {
      method: 'GET',
      url: '/api/v1/family/invitations?status=all&limit=2',
    });
    expect(limited.statusCode).toBe(200);
    const limitedPage = InvitationListResponse.parse(limited.body);
    expect(limitedPage.items).toHaveLength(2);
    expect(limitedPage.hasMore).toBe(true);
    expect(limitedPage.total).toBe(4);

    // 非法 status / limit 由共享 query schema 严格校验为 422（不静默回落）。
    for (const url of [
      '/api/v1/family/invitations?status=terminal',
      '/api/v1/family/invitations?limit=0',
      '/api/v1/family/invitations?limit=101',
      '/api/v1/family/invitations?unknown=1',
    ]) {
      await expectProblem(context, { method: 'GET', url }, 422, 'VALIDATION_FAILED');
    }

    // 非管理员（editor）仍 403：列表权限语义不变。
    const editor = await createContext({ sessionRole: 'editor' });
    const forbidden = await injectJson(asInjectable(editor.app), {
      method: 'GET',
      url: '/api/v1/family/invitations',
    });
    expect(forbidden.statusCode).toBe(403);
    expect(Problem.parse(forbidden.body as Record<string, unknown>).code).toBe('FORBIDDEN');
  });
});
