/**
 * 管理端用户管理路由 L3 契约测试（管理台 owner-only 账号操作）。
 *
 * 覆盖：
 * - 权限：未登录 401、admin 403、owner 可读；写请求缺合法来源被 CSRF 层拒绝（403）；
 * - 列表：账号目录字段（用户名/角色/状态/最近登录/加入时间/isSelf）且不泄露密码与凭据；
 * - 添加：201 + Argon2id 落库 + 新账号可用用户名密码登录 + 唯一性 409 + 密码/用户名校验 422 +
 *   幂等键重放不重复创建 + 审计 `admin.user.create`；
 * - 改用户名：保存即生效、旧名登录失败/新名成功、唯一性 409、同值幂等不重复审计、跨家庭成员 404、
 *   审计 `admin.user.username.changed`；
 * - 改密码：204、新密码登录成功、该用户其它会话全部吊销、本人改密保留当前会话、审计
 *   `admin.user.password_reset`（不落密码明文）。
 *
 * 依赖真实 PostgreSQL 迁移 schema（与其它 API 集成测试同一夹具）；不访问网络、不触碰开发/生产库。
 */
import { randomUUID } from 'node:crypto';

import { AdminUsersResponse, Problem } from '@guiwei/shared';
import { afterEach, describe, expect, it } from 'vitest';

import { injectJson } from '../../../../tests/helpers/fastify-inject';
import { asInjectable } from '../support/inject-adapter';
import { createApiTestContext, type ApiTestContext } from '../support/api-test-fixture';
import { omitSecurityDefaults } from '../support/request-security-fixture';

/** 已创建上下文（afterEach 统一关闭连接池）。 */
const contexts: ApiTestContext[] = [];

afterEach(async () => {
  while (contexts.length > 0) {
    await contexts.pop()?.close();
  }
});

/** 创建测试上下文并入栈。 */
async function createContext(
  options: { readonly role?: 'admin' | 'viewer' } = {},
): Promise<ApiTestContext> {
  const context = await createApiTestContext(
    options.role === undefined ? {} : { sessionRole: options.role },
  );
  contexts.push(context);
  return context;
}

/** 添加用户的默认合法载荷。 */
function createUserPayload(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    displayName: '李四',
    loginId: `lisi-${randomUUID().slice(0, 8)}`,
    password: 'MemberPass-12345',
    role: 'editor',
    ...overrides,
  };
}

interface CreatedUser {
  readonly id: string;
  readonly memberId: string;
  readonly loginId: string;
  readonly displayName: string;
}

/** 通过管理端点添加用户并断言 201。 */
async function createUser(
  context: ApiTestContext,
  overrides: Record<string, unknown> = {},
): Promise<CreatedUser> {
  const payload = createUserPayload(overrides);
  const response = await injectJson<{ user: CreatedUser }>(asInjectable(context.app), {
    method: 'POST',
    url: '/api/v1/admin/users',
    headers: { 'idempotency-key': `admin-user-${randomUUID()}` },
    payload,
  });
  expect(response.statusCode).toBe(201);
  const user = response.body.user;
  expect(user.loginId).toBe(payload['loginId']);
  expect(user.displayName).toBe(payload['displayName']);
  return user;
}

/** 用户名密码登录（公开端点；断言状态码由调用方给出）。 */
async function login(context: ApiTestContext, loginId: string, password: string) {
  return injectJson<Record<string, unknown>>(asInjectable(context.app), {
    method: 'POST',
    url: '/api/v1/auth/login/password',
    payload: { loginId, password },
  });
}

/** 读取指定动作的审计行（按时间倒序）。 */
async function auditRows(context: ApiTestContext, action: string) {
  const result = await context.pool.query<{
    action: string;
    actor_user_id: string | null;
    entity_id: string | null;
    summary: Record<string, unknown>;
  }>(
    'SELECT action, actor_user_id, entity_id, summary FROM audit_logs WHERE action = $1 ORDER BY created_at DESC, id DESC',
    [action],
  );
  return result.rows;
}

describe('管理端用户管理', () => {
  it('未登录 401、admin 403、owner 可读列表且不含密码/凭据', async () => {
    const anonymous = await createApiTestContext({ session: null });
    contexts.push(anonymous);
    for (const request of [
      { method: 'GET' as const, url: '/api/v1/admin/users' },
      {
        method: 'POST' as const,
        url: '/api/v1/admin/users',
        payload: createUserPayload(),
      },
    ]) {
      const response = await injectJson(asInjectable(anonymous.app), request);
      expect(response.statusCode).toBe(401);
    }

    const admin = await createContext({ role: 'admin' });
    const forbidden = await injectJson(asInjectable(admin.app), {
      method: 'GET',
      url: '/api/v1/admin/users',
    });
    expect(forbidden.statusCode).toBe(403);
    expect(Problem.parse(forbidden.body).code).toBe('FORBIDDEN');
    const forbiddenCreate = await injectJson(asInjectable(admin.app), {
      method: 'POST',
      url: '/api/v1/admin/users',
      headers: { 'idempotency-key': `admin-user-${randomUUID()}` },
      payload: createUserPayload(),
    });
    expect(forbiddenCreate.statusCode).toBe(403);

    const owner = await createContext();
    const response = await injectJson(asInjectable(owner.app), {
      method: 'GET',
      url: '/api/v1/admin/users',
    });
    expect(response.statusCode).toBe(200);
    const parsed = AdminUsersResponse.parse(response.body);
    expect(parsed.items.length).toBeGreaterThanOrEqual(1);
    const self = parsed.items.find((item) => item.isSelf);
    expect(self).toBeDefined();
    expect(self?.role).toBe('owner');
    expect(self?.status).toBe('active');
    expect(self?.lastLoginAt).toBeNull();
    expect(Number.isNaN(Date.parse(self?.createdAt ?? ''))).toBe(false);
    // 列表不泄露任何凭据/会话材料。
    expect(response.rawBody).not.toContain('password');
    expect(response.rawBody).not.toContain('argon2');
  });

  it('添加用户：创建账号 + 家庭关系 + Argon2id + 审计 + 新账号可登录', async () => {
    const context = await createContext();
    const payload = createUserPayload({ displayName: '王五', loginId: `wangwu-${randomUUID().slice(0, 6)}` });
    const created = await createUser(context, payload);
    expect(created.memberId).not.toBe(created.id);

    const list = await injectJson(asInjectable(context.app), {
      method: 'GET',
      url: '/api/v1/admin/users',
    });
    const rows = AdminUsersResponse.parse(list.body).items;
    const row = rows.find((item) => item.id === created.id);
    expect(row).toMatchObject({
      displayName: payload['displayName'],
      loginId: payload['loginId'],
      role: 'editor',
      status: 'active',
      lastLoginAt: null,
      isSelf: false,
    });

    const member = await context.pool.query<{ role: string }>(
      'SELECT role FROM family_members WHERE user_id = $1 AND family_id = $2',
      [created.id, context.family.familyId],
    );
    expect(member.rows[0]?.role).toBe('editor');

    const credential = await context.pool.query<{ password_hash: string }>(
      'SELECT password_hash FROM password_credentials WHERE user_id = $1',
      [created.id],
    );
    expect(credential.rows[0]?.password_hash.startsWith('$argon2id$')).toBe(true);
    expect(credential.rows[0]?.password_hash).not.toContain('MemberPass');

    const audits = await auditRows(context, 'admin.user.create');
    expect(audits).toHaveLength(1);
    expect(audits[0]?.actor_user_id).toBe(context.family.userId);
    expect(audits[0]?.entity_id).toBe(created.id);
    expect(JSON.stringify(audits[0]?.summary)).not.toContain('MemberPass');

    const loggedIn = await login(context, String(payload['loginId']), String(payload['password']));
    expect(loggedIn.statusCode).toBe(200);
  });

  it('添加用户：唯一性 409、密码/用户名/角色校验 422、缺合法来源 403', async () => {
    const context = await createContext();
    const loginId = `dup-${randomUUID().slice(0, 8)}`;
    await createUser(context, { loginId });

    const duplicate = await injectJson(asInjectable(context.app), {
      method: 'POST',
      url: '/api/v1/admin/users',
      headers: { 'idempotency-key': `admin-user-${randomUUID()}` },
      payload: createUserPayload({ loginId: loginId.toUpperCase() }),
    });
    expect(duplicate.statusCode).toBe(409);
    expect(Problem.parse(duplicate.body).code).toBe('CONFLICT');

    // 常见弱密码：schema 长度合法，由服务端统一强度策略拒绝，并带字段级定位。
    const weak = await injectJson<Problem>(asInjectable(context.app), {
      method: 'POST',
      url: '/api/v1/admin/users',
      headers: { 'idempotency-key': `admin-user-${randomUUID()}` },
      payload: createUserPayload({ password: 'password1234' }),
    });
    expect(weak.statusCode).toBe(422);
    expect(weak.body.errors?.[0]?.path).toBe('password');

    const shortPassword = await injectJson<Problem>(asInjectable(context.app), {
      method: 'POST',
      url: '/api/v1/admin/users',
      headers: { 'idempotency-key': `admin-user-${randomUUID()}` },
      payload: createUserPayload({ password: 'short' }),
    });
    expect(shortPassword.statusCode).toBe(422);
    expect(shortPassword.body.errors?.[0]?.path).toBe('password');

    const badLoginId = await injectJson<Problem>(asInjectable(context.app), {
      method: 'POST',
      url: '/api/v1/admin/users',
      headers: { 'idempotency-key': `admin-user-${randomUUID()}` },
      payload: createUserPayload({ loginId: 'has space' }),
    });
    expect(badLoginId.statusCode).toBe(422);
    expect(badLoginId.body.errors?.[0]?.path).toBe('loginId');

    const ownerRole = await injectJson(asInjectable(context.app), {
      method: 'POST',
      url: '/api/v1/admin/users',
      headers: { 'idempotency-key': `admin-user-${randomUUID()}` },
      payload: createUserPayload({ role: 'owner' }),
    });
    expect(ownerRole.statusCode).toBe(422);

    const blockedByCsrf = await injectJson(asInjectable(context.app), {
      method: 'POST',
      url: '/api/v1/admin/users',
      headers: {
        'idempotency-key': `admin-user-${randomUUID()}`,
        ...omitSecurityDefaults('origin', 'referer', 'sec-fetch-site'),
      },
      payload: createUserPayload(),
    });
    expect(blockedByCsrf.statusCode).toBe(403);
  });

  it('添加用户幂等：同一幂等键重放返回首次响应且不重复建号', async () => {
    const context = await createContext();
    const idempotencyKey = `admin-user-${randomUUID()}`;
    const payload = createUserPayload({ loginId: `idem-${randomUUID().slice(0, 8)}` });
    const first = await injectJson<{ user: CreatedUser }>(asInjectable(context.app), {
      method: 'POST',
      url: '/api/v1/admin/users',
      headers: { 'idempotency-key': idempotencyKey },
      payload,
    });
    expect(first.statusCode).toBe(201);
    const replay = await injectJson<{ user: CreatedUser }>(asInjectable(context.app), {
      method: 'POST',
      url: '/api/v1/admin/users',
      headers: { 'idempotency-key': idempotencyKey },
      payload,
    });
    expect(replay.statusCode).toBe(201);
    expect(replay.headers['idempotent-replayed']).toBe('true');
    expect(replay.body.user.id).toBe(first.body.user.id);
    const count = await context.pool.query<{ count: string }>(
      'SELECT count(*)::text AS count FROM users WHERE login_id = $1',
      [payload['loginId']],
    );
    expect(count.rows[0]?.count).toBe('1');
  });

  it('改用户名：保存即生效、新旧用户名登录行为、唯一性 409、同值幂等、跨家庭 404', async () => {
    const context = await createContext();
    const created = await createUser(context, { loginId: `old-${randomUUID().slice(0, 8)}` });
    const newLoginId = `new-${randomUUID().slice(0, 8)}`;

    const renamed = await injectJson<{ user: CreatedUser }>(asInjectable(context.app), {
      method: 'PATCH',
      url: `/api/v1/admin/users/${created.id}/username`,
      payload: { loginId: newLoginId },
    });
    expect(renamed.statusCode).toBe(200);
    expect(renamed.body.user.loginId).toBe(newLoginId);

    expect((await login(context, newLoginId, 'MemberPass-12345')).statusCode).toBe(200);
    expect((await login(context, created.loginId, 'MemberPass-12345')).statusCode).toBe(401);

    const audits = await auditRows(context, 'admin.user.username.changed');
    expect(audits).toHaveLength(1);
    expect(audits[0]?.summary['previousLoginId']).toBe(created.loginId);
    expect(audits[0]?.summary['loginId']).toBe(newLoginId);

    // 同值重复提交：幂等成功且不重复写审计。
    const same = await injectJson<{ user: CreatedUser }>(asInjectable(context.app), {
      method: 'PATCH',
      url: `/api/v1/admin/users/${created.id}/username`,
      payload: { loginId: newLoginId },
    });
    expect(same.statusCode).toBe(200);
    expect(await auditRows(context, 'admin.user.username.changed')).toHaveLength(1);

    // 与已有账号（owner 自己）重名：409。
    const ownerLoginId = await context.pool.query<{ login_id: string }>(
      'SELECT login_id FROM users WHERE id = $1',
      [context.family.userId],
    );
    const conflict = await injectJson(asInjectable(context.app), {
      method: 'PATCH',
      url: `/api/v1/admin/users/${created.id}/username`,
      payload: { loginId: ownerLoginId.rows[0]!.login_id },
    });
    expect(conflict.statusCode).toBe(409);
    expect(Problem.parse(conflict.body).code).toBe('CONFLICT');

    // 非本家庭成员：404（不泄露存在性）。
    const stranger = await injectJson(asInjectable(context.app), {
      method: 'PATCH',
      url: `/api/v1/admin/users/${randomUUID()}/username`,
      payload: { loginId: `stranger-${randomUUID().slice(0, 6)}` },
    });
    expect(stranger.statusCode).toBe(404);
  });

  it('改密码：204 + 新密码生效 + 其它会话全部吊销 + 审计不落明文', async () => {
    const context = await createContext();
    const created = await createUser(context, { loginId: `pwd-${randomUUID().slice(0, 8)}` });

    // 目标用户两个真实登录会话。
    for (let index = 0; index < 2; index += 1) {
      const loggedIn = await login(context, created.loginId, 'MemberPass-12345');
      expect(loggedIn.statusCode).toBe(200);
    }
    const before = await context.pool.query<{ id: string; revoked_at: Date | null }>(
      'SELECT id, revoked_at FROM sessions WHERE user_id = $1',
      [created.id],
    );
    expect(before.rows).toHaveLength(2);

    const reset = await injectJson(asInjectable(context.app), {
      method: 'PATCH',
      url: `/api/v1/admin/users/${created.id}/password`,
      payload: { password: 'RotatedPass-67890' },
    });
    expect(reset.statusCode).toBe(204);
    expect(reset.rawBody).toBe('');

    expect((await login(context, created.loginId, 'RotatedPass-67890')).statusCode).toBe(200);
    expect((await login(context, created.loginId, 'MemberPass-12345')).statusCode).toBe(401);

    const after = await context.pool.query<{ revoked_at: Date | null }>(
      'SELECT revoked_at FROM sessions WHERE user_id = $1',
      [created.id],
    );
    // 两次旧会话 + 新密码登录的新会话：前两次必须已吊销，新会话有效。
    const revoked = after.rows.filter((row) => row.revoked_at !== null);
    expect(revoked).toHaveLength(2);

    const audits = await auditRows(context, 'admin.user.password_reset');
    expect(audits).toHaveLength(1);
    expect(audits[0]?.entity_id).toBe(created.id);
    expect(audits[0]?.summary['sessionsRevoked']).toBe(2);
    expect(JSON.stringify(audits[0]?.summary)).not.toContain('RotatedPass');
  });

  it('改密码：owner 改自己的密码保留当前会话、吊销其它会话', async () => {
    const context = await createContext();
    // 再插入一个 owner 其它设备会话，验证只吊销「其它」。
    const otherSessionId = randomUUID();
    await context.pool.query(
      `INSERT INTO sessions (id, user_id, token_hash, active_family_id, expires_at)
       VALUES ($1, $2, $3, $4, now() + interval '1 day')`,
      [otherSessionId, context.family.userId, Buffer.from(`owner-other-${otherSessionId}`), context.family.familyId],
    );

    const reset = await injectJson(asInjectable(context.app), {
      method: 'PATCH',
      url: `/api/v1/admin/users/${context.family.userId}/password`,
      payload: { password: 'OwnerPass-24680' },
    });
    expect(reset.statusCode).toBe(204);

    const sessions = await context.pool.query<{ id: string; revoked_at: Date | null }>(
      'SELECT id, revoked_at FROM sessions WHERE user_id = $1',
      [context.family.userId],
    );
    const current = sessions.rows.find((row) => row.id === context.session?.sessionId);
    const other = sessions.rows.find((row) => row.id === otherSessionId);
    expect(current?.revoked_at).toBeNull();
    expect(other?.revoked_at).not.toBeNull();

    const audits = await auditRows(context, 'admin.user.password_reset');
    expect(audits[0]?.summary['selfReset']).toBe(true);
  });

  it('改密码：弱密码 422 且不修改现有凭据', async () => {
    const context = await createContext();
    const created = await createUser(context, { loginId: `weak-${randomUUID().slice(0, 8)}` });
    const rejected = await injectJson<Problem>(asInjectable(context.app), {
      method: 'PATCH',
      url: `/api/v1/admin/users/${created.id}/password`,
      payload: { password: 'password1234' },
    });
    expect(rejected.statusCode).toBe(422);
    expect(rejected.body.errors?.[0]?.path).toBe('password');
    expect((await login(context, created.loginId, 'MemberPass-12345')).statusCode).toBe(200);
  });
});
