import { hashSecret, normalizeRecoveryCode } from '@guiwei/backend';
import { Problem } from '@guiwei/shared';
import { afterEach, describe, expect, it } from 'vitest';

import { injectJson } from '../../../../tests/helpers/fastify-inject';
import { asInjectable } from '../support/inject-adapter';
import {
  createApiTestContext,
  createTestConfig,
  type ApiTestContext,
} from '../support/api-test-fixture';

/**
 * S4-01/S4-02 传输层回归：数据库限流的 HTTP 语义与 Cookie 环境适配。
 *
 * 覆盖：来自不同来源 IP 的失败在账号维度触发锁定后返回 429 `RATE_LIMITED` +
 * `Retry-After`/`retryAfter`；本机 HTTP 模式使用非 `__Host-` Cookie 且不携带 Secure。
 * 服务层计数/冷却/会话吊销的完整矩阵见 `packages/backend/test/integration/auth-security.test.ts`。
 *
 * 边界：使用真实 PostgreSQL 测试库与 Fastify inject；不启动监听、不访问外部网络。
 */

const contexts: ApiTestContext[] = [];
/** 测试合成口令的 Argon2id 摘要；参数与 `PASSWORD_HASH_OPTIONS` 一致。 */
const SYNTHETIC_PASSWORD_HASH =
  '$argon2id$v=19$m=19456,t=2,p=1$8yHcW7sVa/7yXgU24dA3cA$loRHs7iYhxL8FJzC6s+TV1HnChayAcD6qRyWqf3ArJ4';

afterEach(async () => {
  while (contexts.length > 0) {
    await contexts.pop()?.close();
  }
});

/** 创建并登记上下文。 */
async function createContext(...args: Parameters<typeof createApiTestContext>): Promise<ApiTestContext> {
  const context = await createApiTestContext(...args);
  contexts.push(context);
  return context;
}

/** 发送密码登录请求；来源 IP 通过 Caddy 同口径的 X-Forwarded-For 传入。 */
async function loginRequest(
  context: ApiTestContext,
  ip: string,
  loginId: string,
  password: string,
): Promise<{ statusCode: number; headers: Record<string, unknown>; body: unknown }> {
  return injectJson(asInjectable(context.app), {
    method: 'POST',
    url: '/api/v1/auth/login/password',
    headers: { 'x-forwarded-for': ip },
    payload: { loginId, password },
  }) as Promise<{ statusCode: number; headers: Record<string, unknown>; body: unknown }>;
}

describe('S4-01 HTTP：数据库账号锁定返回 429 与重试信息', () => {
  it('两个来源达到账号阈值后锁定；429 带 Retry-After/retryAfter，且不泄露账号是否存在', async () => {
    const context = await createContext({
      session: null,
      config: createTestConfig({
        AUTH_THROTTLE_WINDOW_SECONDS: '60',
        AUTH_ACCOUNT_FAILURE_LIMIT: '4',
        AUTH_ACCOUNT_DISTINCT_IP_MIN: '2',
        AUTH_PAIR_FAILURE_LIMIT: '2',
        AUTH_IP_FAILURE_LIMIT: '8',
        AUTH_LOCK_BASE_SECONDS: '1',
        AUTH_LOCK_MAX_SECONDS: '60',
      }),
    });
    const userId = context.family.scope.userId;
    const loginRow = await context.pool.query<{ login_id: string }>(
      'SELECT login_id FROM users WHERE id = $1',
      [userId],
    );
    const loginId = loginRow.rows[0]!.login_id;
    const password = 'CorrectPass-12345';
    // 测试合成口令 `CorrectPass-12345` 的 Argon2id 摘要（非真实凭据）。
    await context.pool.query(
      `INSERT INTO password_credentials (user_id, password_hash, params_version)
       VALUES ($1, $2, 1)`,
      [userId, SYNTHETIC_PASSWORD_HASH],
    );

    for (const ip of ['198.51.100.1', '198.51.100.2']) {
      for (let index = 0; index < 2; index += 1) {
        const response = await loginRequest(context, ip, loginId, 'wrong-password');
        expect(response.statusCode).toBe(401);
        expect(Problem.parse(response.body).code).toBe('INVALID_CREDENTIALS');
      }
    }

    const blocked = await loginRequest(context, '198.51.100.3', loginId, password);
    expect(blocked.statusCode).toBe(429);
    const problem = Problem.parse(blocked.body);
    expect(problem.code).toBe('RATE_LIMITED');
    expect(problem.retryAfter).toBeGreaterThan(0);
    const retryAfter = Number(blocked.headers['retry-after']);
    expect(retryAfter).toBeGreaterThanOrEqual(1);
    expect(problem.retryAfter).toBe(retryAfter);
  });
});

describe('S4-02 HTTP：Cookie 安全属性的部署环境适配', () => {
  it('本机 HTTP 模式不使用 __Host- 前缀/ Secure，但保留 HttpOnly/SameSite/Path', async () => {
    const context = await createContext({
      session: null,
      config: createTestConfig({ SESSION_COOKIE_SECURE: 'false' }),
    });
    const userId = context.family.scope.userId;
    const loginRow = await context.pool.query<{ login_id: string }>(
      'SELECT login_id FROM users WHERE id = $1',
      [userId],
    );
    const recoveryCode = 'DEVL-CODE-0001';
    await context.pool.query('INSERT INTO recovery_codes (id, user_id, code_hash) VALUES ($1, $2, $3)', [
      crypto.randomUUID(),
      userId,
      hashSecret(normalizeRecoveryCode(recoveryCode)),
    ]);

    const response = await injectJson(asInjectable(context.app), {
      method: 'POST',
      url: '/api/v1/auth/recovery/change',
      headers: { 'idempotency-key': 'dev-cookie-mode-1' },
      payload: {
        loginId: loginRow.rows[0]!.login_id,
        recoveryCode,
        newPassword: 'NewPass-123456',
      },
    });
    expect(response.statusCode).toBe(200);
    const cookie = String(response.headers['set-cookie']);
    expect(cookie.startsWith('guiwei_sid=')).toBe(true);
    expect(cookie).not.toContain('Secure');
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('SameSite=Lax');
    expect(cookie).toContain('Path=/');
  });
});
