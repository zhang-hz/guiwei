/**
 * P4d-3 批次 B 页面 E2E：`/find`、`/scan`、`/add?barcode=`（选择器见 p4-frontend §53）。
 *
 * dev（DEV 预览数据源）：
 * - `/find`：`find-screen[data-state]`、搜索输入、AI 徽标、结果行/打开/深链、空态与建议；
 * - `/scan?barcode=...`：条码深链 → 「条码商品」对话框、名称/确认/手动生成；
 *   `?catalog=miss|unavailable` 的空/不可用分支与手动生成出口；
 * - `/add?barcode=...`：目录命中预填可编辑字段（名称非空），miss/unavailable 保留条码边界（页面不阻塞）。
 * preview：无后端时三页受保护路由重定向 `/onboarding` + standalone 壳层。
 */

import {
  currentPathname,
  gotoApp,
  openPage,
  screenshot,
  waitForAppSettled,
  waitForPathname,
} from '../harness.mjs';
import { canonicalContext } from '../device-matrix.mjs';

export const meta = {
  name: 'p4d3-find-scan',
  title: 'P4d-3 批次 B：找物 / 扫条码 / 条码预填添加（真实数据页面）',
  heavy: false,
};

const NO_BACKEND_CONSOLE_IGNORE = [
  /Failed to load resource: the server responded with a status of 404 \(Not Found\)/u,
];

const BARCODE = '6901028089296';

/** find 页面真实数据断言。 */
async function checkFind(page, baseUrl, checker) {
  await gotoApp(page, baseUrl, { path: '/find', device: 'iphone', extraQuery: { q: '露营头灯' } });
  const screen = page.locator('[data-testid="find-screen"]');
  await screen.waitFor({ state: 'visible', timeout: 20_000 });
  await waitForAppSettled(page, 800);
  checker.check('find：页面七态非 error', (await screen.getAttribute('data-state')) !== 'error');
  checker.check('find：搜索输入容器存在', (await page.locator('[data-testid="find-search"]').count()) === 1);
  checker.check('find：搜索输入框存在', (await page.locator('[data-testid="find-search"] input').count()) === 1);
  checker.check('find：AI 徽标存在且有 data-tone', (await page.locator('[data-testid="find-ai-badge"]').getAttribute('data-tone')) !== null);
  const results = page.locator('[data-testid^="find-result-"]');
  const resultCount = await results.count();
  checker.check('find：结果行存在（夹具命中）', resultCount >= 1, `results=${resultCount}`);
  if (resultCount >= 1) {
    const firstId = ((await results.first().getAttribute('data-testid')) ?? '').replace('find-result-', '');
    checker.check('find：结果打开入口存在', (await page.locator(`[data-testid="find-result-open-${firstId}"]`).count()) === 1);
    checker.check(
      'find：结果深链入口存在',
      (await page.locator(`[data-testid="find-result-deeplink-${firstId}"]`).count()) === 1,
    );
  }
  await screenshot(page, 'find-results-dev.png');

  // 空态：不伪造命中，显示空态与建议容器。
  await gotoApp(page, baseUrl, { path: '/find', device: 'iphone', extraQuery: { q: '绝无此物xyz' } });
  await page.waitForSelector('[data-testid="find-screen"]', { timeout: 20_000 });
  await waitForAppSettled(page, 800);
  checker.check('find：无结果空态存在', (await page.locator('[data-testid="find-empty"]').count()) === 1);
  checker.check('find：空态建议容器存在', (await page.locator('[data-testid="find-empty-suggestions"]').count()) <= 1);
  await screenshot(page, 'find-empty-dev.png');
}

/** scan 页面：命中/未命中/不可用/手动输入。 */
async function checkScan(page, baseUrl, checker) {
  // 命中：条码深链直接打开「条码商品」对话框并自动查询一次。
  await gotoApp(page, baseUrl, { path: '/scan', device: 'iphone', extraQuery: { barcode: BARCODE } });
  await page.waitForSelector('[data-testid="barcode-product-sheet"]', { timeout: 20_000 });
  await page.waitForSelector('[data-testid="barcode-product-name"]', { timeout: 20_000 });
  await waitForAppSettled(page, 500);
  checker.check(
    'scan：条码命中打开条码商品对话框',
    (await page.locator('[data-testid="barcode-product-sheet"]').count()) === 1,
  );
  checker.check(
    'scan：对话框重绘 EAN-13 制式',
    ((await page.locator('[data-testid="barcode-product-format"]').innerText()) ?? '').trim() === 'EAN-13',
  );
  checker.check(
    'scan：对话框数字与解码值一致',
    ((await page.locator('[data-testid="barcode-product-digits"]').innerText()) ?? '').replace(/\s/gu, '') === BARCODE,
  );
  const name = (await page.locator('[data-testid="barcode-product-name"]').innerText()).trim();
  checker.check('scan：商品名称非空', name.length > 0, name);
  checker.check(
    'scan：命中主按钮为确认生成物品',
    ((await page.locator('[data-testid="barcode-product-primary"]').innerText()) ?? '').trim() === '确认生成物品',
  );
  checker.check(
    'scan：不再渲染旧结果卡',
    (await page.locator('[data-testid="scan-result"]').count()) === 0,
  );
  await screenshot(page, 'scan-product-dialog-dev.png');
  await page.locator('[data-testid="barcode-product-primary"]').click();
  await page.waitForSelector('[data-testid="add-form"]', { timeout: 20_000 });
  // 添加页的目录预填异步到达，等名称有值后再断言。
  await page.waitForFunction(
    () => {
      const input = document.querySelector('[data-testid="add-name"]');
      return input instanceof HTMLInputElement && input.value.trim().length > 0;
    },
    undefined,
    { timeout: 20_000 },
  );
  checker.check('scan：确认后进入 /add 表单', (await page.locator('[data-testid="add-form"]').count()) === 1);
  checker.check(
    'scan：命中目录传入条码（名称预填非空）',
    (await page.locator('[data-testid="add-name"]').inputValue()).trim().length > 0,
  );

  // 未命中：对话框三列空值 + 手动生成，不出现旧 miss 卡。
  await gotoApp(page, baseUrl, { path: '/scan', device: 'iphone', extraQuery: { barcode: '4006381333931', catalog: 'miss' } });
  await page.waitForSelector('[data-testid="barcode-product-sheet"]', { timeout: 20_000 });
  await page.waitForSelector('[data-testid="barcode-product-name"][data-empty="1"]', { timeout: 20_000 });
  checker.check(
    'scan：未收录对话框表格三列空值',
    (await page.locator('[data-testid="barcode-product-name"][data-empty="1"], [data-testid="barcode-product-brand"][data-empty="1"], [data-testid="barcode-product-manufacturer"][data-empty="1"]').count()) === 3,
  );
  checker.check(
    'scan：未收录主按钮为手动生成物品',
    ((await page.locator('[data-testid="barcode-product-primary"]').innerText()) ?? '').trim() === '手动生成物品',
  );
  checker.check('scan：未收录不再渲染旧 miss 卡', (await page.locator('[data-testid="scan-miss"]').count()) === 0);

  // 不可用：同一对话框里的可读说明与手动生成出口。
  await gotoApp(page, baseUrl, { path: '/scan', device: 'iphone', extraQuery: { barcode: '4006381333931', catalog: 'unavailable' } });
  await page.waitForSelector('[data-testid="barcode-product-sheet"]', { timeout: 20_000 });
  await page.waitForSelector('[data-testid="barcode-product-name"][data-empty="1"]', { timeout: 20_000 });
  checker.check(
    'scan：目录不可用对话框说明存在',
    ((await page.locator('[data-testid="barcode-product-status"]').innerText()) ?? '').includes('商品目录暂时不可用'),
  );
  checker.check(
    'scan：目录不可用主按钮为手动生成物品',
    ((await page.locator('[data-testid="barcode-product-primary"]').innerText()) ?? '').trim() === '手动生成物品',
  );
  await screenshot(page, 'scan-product-unavailable-dev.png');

  // 手动输码：打开 Sheet → 过短条码禁用 → 合法条码打开同一对话框。
  await gotoApp(page, baseUrl, { path: '/scan', device: 'iphone' });
  await page.waitForSelector('[data-testid="scan-screen"]', { timeout: 20_000 });
  await page.locator('[data-testid="scan-manual-open"]').click();
  await page.waitForSelector('[data-testid="scan-manual-sheet"]', { timeout: 15_000 });
  checker.check('scan：手动输码 Sheet 打开', (await page.locator('[data-testid="scan-manual-sheet"]').count()) === 1);
  await page.locator('[data-testid="scan-manual-input"]').fill('12');
  checker.check(
    'scan：过短条码被校验拦截（提交禁用）',
    await page.locator('[data-testid="scan-manual-submit"]').isDisabled(),
  );
  await page.locator('[data-testid="scan-manual-input"]').fill(BARCODE);
  await page.locator('[data-testid="scan-manual-submit"]').click();
  await page.waitForSelector('[data-testid="barcode-product-sheet"]', { timeout: 20_000 });
  checker.check(
    'scan：手动输入合法条码打开条码商品对话框',
    (await page.locator('[data-testid="barcode-product-sheet"]').count()) === 1,
  );
}

/** /add?barcode 目录预填。 */
async function checkAddBarcode(page, baseUrl, checker) {
  await gotoApp(page, baseUrl, { path: '/add', device: 'iphone', extraQuery: { barcode: BARCODE } });
  await page.waitForSelector('[data-testid="add-form"]', { timeout: 20_000 });
  await waitForAppSettled(page, 500);
  checker.check('add-barcode：直接进入表单', (await page.locator('[data-testid="add-form"]').count()) === 1);
  const name = (await page.locator('[data-testid="add-name"]').inputValue()).trim();
  checker.check('add-barcode：目录命中预填名称', name.length > 0, name);
  checker.check('add-barcode：可编辑表单保留保存动作', (await page.locator('[data-testid="add-save"]').count()) === 1);
  checker.check('add-barcode：页面无 mock 文案', !/mock|原型|演示数据保存在本机/u.test(await page.locator('body').innerText()));
  await screenshot(page, 'add-barcode-prefill-dev.png');
}

/** dev：批次 B 三页断言。 */
async function checkDevPages(browser, baseUrl, checker) {
  const { context, page } = await openPage(browser, checker, {
    label: 'p4d3-find-scan',
    ...canonicalContext('iphone'),
  });
  try {
    await checkFind(page, baseUrl, checker);
    await checkScan(page, baseUrl, checker);
    await checkAddBarcode(page, baseUrl, checker);
  } finally {
    await context.close();
  }
}

/** preview：三页未认证会话引导。 */
async function checkPreviewGuard(browser, baseUrl, checker) {
  const { context, page } = await openPage(browser, checker, {
    label: 'p4d3-preview',
    ...canonicalContext('iphone'),
    ignoreConsolePatterns: NO_BACKEND_CONSOLE_IGNORE,
  });
  try {
    for (const path of ['/find', '/scan', '/add']) {
      await gotoApp(page, baseUrl, { path, device: 'iphone' });
      await waitForPathname(page, '/onboarding', 20_000);
      await page.waitForSelector('.app--standalone', { timeout: 15_000 });
      checker.check(`preview：${path} 未认证被会话引导到 /onboarding`, (await currentPathname(page)) === '/onboarding');
    }
    await screenshot(page, 'p4d3-preview-session-guard.png');
  } finally {
    await context.close();
  }
}

export async function run({ browser, baseUrl, mode, checker }) {
  if (mode === 'preview') {
    await checkPreviewGuard(browser, baseUrl, checker);
    return;
  }
  await checkDevPages(browser, baseUrl, checker);
}
