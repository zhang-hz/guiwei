/**
 * 三端能力矩阵检查（迁移自原型 platform-completeness.mjs，适配新 app/platform 壳层与 pathname 路由）。
 *
 * 覆盖：iPhone 壳层与共享页面、iPad 竖屏顶部标签、iPad 横屏侧栏、PC 应用壳层、管理台（/admin）原生编辑能力。
 *
 * 选择器策略：
 * - 壳层/导航只用新结构语义：`.app[data-device]`、`nav[aria-label="主导航"]`、`aside[aria-label="主导航"]`、
 *   `main.app-main`、`[data-route]`、管理台 §8 锚点（`admin-console`/`admin-nav-<id>`/`admin-view-<id>`）；
 * - 不依赖将被 P4e 删除的旧壳层组件类名；页面内部 feature 编辑器（如柜子布局、收纳盒叠放）的断言
 *   沿用现有实现选择器，由 P4 重构任务在删除对应组件时同步更新（task-6 已登记）。
 *
 * 边界：只验证「平台表面与共享能力的连通性」，不重复验证业务规则；每个会话独立上下文并保证关闭。
 */

import { gotoApp, openPage, waitForAppSettled, waitForPathname } from '../harness.mjs';
import { assertCanonicalViewport, boundaryContext, canonicalContext } from '../device-matrix.mjs';

export const meta = {
  name: 'platform',
  title: '三端能力矩阵：iPhone / iPad 竖屏 / iPad 横屏 / PC / PC 管理台',
  heavy: true,
};

async function openSession(browser, checker, baseUrl, options) {
  const { label, profileKey, path: routePath = '/', device } = options;
  const { context, page } = await openPage(browser, checker, { label, ...canonicalContext(profileKey) });
  try {
    await gotoApp(page, baseUrl, { path: routePath, device });
    await page.waitForSelector('.app[data-device]', { timeout: 20_000 });
    await waitForAppSettled(page, 1000);
    await assertCanonicalViewport(page, profileKey, checker, { prefix: label });
    return { context, page };
  } catch (error) {
    await context.close();
    throw error;
  }
}

export async function run({ browser, baseUrl, checker }) {
  // 1. 手机端：底部 TabBar（PRIMARY_NAV 投影）+ 共享页面可达
  {
    const { context, page } = await openSession(browser, checker, baseUrl, {
      label: 'IPHONE',
      profileKey: 'iphone',
      device: 'iphone',
    });
    try {
      const tabbar = page.locator('nav[aria-label="主导航"]');
      checker.check('IPHONE · 底部主导航表面', (await tabbar.count()) === 1);
      checker.check('IPHONE · 无侧边栏表面', (await page.locator('aside[aria-label="主导航"]').count()) === 0);
      checker.check(
        'IPHONE · 主导航项来自 PRIMARY_NAV（5 项）',
        (await tabbar.locator('a[href]').count()) === 5,
      );

      await tabbar.getByRole('link', { name: /空间/u }).click();
      await waitForPathname(page, '/spaces');
      checker.check('IPHONE · 空间导航可用', true);

      await gotoApp(page, baseUrl, { path: '/new-cabinet', device: 'iphone' });
      await page.waitForSelector('.route-layer .screen', { timeout: 20_000 });
      checker.check('IPHONE · 柜子定义页可达（布局编辑器）', (await page.locator('.cabinet-designer').count()) === 1);
    } finally {
      await context.close();
    }
  }

  // 2. iPad 竖屏：顶部标签栏
  {
    const { context, page } = await openSession(browser, checker, baseUrl, {
      label: 'IPAD-PORTRAIT',
      profileKey: 'ipad-portrait',
      device: 'ipad-portrait',
    });
    try {
      checker.check('IPAD-PORTRAIT · 顶部主导航表面', (await page.locator('nav[aria-label="主导航"]').count()) === 1);
      checker.check('IPAD-PORTRAIT · 无侧边栏表面', (await page.locator('aside[aria-label="主导航"]').count()) === 0);
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      );
      checker.check('IPAD-PORTRAIT · 无横向溢出', overflow <= 0, `overflow=${overflow}px`);

      await gotoApp(page, baseUrl, { path: '/new-cabinet', device: 'ipad-portrait' });
      await page.waitForSelector('.route-layer .screen', { timeout: 20_000 });
      checker.check('IPAD-PORTRAIT · 柜子定义页可达（布局编辑器）', (await page.locator('.cabinet-designer').count()) === 1);
    } finally {
      await context.close();
    }
  }

  // 3. iPad 横屏：侧边栏
  {
    const { context, page } = await openSession(browser, checker, baseUrl, {
      label: 'IPAD-LANDSCAPE',
      profileKey: 'ipad-landscape',
      device: 'ipad-landscape',
    });
    try {
      checker.check('IPAD-LANDSCAPE · 左侧栏表面', (await page.locator('aside[aria-label="主导航"]').count()) === 1);
      checker.check('IPAD-LANDSCAPE · 无顶部标签表面', (await page.locator('nav[aria-label="主导航"]').count()) === 0);
    } finally {
      await context.close();
    }
  }

  // 4. PC 应用：侧边栏 + 跨入口进入管理台（同一 SPA 内独立入口路由）
  {
    const { context, page } = await openSession(browser, checker, baseUrl, {
      label: 'PC-APP',
      profileKey: 'pc',
      device: 'desktop',
    });
    try {
      const sidebar = page.locator('aside[aria-label="主导航"]');
      checker.check('PC-APP · 桌面侧边栏表面', (await sidebar.count()) === 1);

      await sidebar.getByRole('link', { name: /空间/u }).click();
      await waitForPathname(page, '/spaces');
      checker.check('PC-APP · 共享页面可导航', true);

      await sidebar.getByRole('button', { name: /管理台/u }).click();
      await page.waitForSelector('[data-testid="admin-console"]', { timeout: 20_000 });
      await waitForPathname(page, '/admin');
      checker.check('PC-APP · 侧栏进入管理台（/admin，设备壳之外）', (await page.locator('[data-testid="admin-console"]').count()) === 1);
      checker.check('PC-APP · 管理台不渲染设备壳', (await page.locator('.app[data-device]').count()) === 0);
    } finally {
      await context.close();
    }
  }

  // 5. 管理台：桌面原生编辑能力（语义/aria/data-testid 选择器）
  {
    const { context, page } = await openPage(browser, checker, {
      label: 'PC-ADMIN',
      ...canonicalContext('pc'),
    });
    try {
      await gotoApp(page, baseUrl, { path: '/admin' });
      await page.waitForSelector('[data-testid="admin-console"]', { timeout: 20_000 });
      await waitForAppSettled(page, 600);
      await assertCanonicalViewport(page, 'pc', checker, { prefix: 'PC-ADMIN', skipDevice: true });
      checker.check('PC-ADMIN · 管理台壳层', (await page.locator('[data-testid="admin-console"]').count()) === 1);
      checker.check('PC-ADMIN · 管理台侧栏导航（14 项）', (await page.locator('a[data-testid^="admin-nav-"]').count()) === 14);

      await page.locator('[data-testid="admin-nav-items"]').click();
      await page.waitForSelector('[data-testid="admin-view-items"]', { timeout: 20_000 });
      checker.check(
        'PC-ADMIN · 物品视图与筛选控件',
        (await page.locator('[data-testid="admin-view-items"]').count()) === 1 &&
          (await page.locator('[data-testid="admin-filter-search"]').count()) === 1,
      );

      await page.locator('[data-testid="admin-nav-jobs"]').click();
      await page.waitForSelector('[data-testid="admin-view-jobs"]', { timeout: 20_000 });
      checker.check('PC-ADMIN · 任务视图', (await page.locator('[data-testid="admin-view-jobs"]').count()) === 1);

      await page.locator('[data-testid="admin-nav-audit"]').click();
      await page.waitForSelector('[data-testid="admin-view-audit"]', { timeout: 20_000 });
      checker.check('PC-ADMIN · 审计视图', (await page.locator('[data-testid="admin-view-audit"]').count()) === 1);
      checker.check('PC-ADMIN · 返回客户端入口', (await page.locator('[data-testid="admin-back-to-client"]').count()) === 1);
    } finally {
      await context.close();
    }
  }

  // 6. 断点切换：不显式传 ?device=，按视口宽度与指针（coarse）验证壳层切换（device.ts 判定）。
  const boundaries = [
    { width: 699, height: 844, touch: true, expected: 'iphone' },
    { width: 700, height: 844, touch: true, expected: 'ipad-portrait' },
    { width: 1099, height: 900, touch: false, expected: 'iphone' },
    { width: 1100, height: 900, touch: false, expected: 'desktop' },
  ];
  for (const boundary of boundaries) {
    const { context, page } = await openPage(browser, checker, {
      label: `BREAKPOINT-${boundary.width}`,
      ...boundaryContext(boundary.width, boundary.height, { touch: boundary.touch }),
    });
    try {
      await gotoApp(page, baseUrl, { path: '/' });
      await page.waitForSelector('.app[data-device]', { timeout: 20_000 });
      await waitForAppSettled(page, 500);
      const device = await page.locator('.app[data-device]').getAttribute('data-device');
      checker.check(
        `断点 ${boundary.width}px（touch=${String(boundary.touch)}）→ 壳层 ${boundary.expected}`,
        device === boundary.expected,
        `actual=${String(device)}`,
      );
    } finally {
      await context.close();
    }
  }
}
