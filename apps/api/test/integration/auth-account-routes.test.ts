/**
 * 账号体系端点契约：账号摘要、step-up、添加 Passkey、运维恢复与反枚举。
 *
 * 覆盖：`GET /auth/account` 形状与仅本人语义；无 Passkey/密码时敏感操作 403；
 * 添加 Passkey 的 step-up 前置；重命名/删除不存在凭据 404；运维恢复令牌统一 401；
 * 注册缺少密码 422；匿名 Passkey begin 不按 loginId 返回 allowCredentials。
 *
 * 边界：不执行真实 WebAuthn（成功链路由后端服务层集成测试覆盖）；
 * 不访问外部网络/生产数据库。
 */
import { randomUUID } from 'node:crypto';

import { AccountResponse, PasskeyListResponse, Problem } from '@guiwei/shared';
import { afterEach, describe, expect, it } from 'vitest';

import { injectJson } from '../../../../tests/helpers/fastify-inject';
import { asInjectable } from '../support/inject-adapter';
import { createApiTestContext, type ApiTestContext } from '../support/api-test-fixture';

const contexts: ApiTestContext[] = [];

afterEach(async () => {
  while (contexts.length > 0) {
    await contexts.pop()?.close();
  }
});

/** 创建并登记上下文。 */
async function createContext(
  options: Parameters<typeof createApiTestContext>[0] = {},
): Promise<ApiTestContext> {
  const context = await createApiTestContext(options);
  contexts.push(context);
  return context;
}

/** 发请求并返回状态与 body。 */
async function send(
  context: ApiTestContext,
  method: 'GET' | 'POST' | 'PATCH',
  url: string,
  payload?: Record<string, unknown>,
) {
  return injectJson<Record<string, unknown>>(asInjectable(context.app), {
    method,
    url,
    ...(payload === undefined ? {} : { payload }),
  });
}

describe('账号体系端点契约', () => {
  it('未登录访问 /auth/account 返回 401 AUTH_REQUIRED', async () => {
    const context = await createContext({ session: null });
    const response = await send(context, 'GET', '/api/v1/auth/account');
    expect(response.statusCode).toBe(401);
    expect(Problem.parse(response.body).code).toBe('AUTH_REQUIRED');
  });

  it('GET /auth/account 返回用户名/密码状态/Passkey/会话/恢复与 step-up 状态', async () => {
    const context = await createContext();
    const response = await send(context, 'GET', '/api/v1/auth/account');
    expect(response.statusCode).toBe(200);
    const account = AccountResponse.parse(response.body);
    expect(account.user.id).toBe(context.family.userId);
    expect(account.user.loginId.startsWith('fixture-')).toBe(true);
    expect(account.passwordSet).toBe(false);
    expect(account.passkeys).toEqual([]);
    expect(account.sessions.some((item) => item.current)).toBe(true);
    expect(account.recovery.codesRemaining).toBe(0);
    // 新增可用性字段：没有恢复码时必须明确「可用 0 组、格式 none」，而不是让前端猜。
    expect(account.recovery.availableCount).toBe(0);
    expect(account.recovery.format).toBe('none');
    expect(account.recovery.expiresAt).toBeNull();
    expect(account.recovery.legacyExpiresAt).toBeNull();
    expect(typeof account.timezone).toBe('string');
    for (const session of account.sessions) {
      expect(typeof session.deviceName).toBe('string');
      expect(session.deviceName).not.toContain('Mozilla');
    }
    expect(account.stepUp.active).toBe(false);
  });

  it('无 Passkey 的账号不能开始 step-up 或直接添加 Passkey（403 FORBIDDEN）', async () => {
    const context = await createContext();
    const stepUp = await send(context, 'POST', '/api/v1/auth/step-up/begin', {});
    expect(stepUp.statusCode).toBe(403);
    expect(Problem.parse(stepUp.body).code).toBe('FORBIDDEN');

    const add = await send(context, 'POST', '/api/v1/auth/passkeys/begin', {});
    expect(add.statusCode).toBe(403);
    expect(Problem.parse(add.body).code).toBe('FORBIDDEN');
  });

  it('Passkey 列表只返回摘要；重命名不存在的凭据 404 NOT_FOUND', async () => {
    const context = await createContext();
    const list = await send(context, 'GET', '/api/v1/auth/passkeys');
    expect(list.statusCode).toBe(200);
    expect(PasskeyListResponse.parse(list.body).passkeys).toEqual([]);

    const rename = await send(context, 'PATCH', '/api/v1/auth/passkeys/missing-passkey', {
      label: '新名字',
    });
    expect(rename.statusCode).toBe(404);
    expect(Problem.parse(rename.body).code).toBe('NOT_FOUND');
  });

  it('运维恢复令牌错误/过期/已用统一 401 RECOVERY_CODE_INVALID', async () => {
    const context = await createContext({ session: null });
    const response = await injectJson<Record<string, unknown>>(asInjectable(context.app), {
      method: 'POST',
      url: '/api/v1/auth/recovery/ops/consume',
      payload: { token: 'x'.repeat(43), newPassword: 'OpsRecovered-12345' },
      headers: { 'idempotency-key': randomUUID() },
    });
    expect(response.statusCode).toBe(401);
    expect(Problem.parse(response.body).code).toBe('RECOVERY_CODE_INVALID');
  });

  it('注册缺少密码返回 422 VALIDATION_FAILED（必须设置密码）', async () => {
    const context = await createContext();
    const response = await send(context, 'POST', '/api/v1/auth/register/finish', {
      challengeId: '00000000-0000-4000-8000-000000000000',
      credential: {},
      displayName: '无密码用户',
      loginId: 'no-password-user',
    });
    expect(response.statusCode).toBe(422);
    expect(Problem.parse(response.body).code).toBe('VALIDATION_FAILED');
  });

  it('匿名 Passkey begin 不按 loginId 返回 allowCredentials（反枚举）', async () => {
    const context = await createContext({ session: null });
    const existing = await send(context, 'POST', '/api/v1/auth/passkey/begin', {
      loginId: `fixture-${context.family.userId.slice(0, 8)}`,
    });
    const unknown = await send(context, 'POST', '/api/v1/auth/passkey/begin', {
      loginId: 'definitely-not-exists-1234',
    });
    expect(existing.statusCode).toBe(200);
    expect(unknown.statusCode).toBe(200);
    const existingOptions = existing.body.options as { allowCredentials?: unknown };
    const unknownOptions = unknown.body.options as { allowCredentials?: unknown };
    expect(existingOptions.allowCredentials).toBeUndefined();
    expect(unknownOptions.allowCredentials).toBeUndefined();
  });
});
