/**
 * 轻量冒烟检查：产品壳层 / PRIMARY_NAV / 客户端路由 / 无脚本错误 / 截图产物。
 *
 * 两种运行模式的语义不同（均为预期，不是缺陷）：
 * - dev：DEV 预览会话可进入首页；断言 iPhone 产品壳层、底部主导航（PRIMARY_NAV 4 项）、首页内容、
 *   无横向溢出与客户端路由跳转；开发模式存在预览外框，故不产生 standalone 断言。
 * - preview：生产构建 + 无后端 → 会话引导 401，`/` 按真实语义重定向到 `/onboarding`；
 *   断言重定向目标、密码登录表单（用户名/密码/提交）、恢复码与加入家庭入口、恢复表单可进入并可返回、
 *   standalone 壳层、无横向溢出与「无意外脚本错误」。
 *   `/api/v1/auth/session` 的无后端 404 探测是预期网络失败，用 response 监听证明失败来源仅为该探测。
 *
 * 选择器策略：壳层 `.app[data-device]`、`.app--standalone`、`main.app-main`、`.route-layer .screen`、
 * 导航 `nav[aria-label="主导航"]`、认证表单的稳定 id（`#auth-login-id`/`#auth-password`）与
 * `data-testid`（`auth-submit`/`onboarding-password-entry`/`onboarding-recovery-entry`/`onboarding-invite-entry`）；
 * 不依赖旧原型组件类名或按钮文案（文案会随产品演进变化）。Passkey 可用时认证页以 Passkey 为主路径，
 * 密码表单默认折叠在 `onboarding-password-entry` 之后，断言密码表单前必须先展开该入口。
 */

import {
  collectHttpFailures,
  currentPathname,
  gotoApp,
  openPage,
  screenshot,
  waitForAppSettled,
  waitForPathname,
} from '../harness.mjs';
import { canonicalContext } from '../device-matrix.mjs';

export const meta = {
  name: 'smoke',
  title: '轻量冒烟：产品壳层 / PRIMARY_NAV / 路由跳转 / 无脚本错误（preview 含无后端会话引导）',
  heavy: false,
};

/** 无后端 preview 中预期出现的 API 探测失败（auth/session 401 被静态服务器表现为 404）。 */
const NO_BACKEND_CONSOLE_IGNORE = [
  /Failed to load resource: the server responded with a status of 404 \(Not Found\)/u,
];

/** 断言 HTTP 失败只来自无后端 API 探测（避免把静态资源 404 吞掉）。 */
function checkOnlyApiProbes(failures, checker, label) {
  const nonApi = failures.filter((entry) => !entry.includes('/api/v1/'));
  checker.check(
    `${label}：静态资源无意外 4xx/5xx（无后端时仅 API 探测失败）`,
    nonApi.length === 0,
    nonApi.slice(0, 5).join(' | '),
  );
  checker.check(
    `${label}：存在无后端 API 探测失败（预期会话引导）`,
    failures.some((entry) => entry.includes('/api/v1/auth/session')),
    failures.slice(0, 5).join(' | '),
  );
}

/** dev 模式：DEV 预览会话下的产品壳层与主导航。 */
async function runDev(browser, baseUrl, checker) {
  const { context, page } = await openPage(browser, checker, {
    label: 'smoke',
    ...canonicalContext('iphone'),
  });

  try {
    const response = await gotoApp(page, baseUrl, { path: '/', device: 'iphone', mood: 'porcelain' });
    checker.check('首页请求返回 HTTP 200', response?.status() === 200, `status=${response?.status()}`);

    await page.waitForSelector('.app[data-device="iphone"]', { timeout: 15_000 });
    checker.check('产品壳层渲染（.app[data-device=iphone]）', true);
    checker.check('主内容区 main.app-main 存在', (await page.locator('main.app-main').count()) === 1);

    const nav = page.locator('nav[aria-label="主导航"]');
    checker.check('iPhone 底部主导航（PRIMARY_NAV 投影）存在', (await nav.count()) === 1);
    const navHrefs = await nav
      .locator('a[href]')
      .evaluateAll((links) => links.map((link) => new URL(link.href).pathname));
    checker.check(
      '主导航包含 5 个 PRIMARY_NAV 路由',
      JSON.stringify(navHrefs) === JSON.stringify(['/', '/spaces', '/find', '/models', '/family']),
      navHrefs.join(' , '),
    );

    await waitForAppSettled(page, 600);
    const metrics = await page.evaluate(() => ({
      visibleText: document.body.innerText.trim().length,
      horizontalOverflow: document.documentElement.scrollWidth - window.innerWidth,
    }));
    checker.check('首页渲染出可见内容', metrics.visibleText > 0, `${metrics.visibleText} 字符`);
    checker.check('iPhone 首页无横向溢出', metrics.horizontalOverflow <= 0, `overflow=${metrics.horizontalOverflow}px`);
    await checkDevPreviewShell(page, checker);
    checker.skip('生产 standalone 壳层启用', 'dev 模式包含开发预览外框，standalone 断言在 --server preview 下执行');
    await screenshot(page, 'smoke-iphone-home-dev.png');

    // 客户端路由：点击 PRIMARY_NAV「空间」应更新 pathname 并渲染路由内容（不整页刷新）。
    await nav.getByRole('link', { name: /空间/u }).click();
    await waitForPathname(page, '/spaces');
    checker.check('PRIMARY_NAV 跳转到 /spaces', true, page.url());
    checker.check('路由内容随客户端路由更新', (await page.locator('.route-layer .screen').count()) >= 1);
  } finally {
    await context.close();
  }
}

/** DEV 预览应保留设备框与切换器（开发体验不退化）。 */
async function checkDevPreviewShell(page, checker) {
  checker.check('DEV 预览设备框存在（.stage[data-device]）', (await page.locator('.stage[data-device="iphone"]').count()) === 1);
  checker.check('DEV 预览切换器说明存在（stage__caption）', (await page.locator('.stage__caption').count()) === 1);
  // ≤759px 视口下 .device-switch 按既有设计隐藏，innerText 不可见：断言 DOM 中的设备切换按钮存在。
  checker.check(
    'DEV 预览包含设备档切换按钮（.device-switch button）',
    (await page.locator('.device-switch button').count()) >= 3,
    `buttons=${await page.locator('.device-switch button').count()}`,
  );
}

/** 生产构建不得渲染模拟器状态栏/home indicator/设备岛等预览外壳（部署验收阻断项）。 */
async function checkNoSimulatorChrome(page, checker) {
  const bodyText = await page.locator('body').innerText();
  checker.check('生产页面不含模拟器时间 9:41', !/9:41/u.test(bodyText));
  checker.check('生产页面不渲染 .status-bar', (await page.locator('.status-bar').count()) === 0);
  checker.check('生产页面不渲染 .home-indicator', (await page.locator('.home-indicator').count()) === 0);
  checker.check('生产页面不渲染 .device__island', (await page.locator('.device__island').count()) === 0);
  checker.check(
    '生产页面不含开发预览文案（概念原型/右上角切换/设备预览）',
    !/概念原型|右上角切换|设备预览/u.test(bodyText),
  );
}

/**
 * 展开密码登录表单并等待表单就绪。
 *
 * Passkey 可用时认证页以 Passkey 为主路径，密码表单折叠在 `onboarding-password-entry` 之后；
 * 该入口只在折叠态存在。不支持 Passkey 的环境直接渲染密码表单，此时无需展开，直接等待表单出现。
 * 恢复表单返回后页面可能保留或重置展开态，助手对两种状态都适用，不依赖上次展开的隐式状态。
 */
async function expandPasswordLogin(page) {
  const passwordEntry = page.locator('[data-testid="onboarding-password-entry"]');
  if ((await passwordEntry.count()) === 1) {
    await passwordEntry.click();
  }
  await page.waitForSelector('#auth-login-id', { timeout: 10_000 });
}

/** preview 模式：生产构建 + 无后端，按真实会话语义重定向到认证页。 */
async function runPreview(browser, baseUrl, checker) {
  const { context, page } = await openPage(browser, checker, {
    label: 'smoke',
    ...canonicalContext('iphone'),
    ignoreConsolePatterns: NO_BACKEND_CONSOLE_IGNORE,
  });

  try {
    const http = collectHttpFailures(page);
    const response = await gotoApp(page, baseUrl, { path: '/', device: 'iphone', mood: 'porcelain' });
    checker.check('首页请求返回 HTTP 200', response?.status() === 200, `status=${response?.status()}`);

    // 无后端：会话引导失败 → 受保护路由重定向到 /onboarding，并携带 next 回跳。
    await waitForPathname(page, '/onboarding');
    checker.check('无后端时 / 重定向到 /onboarding', (await currentPathname(page)) === '/onboarding', page.url());

    await page.waitForSelector('.app[data-device="iphone"]', { timeout: 15_000 });
    await page.waitForSelector('.app--standalone', { timeout: 15_000 });
    await page.waitForSelector('main.app-main', { timeout: 15_000 });
    checker.check('生产 standalone 壳层启用（.app--standalone）', (await page.locator('.app--standalone').count()) === 1);
    checker.check('主内容区 main.app-main 存在', (await page.locator('main.app-main').count()) === 1);

    await page.waitForSelector('.route-layer .screen', { timeout: 15_000 });
    await waitForAppSettled(page, 1200);
    const onboarding = await page.evaluate(() => ({
      title: document.title,
      nextParam: new URLSearchParams(window.location.search).get('next'),
      standalone: document.querySelectorAll('.app--standalone').length,
      nav: document.querySelectorAll('nav[aria-label="主导航"]').length,
      controls: document.querySelectorAll('button, input, form').length,
      horizontalOverflow: document.documentElement.scrollWidth - window.innerWidth,
    }));
    checker.check('渲染认证页（登录与加入）', onboarding.title.includes('登录与加入'), onboarding.title);
    // 认证契约：Passkey 可用时为主路径，密码是等价的次级登录方式；断言真实控件而不是按钮文案。
    const passkeyPrimary = await page.locator('[data-testid="onboarding-passkey"]').count();
    if (passkeyPrimary === 1) {
      const passwordEntry = page.locator('[data-testid="onboarding-password-entry"]');
      checker.check(
        'Passkey-first 认证页提供密码登录展开入口',
        (await passwordEntry.count()) === 1 && (await passwordEntry.isVisible()),
        `count=${await passwordEntry.count()}`,
      );
    }
    await expandPasswordLogin(page);
    const passwordInputs = await page.locator('#auth-login-id, #auth-password').count();
    const submit = page.locator('[data-testid="auth-submit"]');
    checker.check('展开密码登录后提供密码登录表单（用户名/密码）', passwordInputs === 2, `inputs=${passwordInputs}`);
    checker.check('认证页密码登录表单可提交', (await submit.count()) === 1 && (await submit.isEnabled()));
    const recoveryEntry = page.locator('[data-testid="onboarding-recovery-entry"]');
    const inviteEntry = page.locator('[data-testid="onboarding-invite-entry"]');
    checker.check(
      '认证页提供恢复码入口',
      (await recoveryEntry.count()) === 1 && (await recoveryEntry.isVisible()) && (await recoveryEntry.innerText()).includes('恢复码'),
      `count=${await recoveryEntry.count()}`,
    );
    checker.check(
      '认证页提供加入家庭入口',
      (await inviteEntry.count()) === 1 && (await inviteEntry.isVisible()) && (await inviteEntry.innerText()).includes('加入家人的空间'),
      `count=${await inviteEntry.count()}`,
    );
    checker.check('重定向携带 next 回跳参数', onboarding.nextParam !== null && onboarding.nextParam.startsWith('/'), String(onboarding.nextParam));
    checker.check('未认证时不渲染主导航（不显示假入口）', onboarding.nav === 0, `nav=${onboarding.nav}`);
    checker.check('认证页可交互控件存在', onboarding.controls >= 3, `controls=${onboarding.controls}`);
    checker.check('iPhone 认证页无横向溢出', onboarding.horizontalOverflow <= 0, `overflow=${onboarding.horizontalOverflow}px`);
    checker.check('生产 standalone 壳层唯一', onboarding.standalone === 1, `found=${onboarding.standalone}`);
    await checkNoSimulatorChrome(page, checker);

    await screenshot(page, 'smoke-iphone-onboarding-preview.png');

    // 恢复路径可进入：恢复码入口 → 恢复表单（登录标识/恢复码/新密码）→ 返回密码登录。
    await recoveryEntry.click();
    await page.waitForSelector('#auth-recovery-code', { timeout: 10_000 });
    const recoveryInputs = await page
      .locator('#auth-recovery-login, #auth-recovery-code, #auth-new-password')
      .count();
    checker.check('恢复码入口进入恢复表单（登录标识/恢复码/新密码）', recoveryInputs === 3, `inputs=${recoveryInputs}`);
    await screenshot(page, 'smoke-iphone-onboarding-recovery-preview.png');
    await page.getByRole('button', { name: '返回', exact: true }).click();
    await expandPasswordLogin(page);
    checker.check('恢复表单可返回密码登录', (await page.locator('#auth-password').count()) === 1);

    http.stop();
    checkOnlyApiProbes(http.failures, checker, 'preview smoke');
  } finally {
    await context.close();
  }
}

export async function run({ browser, baseUrl, mode, checker }) {
  if (mode === 'preview') return runPreview(browser, baseUrl, checker);
  return runDev(browser, baseUrl, checker);
}
