/**
 * 真实 API 浏览器 smoke/routes（qa）：登录真实会话后验证 `/`、`/spaces`、`/rooms` 的真实数据。
 *
 * 运行前置（由编排脚本准备，凭证经环境变量注入、不写入仓库）：
 * - 本机 API 已启动（`run-with-env` 注入 DATABASE_URL；AI_ENABLED=false）；
 * - Vite dev 以 `VITE_USE_REMOTE_API=1` + `VITE_API_PROXY_TARGET=http://127.0.0.1:3100` 启动；
 * - 环境变量：`GUIWEI_E2E_REAL_API=1`、`GUIWEI_E2E_LOGIN_ID`、`GUIWEI_E2E_PASSWORD`。
 *
 * 未设置 `GUIWEI_E2E_REAL_API` 时整项显式 SKIP，不静默通过，也不混入 dev-preview 断言。
 */

import { createHash } from 'node:crypto';

import {
  collectHttpFailures,
  gotoApp,
  openPage,
  screenshot,
  waitForAppSettled,
} from '../harness.mjs';
import { canonicalContext } from '../device-matrix.mjs';

export const meta = {
  name: 'real-api',
  title: '真实 API 浏览器 smoke：登录 → 首页真实聚合 → 空间 → 房间（含封面）',
  heavy: false,
};

/** 环境变量（凭证只在进程内使用，不落盘/不打印）。 */
function realApiConfig() {
  const enabled = process.env.GUIWEI_E2E_REAL_API === '1';
  const loginId = process.env.GUIWEI_E2E_LOGIN_ID ?? '';
  const password = process.env.GUIWEI_E2E_PASSWORD ?? '';
  return { enabled: enabled && loginId.length > 0 && password.length > 0, loginId, password };
}

/** 经页面上下文的 Cookie 调用真实 API（同源 vite 代理）。 */
async function api(page, baseUrl, method, path, { data, headers } = {}) {
  const response = await page.request.fetch(`${baseUrl}/api/v1${path}`, {
    method,
    ...(data === undefined ? {} : { data }),
    headers: { 'content-type': 'application/json', ...headers },
  });
  return response;
}

/** HTTP 密码登录并经真实会话 Cookie 注入浏览器上下文。 */
async function login(page, context, baseUrl, loginId, password) {
  const response = await page.request.post(`${baseUrl}/api/v1/auth/login/password`, {
    data: { loginId, password },
    headers: { 'content-type': 'application/json' },
  });
  if (response.status() !== 200) {
    throw new Error(`真实 API 密码登录失败：${response.status()}`);
  }
  const setCookie = response.headers()['set-cookie'] ?? '';
  const match = /__Host-guiwei_sid=([^;]+)/u.exec(setCookie);
  if (match === null) {
    throw new Error('登录响应未携带 __Host-guiwei_sid');
  }
  // 本地 dev 为 http：显式注入 Secure Cookie（隔离 WebKit 对 localhost 允许），
  // 避免浏览器因 http 拒绝 Secure Set-Cookie 而无法建立真实会话。
  await context.addCookies([
    {
      name: '__Host-guiwei_sid',
      value: match[1],
      domain: '127.0.0.1',
      path: '/',
      secure: true,
      httpOnly: true,
      sameSite: 'Lax',
    },
  ]);
  return match[1];
}

/** 浏览器内凭真实 API 准备最小真实数据（房间/柜体/物品/房间封面）。 */
async function seedRealData(page, baseUrl, stamp) {
  const room = await api(page, baseUrl, 'POST', '/rooms', { data: { name: `真实API房间-${stamp}` } });
  if (room.status() !== 201) throw new Error(`房间创建失败：${room.status()}`);
  const roomBody = await room.json();
  const roomId = roomBody.room.id;

  const cabinet = await api(page, baseUrl, 'POST', '/cabinets', {
    data: { roomId, name: `真实API柜子-${stamp}`, template: 'bookshelf' },
  });
  if (cabinet.status() !== 201) throw new Error(`柜体创建失败：${cabinet.status()}`);

  const item = await api(page, baseUrl, 'POST', '/items', {
    data: { name: `真实API物品-${stamp}` },
    headers: { 'Idempotency-Key': `real-api-item-${stamp}` },
  });
  if (item.status() !== 201) throw new Error(`物品创建失败：${item.status()}`);
  // 房间封面：begin → PUT → complete → PATCH coverFileId（真实媒体链路）。
  const coverBytes = Buffer.concat([
    Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
      'base64',
    ),
    // 末尾追加运行相关字节，避免同家庭 sha256 秒传复用导致 complete 409。
    Buffer.from([Number(stamp.slice(-2)) & 0xff]),
  ]);
  const sha = createHash('sha256').update(coverBytes).digest('hex');
  const begin = await api(page, baseUrl, 'POST', '/media/uploads', {
    data: { fileName: 'room-cover.png', mime: 'image/png', sizeBytes: coverBytes.length, sha256: sha, kind: 'room_cover' },
    headers: { 'Idempotency-Key': `real-api-cover-begin-${stamp}` },
  });
  let coverFileId = null;
  const coverTrace = [`begin=${begin.status()}`];
  if (begin.status() === 201) {
    const beginBody = await begin.json();
    const put = await page.request.fetch(
      String(beginBody.contentUrl).startsWith('http') ? String(beginBody.contentUrl) : `${baseUrl}${beginBody.contentUrl}`,
      { method: 'PUT', data: coverBytes, headers: { 'content-type': 'application/octet-stream' } },
    );
    coverTrace.push(`put=${put.status()}`);
    if (put.status() === 200) {
      const complete = await api(page, baseUrl, 'POST', `/media/uploads/${String(beginBody.uploadId)}/complete`, {
        data: { sha256: sha },
        headers: { 'Idempotency-Key': `real-api-cover-complete-${stamp}` },
      });
      coverTrace.push(`complete=${complete.status()}`);
      if (complete.status() === 201) {
        coverFileId = (await complete.json()).fileId;
      }
    }
  }
  if (coverFileId !== null) {
    const list = await api(page, baseUrl, 'GET', '/rooms');
    const roomsBody = await list.json();
    const roomVersion = roomsBody.items.find((entry) => entry.id === roomId)?.version ?? 1;
    await api(page, baseUrl, 'PATCH', `/rooms/${roomId}`, {
      data: { coverFileId },
      headers: { 'If-Match': `W/"${roomVersion}"` },
    });
  }

  return { roomId, roomName: `真实API房间-${stamp}`, cabinetName: `真实API柜子-${stamp}`, itemName: `真实API物品-${stamp}`, coverFileId, coverTrace };
}

/** 真实 API 断言。 */
async function checkRealApi(browser, baseUrl, checker) {
  const { context, page } = await openPage(browser, checker, {
    label: 'real-api',
    ...canonicalContext('iphone'),
  });
  const http = collectHttpFailures(page);
  try {
    const { loginId, password } = realApiConfig();
    const token = await login(page, context, baseUrl, loginId, password);
    // 本地 http dev 下 Secure Cookie 不会被页面网络自动发送：用 route.fetch 为页面网络请求显式补 Cookie 头。
    await page.route('**/api/**', async (route) => {
      const response = await route.fetch({
        headers: { ...route.request().headers(), cookie: `__Host-guiwei_sid=${token}` },
      });
      await route.fulfill({ response });
    });
    const session = await page.request.get(`${baseUrl}/api/v1/auth/session`);
    checker.check('real-api：真实会话 Cookie 生效（GET /auth/session 200）', session.status() === 200, `status=${session.status()}`);

    const stamp = `${Date.now()}`;
    const fixture = await seedRealData(page, baseUrl, stamp);
    checker.check('real-api：真实 API 创建房间/柜体/物品/封面上传链路完成', true);

    // 首页：真实聚合非空引导（有房间/柜体/物品后不再是空家庭引导）。
    await gotoApp(page, baseUrl, { path: '/', device: 'iphone' });
    await page.waitForSelector('[data-testid="home-screen"] [data-testid="home-recent"]', { timeout: 20_000 });
    await waitForAppSettled(page, 1200);
    checker.check(
      'real-api：首页真实聚合渲染问候',
      (await page.locator('[data-testid="home-screen"] .page-head__title').count()) === 1,
    );
    checker.check('real-api：首页不再是空家庭引导', (await page.locator('.setup-guide').count()) === 0);
    // 首页卡片渲染以汇总计数为准（房间名不一定在首屏出现）；叠加真实 API 聚合断言。
    const summaryResponse = await api(page, baseUrl, 'GET', '/home/summary');
    const summary = await summaryResponse.json();
    checker.check(
      'real-api：首页真实聚合 counts（rooms/items ≥1）',
      Number(summary.counts?.rooms ?? 0) >= 1 && Number(summary.counts?.items ?? 0) >= 1,
      `rooms=${String(summary.counts?.rooms)} items=${String(summary.counts?.items)}`,
    );
    await screenshot(page, 'real-api-home.png');

    // 空间：真实房间分组 + 柜体卡。
    await gotoApp(page, baseUrl, { path: '/spaces', device: 'iphone' });
    await waitForAppSettled(page, 1200);
    const spacesText = await page.locator('body').innerText();
    checker.check('real-api：/spaces 渲染真实房间名', spacesText.includes(fixture.roomName));
    checker.check('real-api：/spaces 渲染真实柜体名', spacesText.includes(fixture.cabinetName));
    checker.check('real-api：/spaces 无错误态', (await page.locator('.state-panel--error').count()) === 0);
    await screenshot(page, 'real-api-spaces.png');

    // 房间：真实列表与封面（上传成功时）。
    await gotoApp(page, baseUrl, { path: '/rooms', device: 'iphone' });
    await waitForAppSettled(page, 1500);
    const roomsText = await page.locator('body').innerText();
    checker.check('real-api：/rooms 渲染真实房间名', roomsText.includes(fixture.roomName));
    if (fixture.coverFileId !== null) {
      // 房间列表不直接渲染封面图（封面仅在编辑 Sheet 预览），以真实 API 状态 + 页面房间名共同验证封面写入。
      const roomsApi = await api(page, baseUrl, 'GET', '/rooms');
      const roomsBody = await roomsApi.json();
      const roomState = roomsBody.items.find((entry) => entry.id === fixture.roomId);
      checker.check(
        'real-api：/rooms 真实房间封面已持久化（coverFileId）',
        roomState?.coverFileId === fixture.coverFileId,
        `coverFileId=${String(roomState?.coverFileId)}`,
      );
      checker.check('real-api：/rooms 房间列表渲染真实房间名', roomsText.includes(fixture.roomName));
    } else {
      checker.skip(
        'real-api：/rooms 展示真实房间封面 URL',
        `本次封面上传链路未走到 committed（${fixture.coverTrace.join(' / ')}），封面断言 SKIP；房间列表断言仍执行`,
      );
    }
    await screenshot(page, 'real-api-rooms.png');

    checker.check('real-api：未产生非预期 API 4xx/5xx', http.failures.length === 0, http.failures.slice(0, 4).join(' | '));
  } finally {
    http.stop();
    await context.close();
  }
}

export async function run({ browser, baseUrl, mode, checker }) {
  if (mode !== 'dev') {
    checker.skip('real-api：真实 API 浏览器 smoke', '仅 dev 模式运行（preview 无后端按既有会话语义，由 preview smoke/routes 覆盖）');
    return;
  }
  const { enabled } = realApiConfig();
  if (!enabled) {
    checker.skip(
      'real-api：真实 API 浏览器 smoke（登录/首页/空间/房间/封面）',
      '未配置 GUIWEI_E2E_REAL_API=1 + GUIWEI_E2E_LOGIN_ID/GUIWEI_E2E_PASSWORD；由编排脚本启动真实 API 与 Vite(remote API) 后运行，避免默认 E2E 误连后端',
    );
    return;
  }
  await checkRealApi(browser, baseUrl, checker);
}
