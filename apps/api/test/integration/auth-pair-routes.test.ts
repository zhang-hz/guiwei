import { randomUUID } from 'node:crypto';

import {
  PairApproveResponse,
  PairInspectResponse,
  PairPendingResponse,
  PairStartResponse,
  Problem,
  SessionResponse,
} from '@guiwei/shared';
import { afterEach, describe, expect, it } from 'vitest';

import type { WebAuthnPort } from '@guiwei/backend';

import { injectJson } from '../../../../tests/helpers/fastify-inject';
import { asInjectable } from '../support/inject-adapter';
import { createApiTestContext, type ApiTestContext } from '../support/api-test-fixture';

/**
 * 手机扫码登录端点级验收（L3）。
 *
 * 覆盖：start → pending 轮询 → 手机 inspect（UV required 选项）→ approve → PC 一次性兑换会话；
 * 错误 secret/用户码、拒绝、过期、重复轮询、来源限流；二维码 payload 只带 fragment secret。
 *
 * 依赖：测试库全量迁移（含 0024）；WebAuthn 使用确定性假端口，只验证 API/状态机与 UV 参数传递。
 */

const contexts: ApiTestContext[] = [];

afterEach(async () => {
  while (contexts.length > 0) {
    await contexts.pop()?.close();
  }
});

/** 确定性 WebAuthn 端口：记录 step-up 选项并接受任意断言。 */
function createPairWebAuthn(): WebAuthnPort {
  let counter = 0;
  return {
    async createRegistrationOptions() {
      return { challenge: 'fake' };
    },
    async verifyRegistration() {
      return {
        credentialId: Buffer.from('pair-register'),
        publicKey: Buffer.from('pair-public-key'),
        counter: 0,
        transports: ['internal'],
        backupEligible: true,
        backupState: true,
        deviceName: 'test',
      };
    },
    async createAuthenticationOptions(input) {
      return {
        challenge: input.challenge,
        userVerification: 'required',
        allowCredentials: input.allowCredentialIds.map((id) => ({ id, type: 'public-key' })),
      };
    },
    async verifyAuthentication() {
      counter += 1;
      return { newCounter: counter, userVerified: true };
    },
  };
}

/** 创建并登记上下文（默认注入扫码假 WebAuthn）。 */
async function createContext(): Promise<ApiTestContext> {
  const context = await createApiTestContext({ webAuthn: createPairWebAuthn() });
  contexts.push(context);
  return context;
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
  const problem = Problem.parse(response.body);
  expect(problem.code).toBe(expectedCode);
}

/** 拆分二维码 payload 的 fragment（模拟手机扫码）。 */
function parseQr(payload: string): { qrSecret: string; userCode: string } {
  const url = new URL(payload);
  expect(url.pathname).toBe('/pair');
  const params = new URLSearchParams(url.hash.slice(1));
  return { qrSecret: params.get('s') ?? '', userCode: params.get('c') ?? '' };
}

/** 插入一条与假 WebAuthn 匹配的 Passkey。 */
async function insertPasskey(context: ApiTestContext): Promise<string> {
  const credentialId = Buffer.from(`pair-credential-${randomUUID()}`);
  await context.pool.query(
    `INSERT INTO passkeys
       (id, user_id, credential_id, public_key, counter, transports, device_name, backup_eligible, backup_state)
     VALUES ($1,$2,$3,$4,0,'{internal}',$5,true,false)`,
    [randomUUID(), context.family.userId, credentialId, Buffer.from('pair-key'), '手机'],
  );
  return credentialId.toString('base64url');
}

/** 开始一次配对并返回二维码拆解结果。 */
async function startPair(context: ApiTestContext) {
  const response = await injectJson(asInjectable(context.app), {
    method: 'POST',
    url: '/api/v1/auth/pair/start',
    payload: {},
  });
  expect(response.statusCode).toBe(201);
  const parsed = PairStartResponse.parse(response.body);
  return { parsed, qr: parseQr(parsed.qrPayload) };
}

describe('手机扫码登录', () => {
  it('start 返回二维码（secret 只在 fragment）与一次性轮询凭证；pending 返回 202', async () => {
    const context = await createContext();
    const { parsed, qr } = await startPair(context);
    expect(parsed.qrPayload).toContain('/pair#s=');
    expect(parsed.qrPayload).not.toContain(parsed.pollToken);
    expect(parsed.qrPayload).not.toContain(parsed.pairId);
    expect(parsed.qrDataUrl.startsWith('data:image/png;base64,')).toBe(true);
    expect(parsed.userCode).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/u);
    expect(qr.qrSecret.length).toBeGreaterThanOrEqual(32);

    const pending = await injectJson(asInjectable(context.app), {
      method: 'GET',
      url: `/api/v1/auth/pair/status/${parsed.pairId}`,
      headers: { 'x-pair-poll-token': parsed.pollToken },
    });
    expect(pending.statusCode).toBe(202);
    expect(PairPendingResponse.parse(pending.body).status).toBe('pending');
    expect(String(pending.headers['cache-control'])).toContain('no-store');
  });

  it('手机 inspect：错误 secret/用户码统一 PAIR_INVALID；无 Passkey 时 422', async () => {
    const context = await createContext();
    const { parsed, qr } = await startPair(context);

    await expectProblem(
      context,
      {
        method: 'POST',
        url: '/api/v1/auth/pair/inspect',
        payload: { qrSecret: 'x'.repeat(43), userCode: qr.userCode },
      },
      404,
      'PAIR_INVALID',
    );
    await expectProblem(
      context,
      {
        method: 'POST',
        url: '/api/v1/auth/pair/inspect',
        payload: { qrSecret: qr.qrSecret, userCode: 'AAAA-AAAA' },
      },
      404,
      'PAIR_INVALID',
    );

    // 无 Passkey 的账号不能批准：显式 422（不允许仅凭会话 Cookie 批准）。
    await expectProblem(
      context,
      {
        method: 'POST',
        url: '/api/v1/auth/pair/inspect',
        payload: { qrSecret: qr.qrSecret, userCode: qr.userCode },
      },
      422,
      'PAIR_STEPUP_REQUIRED',
    );
    await insertPasskey(context);

    // 正确凭证：返回 PC 上下文 + UV required 的 step-up 选项。
    const inspected = await injectJson(asInjectable(context.app), {
      method: 'POST',
      url: '/api/v1/auth/pair/inspect',
      payload: { qrSecret: qr.qrSecret, userCode: qr.userCode },
    });
    expect(inspected.statusCode).toBe(200);
    const body = PairInspectResponse.parse(inspected.body);
    expect(body.pairId).toBe(parsed.pairId);
    expect(body.userCode).toBe(`${qr.userCode.slice(0, 4)}-${qr.userCode.slice(4)}`);
    expect(body.pcContext.label.length).toBeGreaterThan(0);
    expect(body.options['userVerification']).toBe('required');
    expect(Array.isArray(body.options['allowCredentials'])).toBe(true);
  });

  it('批准 → PC 轮询一次性兑换会话；重复轮询 409，不重复 Set-Cookie', async () => {
    const context = await createContext();
    const credentialId = await insertPasskey(context);
    const { parsed, qr } = await startPair(context);

    const inspected = await injectJson(asInjectable(context.app), {
      method: 'POST',
      url: '/api/v1/auth/pair/inspect',
      payload: { qrSecret: qr.qrSecret, userCode: qr.userCode },
    });
    expect(inspected.statusCode).toBe(200);
    const inspectBody = PairInspectResponse.parse(inspected.body);

    const approved = await injectJson(asInjectable(context.app), {
      method: 'POST',
      url: '/api/v1/auth/pair/approve',
      payload: {
        pairId: inspectBody.pairId,
        qrSecret: qr.qrSecret,
        userCode: qr.userCode,
        challengeId: inspectBody.challengeId,
        credential: { id: credentialId, type: 'public-key', response: {} },
      },
    });
    expect(approved.statusCode).toBe(200);
    expect(PairApproveResponse.parse(approved.body).status).toBe('approved');

    // 并发轮询：行锁保证只有一个请求消费票据并拿到 Set-Cookie，另一个返回 409。
    const poll = () =>
      injectJson(asInjectable(context.app), {
        method: 'GET',
        url: `/api/v1/auth/pair/status/${parsed.pairId}`,
        headers: { 'x-pair-poll-token': parsed.pollToken },
      });
    const responses = await Promise.all([poll(), poll()]);
    expect(responses.map((response) => response.statusCode).sort()).toEqual([200, 409]);
    const exchanged = responses.find((response) => response.statusCode === 200)!;
    SessionResponse.parse(exchanged.body);
    const setCookie = String(exchanged.headers['set-cookie']);
    expect(setCookie).toContain('__Host-guiwei_sid=');
    expect(setCookie).toContain('HttpOnly');
    expect(setCookie).toContain('Secure');
    expect(setCookie).toContain('SameSite=Lax');

    await expectProblem(
      context,
      {
        method: 'GET',
        url: `/api/v1/auth/pair/status/${parsed.pairId}`,
        headers: { 'x-pair-poll-token': parsed.pollToken },
      },
      409,
      'PAIR_CONSUMED',
    );
    const row = await context.pool.query<{ status: string; session_count: string }>(
      `SELECT p.status,
              (SELECT count(*)::text FROM sessions s WHERE s.user_id = p.approved_by) AS session_count
         FROM auth_pair_requests p WHERE p.id = $1`,
      [parsed.pairId],
    );
    expect(row.rows[0]?.status).toBe('consumed');
    expect(Number(row.rows[0]?.session_count)).toBeGreaterThanOrEqual(1);
    const audit = await context.pool.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM audit_logs
        WHERE action IN ('auth.pair.approved', 'auth.pair.consumed')`,
    );
    expect(Number(audit.rows[0]?.count)).toBeGreaterThanOrEqual(2);
  });

  it('step-up 断言失败：不批准，attempts/审计在回滚边界外持久化', async () => {
    const failingWebAuthn: WebAuthnPort = {
      ...createPairWebAuthn(),
      async verifyAuthentication() {
        throw new Error('uv=false');
      },
    };
    const context = await createApiTestContext({ webAuthn: failingWebAuthn });
    contexts.push(context);
    const credentialId = await insertPasskey(context);
    const { parsed, qr } = await startPair(context);
    const inspected = await injectJson(asInjectable(context.app), {
      method: 'POST',
      url: '/api/v1/auth/pair/inspect',
      payload: { qrSecret: qr.qrSecret, userCode: qr.userCode },
    });
    const inspectBody = PairInspectResponse.parse(inspected.body);
    await expectProblem(
      context,
      {
        method: 'POST',
        url: '/api/v1/auth/pair/approve',
        payload: {
          pairId: inspectBody.pairId,
          qrSecret: qr.qrSecret,
          userCode: qr.userCode,
          challengeId: inspectBody.challengeId,
          credential: { id: credentialId, type: 'public-key', response: {} },
        },
      },
      401,
      'AUTH_CHALLENGE_INVALID',
    );
    const row = await context.pool.query<{ status: string; attempts: number }>(
      'SELECT status, attempts FROM auth_pair_requests WHERE id = $1',
      [parsed.pairId],
    );
    expect(row.rows[0]).toEqual({ status: 'pending', attempts: 1 });
    const audit = await context.pool.query<{ count: string }>(
      "SELECT count(*)::text AS count FROM audit_logs WHERE action = 'auth.pair.stepup_failed'",
    );
    expect(Number(audit.rows[0]?.count)).toBe(1);
  });

  it('拒绝 → 204 且 PC 轮询 403；过期 → 410；缺失轮询凭证 → PAIR_INVALID', async () => {
    const context = await createContext();
    await insertPasskey(context);
    const deniedPair = await startPair(context);
    void (await injectJson(asInjectable(context.app), {
      method: 'POST',
      url: '/api/v1/auth/pair/inspect',
      payload: { qrSecret: deniedPair.qr.qrSecret, userCode: deniedPair.qr.userCode },
    }));
    const denied = await injectJson(asInjectable(context.app), {
      method: 'POST',
      url: '/api/v1/auth/pair/deny',
      payload: {
        pairId: deniedPair.parsed.pairId,
        qrSecret: deniedPair.qr.qrSecret,
        userCode: deniedPair.qr.userCode,
      },
    });
    expect(denied.statusCode).toBe(204);
    await expectProblem(
      context,
      {
        method: 'GET',
        url: `/api/v1/auth/pair/status/${deniedPair.parsed.pairId}`,
        headers: { 'x-pair-poll-token': deniedPair.parsed.pollToken },
      },
      403,
      'PAIR_DENIED',
    );

    const expiredPair = await startPair(context);
    await context.pool.query(
      "UPDATE auth_pair_requests SET expires_at = now() - interval '1 second' WHERE id = $1",
      [expiredPair.parsed.pairId],
    );
    await expectProblem(
      context,
      {
        method: 'GET',
        url: `/api/v1/auth/pair/status/${expiredPair.parsed.pairId}`,
        headers: { 'x-pair-poll-token': expiredPair.parsed.pollToken },
      },
      410,
      'PAIR_EXPIRED',
    );
    await expectProblem(
      context,
      {
        method: 'GET',
        url: `/api/v1/auth/pair/status/${expiredPair.parsed.pairId}`,
      },
      404,
      'PAIR_INVALID',
    );
  });

  it('旧的无二次验证 POST /auth/recovery-codes 已移除（404，不存在后门）', async () => {
    const context = await createContext();
    const response = await injectJson(asInjectable(context.app), {
      method: 'POST',
      url: '/api/v1/auth/recovery-codes',
      payload: {},
    });
    expect(response.statusCode).toBe(404);
    expect(Problem.parse(response.body).code).toBe('NOT_FOUND');
  });

  it('来源限流：同一 IP 同时 pending 票据达到上限后 429', async () => {
    const context = await createContext();
    for (let index = 0; index < 3; index += 1) {
      const response = await injectJson(asInjectable(context.app), {
        method: 'POST',
        url: '/api/v1/auth/pair/start',
        payload: {},
      });
      expect(response.statusCode).toBe(201);
    }
    const limited = await injectJson(asInjectable(context.app), {
      method: 'POST',
      url: '/api/v1/auth/pair/start',
      payload: {},
    });
    expect(limited.statusCode).toBe(429);
    expect(Problem.parse(limited.body).code).toBe('RATE_LIMITED');
  });

  it('邀请预检按 IP 限流；重复 loginId 的邀请注册返回 409 而不是 500', async () => {
    const context = await createContext();
    // 公开预览：30 次/分钟后触发 429（不探测邀请是否存在）。
    let previewLimited = false;
    for (let index = 0; index < 31; index += 1) {
      const response = await injectJson(asInjectable(context.app), {
        method: 'GET',
        url: '/api/v1/auth/invite/invalid-token-1234567890',
      });
      if (response.statusCode === 429) {
        previewLimited = true;
        break;
      }
    }
    expect(previewLimited).toBe(true);

    const invitation = await injectJson(asInjectable(context.app), {
      method: 'POST',
      url: '/api/v1/family/invitations',
      payload: { role: 'viewer', ttlDays: 7, maxUses: 1 },
    });
    expect(invitation.statusCode).toBe(201);
    const token = (invitation.body as { token: string }).token;
    const begin = await injectJson(asInjectable(context.app), {
      method: 'POST',
      url: '/api/v1/auth/register/begin',
      payload: { inviteToken: token },
    });
    expect(begin.statusCode).toBe(200);
    const challengeId = (begin.body as { challengeId: string }).challengeId;
    const owner = await context.pool.query<{ login_id: string }>(
      'SELECT login_id FROM users WHERE id = $1',
      [context.family.userId],
    );
    const accepted = await injectJson(asInjectable(context.app), {
      method: 'POST',
      url: `/api/v1/auth/invite/${encodeURIComponent(token)}/accept`,
      headers: { 'idempotency-key': `pair-duplicate-${randomUUID()}` },
      payload: {
        displayName: '重复登录标识',
        loginId: owner.rows[0]!.login_id,
        password: 'ValidPass-12345',
        challengeId,
        credential: { id: 'duplicate-login', type: 'public-key', response: {} },
      },
    });
    expect(accepted.statusCode).toBe(409);
    expect(Problem.parse(accepted.body).code).toBe('CONFLICT');
  });
});
