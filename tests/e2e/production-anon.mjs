/**
 * 生产环境匿名只读检查（task-133 B）。
 *
 * 安全边界：只做匿名 GET/HEAD 与一次不完成注册的 `register/begin` bootstrap 探测；
 * 不输入任何凭据、不注册账号、不携带 Cookie。默认目标为生产级测试环境，可用 `--base-url` 覆盖。
 *
 * 用法：`node tests/e2e/production-anon.mjs [--base-url https://example.com]`
 */

import tls from 'node:tls';

const DEFAULT_BASE = 'https://abcde.example.invalid';
const baseArgIndex = process.argv.indexOf('--base-url');
const BASE = (baseArgIndex >= 0 ? process.argv[baseArgIndex + 1] : DEFAULT_BASE).replace(/\/+$/u, '');
const HOST = new URL(BASE).hostname;
const TIMEOUT = 20_000;

let passed = 0;
let failed = 0;
const notes = [];

/** 记录断言。 */
function check(name, ok, detail = '') {
  if (ok) {
    passed += 1;
    console.log(`PASS  ${name}${detail ? `  (${detail})` : ''}`);
  } else {
    failed += 1;
    console.log(`FAIL  ${name}${detail ? `  (${detail})` : ''}`);
  }
}

/** 带超时的 fetch（匿名，不发送 Cookie/凭据）。 */
async function request(url, init = {}) {
  const response = await fetch(url, {
    ...init,
    redirect: init.redirect ?? 'manual',
    signal: AbortSignal.timeout(TIMEOUT),
    headers: { 'user-agent': 'guiwei-qa-anon-readonly', ...init.headers },
  });
  const text = await response.text();
  return { response, text };
}

/** TLS 证书信息（强制校验；失败即证书不可信）。 */
async function certificateInfo() {
  return new Promise((resolve) => {
    const socket = tls.connect({ host: HOST, port: 443, servername: HOST, rejectUnauthorized: true, timeout: TIMEOUT }, () => {
      const cert = socket.getPeerCertificate();
      resolve({
        authorized: socket.authorized,
        error: socket.authorizationError ?? null,
        subject: cert.subject?.CN ?? null,
        issuer: cert.issuer?.O ?? cert.issuer?.CN ?? null,
        validTo: cert.valid_to ?? null,
      });
      socket.destroy();
    });
    socket.on('error', (error) => resolve({ authorized: false, error: error.message }));
    socket.on('timeout', () => {
      resolve({ authorized: false, error: 'tls timeout' });
      socket.destroy();
    });
  });
}

async function main() {
  console.log(`===== 生产匿名只读检查：${BASE} =====`);

  // 1. 证书/HTTPS。
  const cert = await certificateInfo();
  check('证书由系统信任链校验通过（Let\'s Encrypt 等公共 CA）', cert.authorized === true, cert.error ?? cert.issuer ?? '');
  check('证书在有效期内', Boolean(cert.validTo), `validTo=${cert.validTo ?? 'unknown'}`);

  // 2. 首页/健康。
  const root = await request(`${BASE}/`);
  check('/ 返回 200 且为 HTML', root.response.status === 200 && /text\/html/u.test(root.response.headers.get('content-type') ?? ''), `status=${root.response.status}`);
  check('/ 无外部重定向', !root.response.headers.get('location'), root.response.headers.get('location') ?? 'no-location');
  for (const path of ['/healthz', '/readyz']) {
    const result = await request(`${BASE}${path}`);
    let body = null;
    try { body = JSON.parse(result.text); } catch { body = null; }
    check(`${path} 返回 200 且健康响应非空（ok/JSON）`, result.response.status === 200 && result.text.trim().length > 0, `status=${result.response.status} body=${String(result.text).slice(0, 80)}`);
    if (path === '/readyz' && result.response.status === 200) {
      notes.push(`readyz=${JSON.stringify(body ?? result.text.slice(0, 120))}`);
    }
  }

  // 3. PWA 资源。
  // Web App Manifest 实际资源为 /manifest.webmanifest；`/manifest` 走 SPA fallback（记录事实，不作为文件断言）。
  const manifest = await request(`${BASE}/manifest`);
  const manifestFile = await request(`${BASE}/manifest.webmanifest`);
  const manifestOk = manifestFile.response.status === 200 && /json/u.test(manifestFile.response.headers.get('content-type') ?? '');
  check(
    'PWA manifest 资源可访问且为 JSON（/manifest.webmanifest）',
    manifestOk,
    `status=${manifestFile.response.status} type=${manifestFile.response.headers.get('content-type') ?? ''}`,
  );
  notes.push(`/manifest status=${manifest.response.status} type=${manifest.response.headers.get('content-type') ?? ''}（SPA fallback）`);
  const sw = await request(`${BASE}/sw.js`);
  check('/sw.js 返回 200 且为 JavaScript', sw.response.status === 200 && /javascript/u.test(sw.response.headers.get('content-type') ?? ''), `status=${sw.response.status} type=${sw.response.headers.get('content-type') ?? ''}`);

  // 4. 文档与 SPA 深链。
  const docs = await request(`${BASE}/docs/`);
  check('/docs/ 返回 200', docs.response.status === 200, `status=${docs.response.status}`);
  const deep = await request(`${BASE}/rooms`);
  check('SPA 深链 /rooms 返回 200 应用壳（history fallback）', deep.response.status === 200 && /text\/html/u.test(deep.response.headers.get('content-type') ?? ''), `status=${deep.response.status}`);

  // 5. HTTP→HTTPS 301。
  const httpUrl = `http://${HOST}/`;
  const httpResult = await request(httpUrl);
  const location = httpResult.response.headers.get('location') ?? '';
  check('HTTP 入口 301/308 到 HTTPS', [301, 308].includes(httpResult.response.status) && location.startsWith('https://'), `status=${httpResult.response.status} location=${location}`);

  // 6. API 匿名 401。
  const api = await request(`${BASE}/api/v1/auth/session`);
  let problem = null;
  try { problem = JSON.parse(api.text); } catch { problem = null; }
  check('API /auth/session 匿名返回 401 Problem', api.response.status === 401 && problem !== null, `status=${api.response.status} code=${problem?.code ?? 'none'}`);

  // 7. register/begin bootstrap 探测（不完成注册）。
  const begin = await request(`${BASE}/api/v1/auth/register/begin`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ displayName: 'qa-anon-probe' }),
  });
  let beginBody = null;
  try { beginBody = JSON.parse(begin.text); } catch { beginBody = null; }
  const beginOk = begin.response.status === 200 && typeof beginBody?.bootstrap === 'boolean' && typeof beginBody?.challengeId === 'string';
  const beginBlocked = [403, 409, 429].includes(begin.response.status);
  check(
    'register/begin 匿名 bootstrap 探测（200 含 bootstrap/challenge 或明确 403/409/429）',
    beginOk || beginBlocked,
    `status=${begin.response.status} bootstrap=${String(beginBody?.bootstrap)} code=${beginBody?.code ?? 'none'}`,
  );
  if (beginOk) {
    check('register/begin bootstrap 标志为布尔且 challenge/options 就绪', typeof beginBody.bootstrap === 'boolean' && beginBody.options !== undefined, `bootstrap=${String(beginBody.bootstrap)}`);
  }

  console.log(`\n----- 生产匿名只读检查：${passed} PASS / ${failed} FAIL -----`);
  for (const note of notes) console.log(`NOTE  ${note}`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((error) => {
  console.error(`检查异常：${error instanceof Error ? error.stack : String(error)}`);
  process.exit(1);
});
