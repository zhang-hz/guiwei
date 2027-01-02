/**
 * 关键页视觉检查（迁移自原型 visual-check.mjs，适配 BrowserRouter 与新壳层）。
 *
 * 覆盖：iPhone 首页、iPad 竖屏首页、PC 首页（均含区块可见性与横向溢出断言）、
 * 管理台（/admin）总览/物品/导入导出。
 * 截图写入 tests/e2e/test-results/，用于与旧基线人工对照；不写入 docs/design（知识型目录）。
 *
 * 边界：这是「可运行 + 结构断言 + 截图产物」的视觉回归基座；像素级 diff 基线待 P7 单独建立。
 * 管理台是同一 SPA 内的独立入口路由（设备壳之外），选择器用 §8 管理台锚点（admin-console/
 * admin-nav-<id>/admin-view-<id>）。
 */

import { gotoApp, openPage, screenshot, waitForAppSettled } from '../harness.mjs';
import { assertCanonicalViewport, canonicalContext } from '../device-matrix.mjs';

export const meta = {
  name: 'visual',
  title: '关键页视觉检查：iPhone / iPad 竖屏 / PC 首页 / 管理台',
  heavy: false,
};

/** 首页在所有宽度都必须可见的内容区块；缺失任一区块视为回归。 */
const HOME_SECTIONS = [
  ['最近归位', '[data-testid="home-recent"]'],
  ['房间', '[data-testid="home-rooms"]'],
  ['快捷', '[data-testid="home-quick"]'],
  ['提醒', '[data-testid="home-reminders"]'],
  ['总览', '[data-testid="home-overview"]'],
  ['总览统计', '[data-testid="home-stats"]'],
  ['模型库入口', '[data-testid="home-models-entry"]'],
];

/**
 * 断言首页内容在指定宽度全部可见、位于视口内且无横向溢出。
 *
 * @param page Playwright 页面。
 * @param checker e2e 检查器。
 * @param prefix 检查项前缀（设备档）。
 */
async function assertHomeContentVisible(page, checker, prefix) {
  await page.waitForSelector('[data-testid="home-screen"]', { timeout: 20_000 });
  await page.waitForSelector('[data-testid="home-recent"]', { timeout: 20_000 });
  for (const [label, selector] of HOME_SECTIONS) {
    const locator = page.locator(selector);
    checker.check(
      `${prefix} · 首页${label}可见`,
      (await locator.count()) === 1 && (await locator.first().isVisible()),
    );
  }

  checker.check(
    `${prefix} · 首页总览四项`,
    (await page.locator('[data-testid="home-stats"] .stat-block__item').count()) === 4,
  );
  checker.check(
    `${prefix} · 首页提醒区块头动作「提醒中心」`,
    (await page.locator('[data-testid="home-reminders"]').innerText()).includes('提醒中心'),
  );
  checker.check(
    `${prefix} · 首页无「管理空间」入口`,
    !(await page.locator('[data-testid="home-rooms"]').innerText()).includes('管理空间'),
  );

  const geometry = await page.evaluate((items) => {
    const viewportWidth = window.innerWidth;
    const boxes = items.map(([label, selector]) => {
      const element = document.querySelector(selector);
      if (!element) return { label, selector, missing: true };
      const rect = element.getBoundingClientRect();
      return {
        label,
        selector,
        missing: false,
        left: rect.left,
        right: rect.right,
        width: rect.width,
        height: rect.height,
      };
    });
    return {
      viewportWidth,
      boxes,
      overflow: document.documentElement.scrollWidth - viewportWidth,
    };
  }, HOME_SECTIONS);

  for (const box of geometry.boxes) {
    checker.check(
      `${prefix} · 首页${box.label}位于视口内`,
      !box.missing &&
        box.width > 0 &&
        box.height > 0 &&
        box.left >= -1 &&
        box.right <= geometry.viewportWidth + 1,
      JSON.stringify(box),
    );
  }
  checker.check(
    `${prefix} · 首页无横向溢出`,
    geometry.overflow <= 0,
    `overflow=${geometry.overflow}px`,
  );
}

export async function run({ browser, baseUrl, mode, checker }) {
  const suffix = mode === 'preview' ? 'preview' : 'dev';

  // 1. iPhone 首页（暖瓷主题）
  {
    const { context, page } = await openPage(browser, checker, {
      label: 'visual-iphone',
      ...canonicalContext('iphone'),
    });
    try {
      await gotoApp(page, baseUrl, { path: '/', device: 'iphone', mood: 'porcelain' });
      await page.waitForSelector('.app[data-device="iphone"]', { timeout: 15_000 });
      await assertCanonicalViewport(page, 'iphone', checker, { prefix: 'visual-iphone' });
      await waitForAppSettled(page, 1200);
      checker.check('iPhone 首页壳层渲染', (await page.locator('main.app-main').count()) === 1);
      await assertHomeContentVisible(page, checker, 'iPhone 首页');
      await screenshot(page, `visual-porcelain-home-iphone-${suffix}.png`);
    } finally {
      await context.close();
    }
  }

  // 2. iPad 竖屏：无横向溢出
  {
    const { context, page } = await openPage(browser, checker, {
      label: 'visual-ipad-portrait',
      ...canonicalContext('ipad-portrait'),
    });
    try {
      await gotoApp(page, baseUrl, { path: '/', device: 'ipad-portrait', mood: 'porcelain' });
      await page.waitForSelector('.app[data-device="ipad-portrait"]', { timeout: 15_000 });
      await assertCanonicalViewport(page, 'ipad-portrait', checker, { prefix: 'visual-ipad-portrait' });
      await waitForAppSettled(page, 1500);
      await assertHomeContentVisible(page, checker, 'iPad 竖屏首页');
      await screenshot(page, `visual-porcelain-home-ipad-portrait-${suffix}.png`);
    } finally {
      await context.close();
    }
  }

  // 3. PC 首页：宽屏内容网格
  {
    const { context, page } = await openPage(browser, checker, {
      label: 'visual-home-pc',
      ...canonicalContext('pc'),
    });
    try {
      await gotoApp(page, baseUrl, { path: '/', device: 'desktop', mood: 'porcelain' });
      await page.waitForSelector('.app[data-device="desktop"]', { timeout: 15_000 });
      await assertCanonicalViewport(page, 'pc', checker, { prefix: 'visual-home-pc' });
      await waitForAppSettled(page, 1200);
      await assertHomeContentVisible(page, checker, 'PC 首页');
      await screenshot(page, `visual-porcelain-home-pc-${suffix}.png`);
    } finally {
      await context.close();
    }
  }

  // 4. 管理台 `/admin`：总览 → 物品 → 导入导出（设备壳之外、桌面壳层）
  {
    const { context, page } = await openPage(browser, checker, {
      label: 'visual-admin',
      ...canonicalContext('pc'),
    });
    try {
      await gotoApp(page, baseUrl, { path: '/admin' });
      await page.waitForSelector('[data-testid="admin-console"]', { timeout: 20_000 });
      await page.waitForSelector('[data-testid="admin-view-overview"]', { timeout: 20_000 });
      await waitForAppSettled(page, 1200);
      checker.check('管理台壳层渲染（/admin）', (await page.locator('[data-testid="admin-console"]').count()) === 1);
      checker.check('管理台不渲染设备壳', (await page.locator('.app[data-device]').count()) === 0);
      await assertCanonicalViewport(page, 'pc', checker, { prefix: 'visual-pc', skipDevice: true });
      checker.check(
        '管理台侧栏 14 个导航项',
        (await page.locator('a[data-testid^="admin-nav-"]').count()) === 14,
      );
      checker.check('管理台总览视图渲染', (await page.locator('[data-testid="admin-view-overview"]').count()) === 1);
      await screenshot(page, `visual-admin-overview-${suffix}.png`);

      await page.locator('[data-testid="admin-nav-items"]').click();
      await page.waitForSelector('[data-testid="admin-view-items"]', { timeout: 15_000 });
      await waitForAppSettled(page, 600);
      checker.check('管理台物品视图切换', (await page.locator('[data-testid="admin-view-items"]').count()) === 1);
      await screenshot(page, `visual-admin-items-${suffix}.png`);

      await page.locator('[data-testid="admin-nav-exchange"]').click();
      await page.waitForSelector('[data-testid="admin-view-exchange"]', { timeout: 15_000 });
      await waitForAppSettled(page, 600);
      checker.check('管理台导入导出视图切换', (await page.locator('[data-testid="admin-view-exchange"]').count()) === 1);
      await screenshot(page, `visual-admin-exchange-${suffix}.png`);
    } finally {
      await context.close();
    }
  }
}
