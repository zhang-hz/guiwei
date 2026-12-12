/**
 * 认证/家庭夹具自测（无后端依赖）。
 *
 * 用本地 mock HTTP server 验证 `fixtures.ts` 的核心能力：
 * - 后端行为不在本仓库真实实现，mock 仅模拟契约形状（SessionResponse、Set-Cookie、Problem+JSON）；
 * - 覆盖 cookie 属性解析、密码登录成功/失败、跨家庭 cookie jar 隔离、恢复码/偏好请求构造、用例清单元数据；
 * - 运行：`node tests/security/auth/fixtures.selftest.mjs`（退出码 0 = 通过）。
 *
 * 注意：这里不是认证实现测试；P3a 落地后用真实后端跑 `auth-family.spec.ts`。
 */

import assert from 'node:assert/strict';
import { createServer } from 'node:http';

import { createDualFamilyFixtures, missingSessionCookieAttributes, parseSetCookieHeader, readSessionCookie, syntheticCredentialsFor, SESSION_COOKIE_NAME } from './fixtures.ts';
import { ENABLE_CHECKLIST, buildAuthFamilyCases, summarizeAuthFamilyCases } from './cases.ts';

/** 断言辅助：输出可读的 PASS 行。 */
function pass(message) {
  console.log(`PASS  ${message}`);
}

function problem(status, code, detail) {
  return {
    status,
    body: JSON.stringify({ type: 'about:blank', title: code, status, code, detail, requestId: 'req-fixture' }),
    headers: { 'content-type': 'application/problem+json' },
  };
}

/** 启动认证域 mock server：只实现夹具需要的契约形状。 */
function startMockServer() {
  const synthetic = {
    'alpha-owner@fixture.test': { password: 'fixture-only-alpha-owner-password', sessionId: 'sess-alpha' },
    'beta-owner@fixture.test': { password: 'fixture-only-beta-owner-password', sessionId: 'sess-beta' },
  };
  const server = createServer((request, response) => {
    const chunks = [];
    request.on('data', (chunk) => chunks.push(chunk));
    request.on('end', () => {
      const rawBody = Buffer.concat(chunks).toString('utf8');
      const body = rawBody ? JSON.parse(rawBody) : {};
      const cookie = request.headers.cookie ?? '';
      const session = cookie
        .split(';')
        .map((part) => part.trim())
        .find((part) => part.startsWith(`${SESSION_COOKIE_NAME}=`));
      const send = (payload) => {
        response.writeHead(payload.status, { 'content-type': 'application/json', ...payload.headers });
        response.end(payload.body ?? '');
      };
      const sendProblem = (status, code, detail) => {
        const payload = problem(status, code, detail);
        response.writeHead(payload.status, payload.headers);
        response.end(payload.body);
      };

      if (request.method === 'POST' && request.url === '/auth/login/password') {
        const account = synthetic[body.loginId];
        if (!account || account.password !== body.password) {
          sendProblem(401, 'INVALID_CREDENTIALS', '凭据错误');
          return;
        }
        const role = body.loginId.startsWith('alpha') ? 'owner' : 'owner';
        const sessionBody = {
          session: { id: account.sessionId, createdAt: '2026-01-01T00:00:00.000Z', expiresAt: '2026-02-01T00:00:00.000Z' },
          user: { id: `user-${body.loginId}`, loginId: body.loginId, displayName: '夹具用户', timezone: 'Asia/Shanghai' },
          family: {
            id: body.loginId.startsWith('alpha') ? 'family-alpha' : 'family-beta',
            name: body.loginId.startsWith('alpha') ? '夹具家庭甲' : '夹具家庭乙',
            role,
            ownerUserId: `user-${body.loginId}`,
          },
          features: { aiEnabled: false, aiAvailable: false, catalogEnabled: true, modelStudio: false },
        };
        response.writeHead(200, {
          'content-type': 'application/json',
          'set-cookie': `${SESSION_COOKIE_NAME}=${account.sessionId}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=3600`,
        });
        response.end(JSON.stringify(sessionBody));
        return;
      }

      if (request.method === 'GET' && request.url === '/auth/session') {
        if (!session) {
          sendProblem(401, 'AUTH_REQUIRED', '请先登录');
          return;
        }
        send({
          status: 200,
          body: JSON.stringify({
            session: { id: session.split('=')[1], createdAt: '2026-01-01T00:00:00.000Z', expiresAt: '2026-02-01T00:00:00.000Z' },
            user: { id: 'user-x', loginId: 'x@fixture.test', displayName: '夹具用户', timezone: 'Asia/Shanghai' },
            family: null,
            features: { aiEnabled: false, aiAvailable: false, catalogEnabled: true, modelStudio: false },
          }),
        });
        return;
      }

      if (request.method === 'POST' && request.url === '/auth/logout') {
        send({ status: 200, body: JSON.stringify({ ok: true }) });
        return;
      }

      if (request.method === 'GET' && request.url === '/auth/sessions') {
        if (!session) {
          sendProblem(401, 'AUTH_REQUIRED', '请先登录');
          return;
        }
        send({ status: 200, body: JSON.stringify({ items: [{ id: 'sess-alpha', current: true }] }) });
        return;
      }

      if (request.method === 'POST' && request.url === '/auth/recovery-codes/rotate') {
        if (!session) {
          sendProblem(401, 'AUTH_REQUIRED', '请先登录');
          return;
        }
        const codes = Array.from({ length: 10 }, (_, index) => `recovery-code-${index + 1}`);
        send({ status: 200, body: JSON.stringify({ codes }) });
        return;
      }

      if (request.method === 'PATCH' && request.url === '/me/preferences') {
        if (!session) {
          sendProblem(401, 'AUTH_REQUIRED', '请先登录');
          return;
        }
        send({
          status: 200,
          body: JSON.stringify({
            preferences: {
              recentSearches: body.recentSearches ?? [],
              notificationPrefs: { mutedKinds: [] },
            },
          }),
        });
        return;
      }

      sendProblem(404, 'NOT_FOUND', '未实现');
    });
  });

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      resolve({ server, baseUrl: `http://127.0.0.1:${address.port}` });
    });
  });
}

async function main() {
  const { server, baseUrl } = await startMockServer();
  try {
    // 1. Cookie 解析与安全属性
    const parsed = parseSetCookieHeader(`${SESSION_COOKIE_NAME}=sid; HttpOnly; Secure; SameSite=Lax; Path=/`);
    assert.equal(parsed.name, SESSION_COOKIE_NAME);
    assert.equal(parsed.attributes.httponly, true);
    assert.deepEqual(missingSessionCookieAttributes(parsed), []);
    assert.deepEqual(missingSessionCookieAttributes({ name: SESSION_COOKIE_NAME, value: 'x', attributes: { httponly: true, secure: true } }), [
      'SameSite=Lax',
      'Path=/',
    ]);
    pass('Set-Cookie 解析与会话 Cookie 安全属性校验');

    // 2. 合成凭据确定性、无真实凭据
    const credentials = syntheticCredentialsFor('alpha', 'owner');
    assert.deepEqual(credentials, syntheticCredentialsFor('alpha', 'owner'));
    assert.ok(credentials.loginId.endsWith('@fixture.test'));
    assert.ok(credentials.password.startsWith('fixture-only-'));
    pass('合成凭据确定性派生且不含真实凭据');

    // 3. 双家庭夹具：独立 cookie jar、登录成功、会话请求携带 Cookie
    const fixtures = createDualFamilyFixtures({ baseUrl });
    const alphaSession = await fixtures.alpha.login('owner');
    assert.equal(alphaSession.role, 'owner');
    assert.ok(alphaSession.sessionCookie);
    assert.deepEqual(missingSessionCookieAttributes(alphaSession.sessionCookie), []);
    assert.ok(fixtures.alpha.cookieHeader()?.includes(SESSION_COOKIE_NAME));
    const current = await fixtures.alpha.session();
    assert.equal(current.status, 200);
    assert.equal(fixtures.alpha.identity.families.alpha.id, alphaSession.member.familyId);
    pass('双家庭夹具：登录创建会话、cookie jar 自动携带会话 Cookie');

    // 4. 错误密码 → 401 INVALID_CREDENTIALS
    const wrong = await fixtures.alpha.attemptLogin({ loginId: syntheticCredentialsFor('alpha', 'owner').loginId, password: 'wrong-password' });
    assert.equal(wrong.status, 401);
    assert.equal(wrong.problem?.code, 'INVALID_CREDENTIALS');
    pass('密码错误返回 401 INVALID_CREDENTIALS Problem');

    // 5. 跨家庭会话隔离：beta 未登录前不带 alpha Cookie，登录后会话独立
    const betaBefore = await fixtures.beta.session();
    assert.equal(betaBefore.status, 401);
    assert.equal(fixtures.beta.cookieHeader(), undefined);
    await fixtures.beta.login('owner');
    assert.ok(!fixtures.beta.cookieHeader()?.includes(alphaSession.sessionCookie.value));
    assert.notEqual(fixtures.alpha.cookieHeader(), fixtures.beta.cookieHeader());
    pass('跨家庭会话隔离：两个独立 cookie jar，互不携带对方会话');

    // 6. 其他端点构造：恢复码 10 个、偏好 recentSearches、会话列表
    const codesResponse = await fixtures.alpha.issueRecoveryCodes();
    assert.equal(codesResponse.status, 200);
    assert.equal(codesResponse.body.codes.length, 10);
    const preferences = await fixtures.alpha.patchPreferences({ recentSearches: ['找剪刀', '找充电器'] });
    assert.equal(preferences.status, 200);
    assert.deepEqual(preferences.body.preferences.recentSearches, ['找剪刀', '找充电器']);
    const sessions = await fixtures.alpha.listSessions();
    assert.equal(sessions.status, 200);
    pass('请求构造：恢复码/个人偏好/会话列表');

    // 7. 登出 + 清理 Cookie 后未认证
    const logout = await fixtures.alpha.logout();
    assert.equal(logout.status, 200);
    fixtures.alpha.clearCookies();
    assert.equal((await fixtures.alpha.session()).status, 401);
    pass('登出并清理 Cookie 后未认证请求返回 401');

    // 8. 用例清单元数据
    const cases = buildAuthFamilyCases();
    const summary = summarizeAuthFamilyCases(cases);
    assert.ok(summary.total >= 40);
    assert.ok(summary.byGroup.auth >= 4);
    assert.ok(summary.byGroup.recovery >= 12);
    assert.ok(summary.byGroup.family >= 6);
    assert.ok(ENABLE_CHECKLIST.length >= 5);
    assert.equal(new Set(cases.map((item) => item.caseId)).size, cases.length);
    pass(`用例清单：${summary.total} 条（auth=${summary.byGroup.auth} session=${summary.byGroup.session} invite=${summary.byGroup.invite} recovery=${summary.byGroup.recovery} family=${summary.byGroup.family} preferences=${summary.byGroup.preferences} passkey=${summary.byGroup.passkey}）`);

    // 9. 响应 Cookie 提取（夹具辅助函数）
    const cookieFromResponse = readSessionCookie(await fixtures.beta.attemptLogin(fixtures.beta.credentials('owner')));
    assert.ok(cookieFromResponse);
    assert.equal(cookieFromResponse.name, SESSION_COOKIE_NAME);
    pass('从登录响应提取会话 Cookie');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
  console.log('\n=== auth fixtures 自测通过 ===');
}

main().catch((error) => {
  console.error(`\n=== auth fixtures 自测失败 ===\n${error?.stack ?? error}`);
  process.exitCode = 1;
});
