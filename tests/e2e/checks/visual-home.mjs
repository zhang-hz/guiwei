/**
 * 关键页视觉检查（迁移自原型 visual-check.mjs，适配 BrowserRouter 与新壳层）。
 *
 * 覆盖：iPhone 首页、iPad 竖屏首页（含横向溢出断言）、管理台（/admin）总览/物品/导入导出。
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
  title: '关键页视觉检查：iPhone / iPad 竖屏 / 管理台',
  heavy: false,
};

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
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      );
      checker.check('iPad 竖屏首页无横向溢出', overflow <= 0, `overflow=${overflow}px`);
      await screenshot(page, `visual-porcelain-home-ipad-portrait-${suffix}.png`);
    } finally {
      await context.close();
    }
  }

  // 3. 管理台 `/admin`：总览 → 物品 → 导入导出（设备壳之外、桌面壳层）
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
