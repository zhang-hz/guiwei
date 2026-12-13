/**
 * 路由覆盖检查：27 条页面路由（23 共享屏幕 + 2 公开认证 + 2 管理台入口）+ 0 占位 + 未知路径 404 +
 * 端入口重定向/深链 + `/manage` 兼容跳转。
 *
 * 架构口径：管理台是同一 SPA 内的独立入口路由 `/admin`（设备壳之外、桌面壳层），
 * 不是独立 HTML/部署；`/manage` 只是旧路径兼容，SPA 内导航到 `/admin`。
 *
 * 两种运行模式的语义不同（均按当前实现记录为预期，不伪装成通过）：
 * - dev：DEV 预览会话可进入应用；逐条验证 19 屏幕（含标题）、未知路径 404（含「页面不存在」
 *   文案与 URL 保持）、`/m /pad /pc` 入口重定向与设备档、`/manage → /admin` 兼容跳转、
 *   `/admin` 及其深链渲染管理台（无设备壳）。
 * - preview（生产构建 + 无后端）：会话引导 401 → 所有受保护路由（共享屏幕/manage/管理台）重定向到
 *   `/onboarding?next=…`，这是真实会话语义；此模式验证「受保护路由全部被引导、公开邀请页可达、
 *   入口重定向仍生效」，404 内容与屏幕标题的完整覆盖由 dev 模式与后续认证链路 E2E 承担。
 *
 * 选择器策略：`.route-layer`、`.state-panel--error`、`[data-route]`、`[data-testid="admin-console"]`、
 * `.app[data-device]`；不依赖旧原型壳层类名。资源：单浏览器、串行、入口独立上下文用完即关。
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
  name: 'routes',
  title: '路由覆盖：27 页面路由（23 共享 + 2 公开认证 + 2 管理台入口）/ 0 占位 / 404 / 入口重定向 / 管理台深链',
  heavy: false,
};

/** 共享屏幕路由（route-table `implementation: screen` 且需要登录；含 P4d-1 新增的房间管理）。 */
const SCREEN_ROUTES = [
  { path: '/onboarding', title: '登录与加入', authenticatedRedirect: '/' },
  { path: '/', title: '归位' },
  { path: '/spaces', title: '空间' },
  { path: '/find', title: '找物' },
  { path: '/family', title: '家庭' },
  { path: '/family/settings', title: '家庭设置' },
  { path: '/account', title: '账号与安全' },
  // `/models` 的模型列表由 `features/clay` 直连 `/api/v1/models`；DEV 预览无模拟端点，
  // 页面给出可读错误态属于预期，路由检查只断言页面骨架可达与错误态可读。
  { path: '/models', title: '模型库', allowDataError: true },
  { path: '/rooms', title: '房间管理' },
  { path: '/cabinets/cab-wardrobe', title: '柜体' },
  { path: '/items/item-25', title: '物品详情' },
  { path: '/add', title: '添加物品' },
  { path: '/scan', title: '扫条码' },
  { path: '/import', title: '模型生成' },
  { path: '/new-cabinet', title: '柜子定义' },
  { path: '/install', title: '安装到主屏' },
  { path: '/inbox', title: '待归位' },
  { path: '/trash', title: '回收站' },
  { path: '/notifications', title: '提醒中心' },
  // 标签域 4 个共享页面（0.8.6）：扫码取景/结果、标签中心、模板编辑器、批量打印。
  { path: '/scan/code', title: '扫标签' },
  { path: '/labels', title: '标签' },
  { path: '/labels/templates/tpl-1', title: '标签模板' },
  { path: '/labels/batch', title: '批量打印' },
];

/**
 * 公开认证路由：`/join/:token` 已在 route-table 标记为 `implementation: "screen"`（P4c 实现），
 * 这里单独归类为「公开邀请」以便与需登录的共享屏幕区分验收。
 */
const AUTH_SCREEN_ROUTES = [
  { path: '/join/invite-test-token', title: '邀请加入' },
  // 系统相机落地壳；未登录只显示引导、不请求家庭数据。
  { path: '/s/GW-0123-1000123-0', title: '标签链接' },
];

/** 管理台独立入口路由（设备壳之外，SPA 内 `/admin` 前缀）。 */
const ADMIN_ROUTES = [
  { path: '/admin', deepLink: false },
  { path: '/admin/items', deepLink: true },
];

/** 占位页：P4d-3 批次 A 完成后为 0（保留空清单与循环，防止未来回退时静默跳过）。 */
const PLACEHOLDER_ROUTES = [];

/** 端入口重定向：路径 → 目标路径 + 强制设备档（`/manage` 为旧管理台路径兼容）。 */
const ENTRY_REDIRECTS = [
  { path: '/m', profileKey: 'iphone', expectedPath: '/', expectedDevice: 'iphone' },
  { path: '/pad', profileKey: 'ipad-landscape', expectedPath: '/', expectedDevice: 'ipad-landscape' },
  { path: '/pc', profileKey: 'pc', expectedPath: '/', expectedDevice: 'desktop' },
  {
    path: '/manage',
    profileKey: 'pc',
    expectedPath: '/admin',
    expectedDevice: 'desktop',
    adminConsole: true,
  },
];

/** 无后端 preview 中预期出现的 API 探测失败（静态服务器对 /api/v1/* 返回 404）。
 *  - `useBootstrapProbe` 在未登录欢迎页会主动探测 `POST /auth/register/begin`（首次部署检测）；
 *  - 该探测在网络层偶发以 CORS/access-control 形式记录（请求在导航中被打断），同属预期无后端探测。
 */
const NO_BACKEND_CONSOLE_IGNORE = [
  /Failed to load resource: the server responded with a status of 404 \(Not Found\)/u,
  /register\/begin/u,
];

/**
 * 受保护路由（共享屏幕 + 管理台，不含公开的 `/onboarding` 与 `/join/*`）。
 * `/manage` 会先兼容跳转到 `/admin`，最终同样被会话引导，因此不单列。
 */
const GUARDED_ROUTES = [
  '/',
  '/spaces',
  '/find',
  '/family',
  '/family/settings',
  '/account',
  '/models',
  '/cabinets/cab-wardrobe',
  '/items/item-25',
  '/add',
  '/scan',
  '/import',
  '/new-cabinet',
  '/install',
  '/rooms',
  '/inbox',
  '/trash',
  '/notifications',
  '/admin',
  '/admin/items',
];

/** 断言管理台壳层已经就绪（不依赖设备壳；文档标题由壳层 effect 写入，需等待）。 */
async function waitForAdminConsole(page, timeout = 20_000) {
  await page.waitForSelector('[data-testid="admin-console"]', { timeout });
  await page.waitForFunction(
    () => (document.title ?? "").startsWith("管理台 ·"),
    undefined,
    { timeout },
  );
  const shell = await page.evaluate(() => ({
    console: document.querySelectorAll('[data-testid="admin-console"]').length,
    deviceShell: document.querySelectorAll('.app[data-device]').length,
    title: document.title,
    navCount: document.querySelectorAll('a[data-testid^="admin-nav-"]').length,
    view: document.querySelector('[data-testid="admin-console"]')?.getAttribute('data-view') ?? null,
  }));
  return shell;
}

/** dev 模式：完整路由覆盖。 */
async function checkDevRoutes(browser, baseUrl, checker) {
  const { context, page } = await openPage(browser, checker, {
    label: 'routes',
    ...canonicalContext('pc'),
  });

  try {
    for (const route of SCREEN_ROUTES) {
      await gotoApp(page, baseUrl, { path: route.path, device: 'desktop' });
      if (route.authenticatedRedirect !== undefined) {
        // 已登录时 /onboarding 按会话语义重定向首页（预期行为，不是缺陷）。
        await waitForPathname(page, route.authenticatedRedirect, 20_000);
        const redirected = await page.evaluate(() => ({
          pathname: window.location.pathname,
          title: document.title,
        }));
        checker.check(
          `屏幕路由 ${route.path} 在已登录态重定向到 ${route.authenticatedRedirect}（记录为当前语义）`,
          redirected.pathname === route.authenticatedRedirect && redirected.title.includes('归位'),
          `${redirected.pathname} title=${redirected.title}`,
        );
        checker.check(`屏幕路由 ${route.path} 可达（无错误态）`, (await page.locator('.state-panel--error').count()) === 0);
        continue;
      }
      let reached = true;
      try {
        await page.waitForSelector('.route-layer .screen', { timeout: 20_000 });
        await page.waitForFunction((expected) => document.title.includes(expected), route.title, {
          timeout: 10_000,
        });
      } catch (error) {
        reached = false;
        checker.check(`屏幕路由 ${route.path} 可达`, false, error?.message ?? 'route not reached');
      }
      if (reached) {
        const errorPanels = await page.locator('.state-panel--error').count();
        if (route.allowDataError === true && errorPanels > 0) {
          // DEV 预览缺自定义数据端点时保留可读错误态；断言页面骨架、错误文案与重试入口仍在。
          const panel = page.locator('.state-panel--error').first();
          const retry = await panel.getByRole('button', { name: '重试' }).count();
          checker.check(
            `屏幕路由 ${route.path} 可达（数据端点缺失时给可读错误态与重试）`,
            (await page.locator('.route-layer .screen').count()) >= 1 &&
              (await panel.innerText()).trim().length > 0 &&
              retry >= 1,
            `title=${route.title} retry=${retry}`,
          );
        } else {
          checker.check(`屏幕路由 ${route.path} 可达（无错误态）`, errorPanels === 0, `title=${route.title}`);
        }
      }
    }

    for (const route of AUTH_SCREEN_ROUTES) {
      await gotoApp(page, baseUrl, { path: route.path, device: 'desktop' });
      await page.waitForSelector('.route-layer .screen', { timeout: 20_000 });
      await page.waitForFunction((expected) => document.title.includes(expected), route.title, {
        timeout: 10_000,
      });
      checker.check(
        `公开认证路由 ${route.path} 渲染屏幕（邀请预校验/接受）`,
        (await page.locator('[data-route]').count()) === 0,
        `title=${route.title}`,
      );
      await screenshot(page, 'routes-join-dev.png');
    }

    // 管理台：同一 SPA 内的独立入口路由，设备壳之外、14 视图导航齐全。
    for (const route of ADMIN_ROUTES) {
      await gotoApp(page, baseUrl, { path: route.path, device: 'desktop' });
      let shell = null;
      try {
        shell = await waitForAdminConsole(page);
      } catch (error) {
        checker.check(`管理台路由 ${route.path} 可达`, false, error?.message ?? 'admin console not reached');
        continue;
      }
      checker.check(
        `管理台路由 ${route.path} 渲染管理台壳层（无设备壳）`,
        shell.console === 1 && shell.deviceShell === 0,
        JSON.stringify(shell),
      );
      checker.check(
        `管理台路由 ${route.path}：14 个侧栏导航项`,
        shell.navCount === 14,
        `navCount=${shell.navCount} view=${String(shell.view)}`,
      );
      checker.check(
        `管理台路由 ${route.path}：文档标题为「管理台 · … · 归位」`,
        shell.title.startsWith('管理台 ·') && shell.title.endsWith('· 归位'),
        shell.title,
      );
      if (route.deepLink) {
        // 深链直接进入对应视图：等待视图根与 data-view 落定后再断言。
        await page.waitForSelector('[data-testid="admin-view-items"]', { timeout: 20_000 }).catch(() => undefined);
        await page.waitForFunction(
          () => document.querySelector('[data-testid="admin-console"]')?.getAttribute('data-view') === 'items',
          undefined,
          { timeout: 10_000 },
        );
        shell = await waitForAdminConsole(page);
        checker.check(
          `管理台深链 ${route.path}：命中 items 视图`,
          shell.view === 'items',
          `data-view=${String(shell.view)}`,
        );
      }
      await waitForAppSettled(page, 400);
      await screenshot(page, `routes-admin${route.deepLink ? '-items' : ''}-dev.png`);
    }

    // `/manage` 兼容：SPA 内导航到 `/admin`，不刷新文档。
    await gotoApp(page, baseUrl, { path: '/manage', device: 'desktop' });
    await page.waitForSelector('[data-testid="admin-console"]', { timeout: 20_000 });
    await waitForPathname(page, '/admin', 10_000);
    checker.check(
      '/manage 兼容跳转到 /admin（同一 SPA 内导航）',
      (await currentPathname(page)) === '/admin',
      await currentPathname(page),
    );
    checker.check(
      '/manage 兼容跳转后渲染管理台且无设备壳',
      (await page.locator('[data-testid="admin-console"]').count()) === 1 &&
        (await page.locator('.app[data-device]').count()) === 0,
    );

    for (const route of PLACEHOLDER_ROUTES) {
      await gotoApp(page, baseUrl, { path: route.path, device: 'desktop' });
      let reached = true;
      try {
        await page.waitForSelector(`[data-route="${route.id}"]`, { timeout: 15_000 });
      } catch (error) {
        reached = false;
        checker.check(`占位页 ${route.path} 可达`, false, error?.message ?? 'placeholder not reached');
      }
      if (reached) {
        checker.check(
          `占位页 ${route.path} 渲染明确骨架`,
          await page.locator(`[data-route="${route.id}"]`).isVisible(),
          `route=${route.id}`,
        );
        if (route.id === 'rooms') await screenshot(page, 'routes-placeholder-rooms.png');
      }
    }

    // 未知路径：必须渲染 404 错误态且不静默回首页（URL 保持）。
    await gotoApp(page, baseUrl, { path: '/definitely-missing-route', device: 'desktop' });
    await page.waitForSelector('.state-panel--error', { timeout: 15_000 });
    const notFoundText = await page.locator('.state-panel--error').innerText();
    checker.check('未知路径渲染 404 错误态', notFoundText.includes('页面不存在'), notFoundText.split('\n')[0] ?? '');
    checker.check('未知路径不静默重定向', (await currentPathname(page)) === '/definitely-missing-route');
    await screenshot(page, 'routes-not-found.png');
  } finally {
    await context.close();
  }
}

/** dev 模式：入口重定向与设备档。 */
async function checkDevEntryRedirects(browser, baseUrl, checker) {
  for (const entry of ENTRY_REDIRECTS) {
    const { context, page } = await openPage(browser, checker, {
      label: `entry${entry.path}`,
      ...canonicalContext(entry.profileKey),
    });
    try {
      await gotoApp(page, baseUrl, { path: entry.path });
      await waitForPathname(page, entry.expectedPath);
      checker.check(
        `入口 ${entry.path} 重定向到 ${entry.expectedPath}`,
        (await currentPathname(page)) === entry.expectedPath,
      );
      if (entry.adminConsole) {
        await page.waitForSelector('[data-testid="admin-console"]', { timeout: 20_000 });
        checker.check(`入口 ${entry.path} 渲染管理台（设备壳之外）`, (await page.locator('.app[data-device]').count()) === 0);
      } else {
        await page.waitForSelector(`.app[data-device="${entry.expectedDevice}"]`, { timeout: 15_000 });
        checker.check(`入口 ${entry.path} 应用设备档 ${entry.expectedDevice}`, true);
      }
      await waitForAppSettled(page, 300);
    } finally {
      await context.close();
    }
  }
}

/** preview（无后端）：受保护路由统一被会话引导到 /onboarding；公开邀请页可达；入口重定向仍生效。 */
async function checkPreviewRoutes(browser, baseUrl, checker) {
  const { context, page } = await openPage(browser, checker, {
    label: 'routes-preview',
    ...canonicalContext('pc'),
    ignoreConsolePatterns: NO_BACKEND_CONSOLE_IGNORE,
  });
  const http = collectHttpFailures(page);

  try {
    // 公开认证页直接可达。
    await gotoApp(page, baseUrl, { path: '/onboarding', device: 'desktop' });
    await page.waitForSelector('.route-layer .screen', { timeout: 20_000 });
    checker.check(
      '公开认证页 /onboarding 直接可达',
      (await currentPathname(page)) === '/onboarding' && (await page.locator('.route-layer .screen').count()) === 1,
    );

    // 受保护路由全部重定向到 /onboarding，并携带 next 回跳。
    const guardFailures = [];
    for (const routePath of GUARDED_ROUTES) {
      await gotoApp(page, baseUrl, { path: routePath, device: 'desktop' });
      try {
        await waitForPathname(page, '/onboarding', 15_000);
      } catch {
        guardFailures.push(`${routePath} → ${await currentPathname(page)}（未引导）`);
        continue;
      }
      const nextParam = await page.evaluate(() => new URLSearchParams(window.location.search).get('next'));
      if (finishGuardCheck(routePath, nextParam) === false) {
        guardFailures.push(`${routePath} 缺少 next 回跳（${String(nextParam)}）`);
      }
    }
    checker.check(
      'preview：受保护路由全部被会话引导到 /onboarding 且带 next 回跳',
      guardFailures.length === 0,
      guardFailures.slice(0, 6).join(' | '),
    );

    // 公开邀请落地页：保持 URL、渲染邀请不可用状态（无后端的未知 token）。
    await gotoApp(page, baseUrl, { path: '/join/invite-test-token', device: 'desktop' });
    await page.waitForSelector('.route-layer .screen', { timeout: 20_000 });
    await waitForAppSettled(page, 800);
    const join = await page.evaluate(() => ({
      pathname: window.location.pathname,
      title: document.title,
      text: document.body.innerText.replace(/\s+/gu, ' '),
    }));
    checker.check('公开邀请页不触发登录引导（URL 保持）', join.pathname === '/join/invite-test-token', join.pathname);
    checker.check('邀请页渲染不可用状态', join.title.includes('邀请加入') && join.text.includes('邀请链接不可用'), join.title);
    await screenshot(page, 'routes-join-invalid-preview.png');

    // 未知路径在未认证态先被会话引导（前端守卫优先于 404）；404 内容覆盖见 dev 模式与认证链路 E2E。
    await gotoApp(page, baseUrl, { path: '/definitely-missing-route', device: 'desktop' });
    await waitForPathname(page, '/onboarding', 15_000);
    checker.check(
      'preview：未知路径在未认证态被会话引导（记录为当前语义；404 内容由 dev 模式覆盖）',
      (await currentPathname(page)) === '/onboarding',
    );
    checker.check(
      'preview：路由清单数量与实现一致（27 页面路由 = 23 共享 + 2 公开认证 + 2 管理台入口；0 占位）',
      SCREEN_ROUTES.length === 23 &&
        AUTH_SCREEN_ROUTES.length === 2 &&
        ADMIN_ROUTES.length === 2 &&
        PLACEHOLDER_ROUTES.length === 0,
      `shared=${SCREEN_ROUTES.length} auth=${AUTH_SCREEN_ROUTES.length} adminDeepLinks=${ADMIN_ROUTES.length} placeholders=${PLACEHOLDER_ROUTES.length}`,
    );

    http.stop();
    const nonApi = http.failures
      .filter((entry) => !entry.includes('/api/v1/'))
      // 多页快速遍历时导航会取消尚未完成的字体/静态资源请求（Load request cancelled），
      // 这是遍历方式的副作用，不是资源 4xx/5xx；真实 4xx/5xx 仍保留在 failures 中。
      .filter(
        (entry) =>
          !(entry.includes('Load request cancelled') && /\/assets\//u.test(entry)),
      );
    checker.check('preview routes：静态资源无意外 4xx/5xx', nonApi.length === 0, nonApi.slice(0, 5).join(' | '));
  } finally {
    http.stop();
    await context.close();
  }
}

/** preview 入口重定向：/m /pad /pc /manage 均落到 /onboarding，并保留设备档。 */
async function checkPreviewEntryRedirects(browser, baseUrl, checker) {
  for (const entry of ENTRY_REDIRECTS) {
    const { context, page } = await openPage(browser, checker, {
      label: `preview-entry${entry.path}`,
      ...canonicalContext(entry.profileKey),
      ignoreConsolePatterns: NO_BACKEND_CONSOLE_IGNORE,
    });
    try {
      await gotoApp(page, baseUrl, { path: entry.path });
      await waitForPathname(page, '/onboarding', 20_000);
      await page.waitForSelector('.app[data-device]', { timeout: 20_000 }).catch(() => undefined);
      const info = await page.evaluate(() => ({
        pathname: window.location.pathname,
        next: new URLSearchParams(window.location.search).get('next'),
        device: document.querySelector('.app[data-device]')?.getAttribute('data-device') ?? null,
      }));
      checker.check(
        `preview 入口 ${entry.path} 重定向到 /onboarding`,
        info.pathname === '/onboarding' && info.next !== null,
        `${info.pathname} next=${String(info.next)}`,
      );
      // 入口重定向在会话门之外先落定设备档：未认证入口也必须保留强制设备档。
      checker.check(
        `preview 入口 ${entry.path} 保留设备档 ${entry.expectedDevice}`,
        info.device === entry.expectedDevice,
        `device=${String(info.device)}`,
      );
      await waitForAppSettled(page, 300);
    } finally {
      await context.close();
    }
  }
}

/** 辅助：next 参数是否存在且以 / 开头；返回 boolean。 */
function finishGuardCheck(_routePath, nextParam) {
  return typeof nextParam === 'string' && nextParam.startsWith('/');
}

export async function run({ browser, baseUrl, mode, checker }) {
  checker.check(
    '路由清单数量与实现一致（27 页面路由 = 23 共享屏幕 + 2 公开认证 + 2 管理台入口；0 占位）',
    SCREEN_ROUTES.length === 23 &&
      AUTH_SCREEN_ROUTES.length === 2 &&
      ADMIN_ROUTES.length === 2 &&
      PLACEHOLDER_ROUTES.length === 0,
    `shared=${SCREEN_ROUTES.length} auth=${AUTH_SCREEN_ROUTES.length} adminDeepLinks=${ADMIN_ROUTES.length} placeholders=${PLACEHOLDER_ROUTES.length}`,
  );
  if (mode === 'preview') {
    await checkPreviewRoutes(browser, baseUrl, checker);
    await checkPreviewEntryRedirects(browser, baseUrl, checker);
    return;
  }
  await checkDevRoutes(browser, baseUrl, checker);
  await checkDevEntryRedirects(browser, baseUrl, checker);
}
