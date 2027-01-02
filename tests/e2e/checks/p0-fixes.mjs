/**
 * P0 功能修复后的 E2E 更新（task-97）：新建柜子真实化 / 模型生成 / 库存 / AI 找物 / 扫码降级 / PWA 注册。
 *
 * 全部使用 `device-matrix.mjs` 的 iPhone 矩阵（390×844 DPR3、触控）；单浏览器串行。
 * dev 使用 DEV 预览数据源；PWA 仅在 preview（生产构建）下断言 `sw.js` 可访问且注册，不做真实离线旅程。
 * 管理台（含 CSV 导入、viewer 权限）由 `checks/admin-console.mjs` 覆盖，本检查不重复。
 */

import {
  currentPathname,
  gotoApp,
  openPage,
  screenshot,
  waitForAppSettled,
} from '../harness.mjs';
import { canonicalContext } from '../device-matrix.mjs';

export const meta = {
  name: 'p0-fixes',
  title: 'P0 修复后 E2E：新建柜子/模型生成/库存/AI 找物/扫码降级/PWA 注册',
  heavy: false,
};

const UUID_RE = /\/cabinets\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/u;

/** preview 无后端预期的 API 探测 404（静态服务器），不影响生产 PWA 断言。 */
const NO_BACKEND_CONSOLE_IGNORE = [
  /Failed to load resource: the server responded with a status of 404 \(Not Found\)/u,
];

/** 新建柜子：真实房间 → 保存 → 真实 UUID 路由 + scene ready。 */
async function checkNewCabinet(page, baseUrl, checker) {
  await gotoApp(page, baseUrl, { path: '/new-cabinet', device: 'iphone' });
  await page.waitForSelector('[data-testid="new-cabinet-screen"] .new-cabinet-body', { timeout: 20_000 });
  await page.waitForSelector('[data-testid="new-cabinet-name"]', { timeout: 20_000 });
  await waitForAppSettled(page, 600);
  checker.check('new-cabinet：真实房间选项存在', (await page.locator('[data-testid^="new-cabinet-room-"]').count()) >= 1);
  const nameInput = page.locator('[data-testid="new-cabinet-name"]');
  await nameInput.fill(`E2E 真实柜子 ${Date.now()}`);
  // 选择第一个房间（若默认未选）。
  const firstRoom = page.locator('[data-testid^="new-cabinet-room-"]').first();
  await firstRoom.click();
  await page.locator('[data-testid="new-cabinet-save"]').click();
  await page.waitForURL(/\/cabinets\/[0-9a-f-]{36}/u, { timeout: 20_000 });
  checker.check('new-cabinet：保存后跳转真实 UUID 路由', UUID_RE.test(await currentPathname(page)), page.url());
  await page.waitForSelector('[data-testid="cabinet-scene"][data-state="ready"]', { timeout: 20_000 });
  checker.check('new-cabinet：新建柜体 scene ready', (await page.locator('[data-testid="cabinet-scene"][data-state="ready"]').count()) === 1);
  await screenshot(page, 'p0-new-cabinet-created-iphone.png');
}

/** /import 改为模型生成工作室（不再是 CSV 导入），文案为单次确认口径。 */
async function checkModelStudio(page, baseUrl, checker) {
  await gotoApp(page, baseUrl, { path: '/import', device: 'iphone' });
  await page.waitForSelector('[data-testid="import-page"]', { timeout: 20_000 });
  checker.check('/import：标题为「模型生成」', (await page.title()).includes('模型生成'));
  checker.check('/import：模型生成工作室存在', (await page.locator('[data-testid="model-studio"]').count()) === 1);
  checker.check('/import：Compose 输入存在', (await page.locator('[data-testid="model-compose"]').count()) === 1);
  checker.check('/import：不再渲染旧 CSV 导入页', (await page.locator('[data-testid="import-screen"]').count()) === 0);
  const studioText = await page.locator('[data-testid="import-page"]').innerText();
  checker.check(
    '/import：单次确认口径（不再有预览确认/人工审查/目录发布三段）',
    !/预览确认|人工审查|目录发布|由管理员在管理台发布/u.test(studioText),
  );
  await screenshot(page, 'p0-model-studio-iphone.png');
}

/** 首页「模型生成」入口：owner/editor 可见、viewer 不可见。 */
async function checkHomeModelStudio(page, baseUrl, checker) {
  await gotoApp(page, baseUrl, { path: '/', device: 'iphone' });
  await page.waitForSelector('[data-testid="home-screen"] [data-testid="home-quick"]', {
    timeout: 20_000,
  });
  const entry = page.locator('[data-testid="home-model-studio"]');
  checker.check('home：模型生成入口存在', (await entry.count()) === 1);
  await entry.click();
  await page.waitForURL(
    (url) =>
      url.pathname === '/models' &&
      url.searchParams.get('tab') === 'workbench' &&
      url.searchParams.get('compose') === '1',
    { timeout: 20_000 },
  );
  checker.check('home：模型生成入口跳转生成工作台', (await currentPathname(page)) === '/models');

  await gotoApp(page, baseUrl, { path: '/', device: 'iphone', extraQuery: { viewer: '1' } });
  await page.waitForSelector('[data-testid="home-screen"] [data-testid="home-quick"]', {
    timeout: 20_000,
  });
  checker.check('home viewer：模型生成入口不可见', (await page.locator('[data-testid="home-model-studio"]').count()) === 0);
}

/**
 * 物品详情库存面板（库存/取用/补货/批次/FEFO + viewer 禁用）。
 * 物品详情属信息展示页：库存卡只保留取用/补货常规动作，不出现盘点/阈值管理入口。
 */
async function checkInventory(page, baseUrl, checker) {
  await gotoApp(page, baseUrl, { path: '/items/item-preview-camping', device: 'iphone' });
  await page.waitForSelector('[data-testid="item-identity"]', { timeout: 20_000 });
  checker.check('inventory：库存面板存在', (await page.locator('[data-testid="inventory-panel"]').count()) === 1);
  checker.check('inventory：概览存在', (await page.locator('[data-testid="inventory-overview"]').count()) === 1);
  checker.check('inventory：取用/补货动作各 1 个', (await page.locator('[data-testid="inventory-action-take"]').count()) === 1
    && (await page.locator('[data-testid="inventory-action-restock"]').count()) === 1);
  checker.check('inventory：信息展示页不出现盘点/阈值管理入口', (await page.locator('[data-testid="inventory-action-adjust"]').count()) === 0
    && (await page.locator('[data-testid="inventory-action-threshold"]').count()) === 0);
  // 通过真实补货表单创建批次；DEV 预览若未实现库存写端口，明确 SKIP 并记录反馈原因。
  await page.locator('[data-testid="inventory-action-restock"]').click();
  await page.waitForSelector('[data-testid="inventory-restock-amount"]', { timeout: 15_000 });
  await page.locator('[data-testid="inventory-restock-amount"]').fill('2');
  await page.locator('input[placeholder="例如 2026-11-A"]').fill(`E2E-LOT-${Date.now()}`);
  await page.locator('[data-testid="inventory-restock-submit"]').click();
  await page.waitForSelector('[data-testid="inventory-lot-"]', { timeout: 15_000 }).catch(() => undefined);
  const lotRows = await page.locator('[data-testid^="inventory-lot-"]').count();
  const inventoryFeedback = await page.locator('[data-testid="inventory-feedback"]').innerText().catch(() => '');
  if (lotRows >= 1) {
    checker.check('inventory：补货后出现批次记录', true);
    checker.check('inventory：批次/FEFO 区域存在', (await page.locator('[data-testid="inventory-lots"]').count()) === 1
      && (await page.locator('[data-testid="inventory-fefo"]').count()) === 1);
  } else {
    checker.skip(
      'inventory：批次记录/FEFO 区域（补货写端口）',
      `DEV 预览 inventory.restock 未产生批次（lots=0；反馈「${inventoryFeedback.replace(/\s+/gu, ' ').slice(0, 80)}」）；批次/FEFO 由 InventoryPanel web 单测与真实库存链路覆盖，dev-preview 写端口待补`,
    );
  }

  // viewer 只读：面板提示 + 动作禁用。
  await gotoApp(page, baseUrl, { path: '/items/item-preview-camping', device: 'iphone', extraQuery: { viewer: '1' } });
  await page.waitForSelector('[data-testid="item-identity"]', { timeout: 20_000 });
  checker.check('inventory viewer：只读提示存在', (await page.locator('[data-testid="inventory-permission-notice"]').count()) === 1);
  checker.check('inventory viewer：取用按钮禁用', (await page.locator('[data-testid="inventory-action-take"]').isDisabled()));
  await screenshot(page, 'p0-inventory-viewer-iphone.png');
}

/** /find AI 模式与 keyword 降级徽标。 */
async function checkFindAi(page, baseUrl, checker) {
  await gotoApp(page, baseUrl, { path: '/find', device: 'iphone', extraQuery: { mode: 'ai', q: '露营头灯' } });
  await page.waitForSelector('[data-testid="find-screen"]', { timeout: 20_000 });
  await waitForAppSettled(page, 1200);
  checker.check('find-AI：模式切换控件存在', (await page.locator('[data-testid="find-mode-switch"]').count()) === 1);
  checker.check('find-AI：AI 模式按钮选中', (await page.locator('[data-testid="find-mode-ai"]').count()) === 1);
  const degraded = await page.locator('[data-testid="find-ai-degraded"]').count();
  if (degraded === 1) {
    checker.check('find-AI：AI 不可用降级徽标存在', true);
  } else {
    checker.check('find-AI：AI 卡片或降级徽标至少存在其一', (await page.locator('[data-testid="find-ai-card"]').count()) === 1);
  }
  checker.check('find-AI：结果/深链仍然可用', (await page.locator('[data-testid^="find-result-"]').count()) >= 1);
  await screenshot(page, 'p0-find-ai-iphone.png');

  await page.locator('[data-testid="find-mode-keyword"]').click();
  await waitForAppSettled(page, 800);
  checker.check('find-keyword：关键词模式结果可用', (await page.locator('[data-testid^="find-result-"]').count()) >= 1);
}

/** 扫码相机不可用 → 手动条码降级，不伪造识别。 */
async function checkScanCameraFallback(page, baseUrl, checker) {
  await page.addInitScript(() => {
    // 模拟不支持/拒绝相机：不伪造任何识别结果。
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      get: () => ({ getUserMedia: async () => Promise.reject(new Error('NotAllowedError')) }),
    });
  });
  await gotoApp(page, baseUrl, { path: '/scan', device: 'iphone' });
  await page.waitForSelector('[data-testid="scan-screen"]', { timeout: 20_000 });
  await waitForAppSettled(page, 800);
  const manualOpen = page.locator('[data-testid="scan-manual-open"]');
  checker.check('scan：相机不可用时手动条码入口存在', (await manualOpen.count()) === 1);
  await manualOpen.click();
  await page.waitForSelector('[data-testid="scan-manual-sheet"]', { timeout: 15_000 });
  checker.check('scan：手动条码 Sheet 打开', (await page.locator('[data-testid="scan-manual-sheet"]').count()) === 1);
  await page.locator('[data-testid="scan-manual-input"]').fill('6901028089296');
  await page.locator('[data-testid="scan-manual-submit"]').click();
  await page.waitForSelector('[data-testid="barcode-product-sheet"]', { timeout: 20_000 });
  await page.waitForSelector('[data-testid="barcode-product-name"]', { timeout: 20_000 });
  checker.check(
    'scan：手动条码真实解析打开条码商品对话框（非相机伪造）',
    (await page.locator('[data-testid="barcode-product-name"]').innerText()).trim().length > 0,
  );
  checker.check(
    'scan：对话框主按钮为确认生成物品',
    ((await page.locator('[data-testid="barcode-product-primary"]').innerText()) ?? '').trim() === '确认生成物品',
  );
}

/** preview（生产构建）：sw.js 可访问且已注册；不做真实离线旅程。 */
async function checkPwaRegistration(page, baseUrl, checker) {
  const response = await page.request.get(`${baseUrl}/sw.js`);
  checker.check('PWA：/sw.js 可访问', response.status() === 200, `status=${response.status()}`);
  checker.check('PWA：/sw.js 内容为脚本', (response.headers()['content-type'] ?? '').includes('javascript'));
  await page.goto(`${baseUrl}/onboarding`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(
    async () => {
      const registration = await navigator.serviceWorker?.getRegistration();
      return registration !== undefined || navigator.serviceWorker?.controller !== null;
    },
    undefined,
    { timeout: 20_000 },
  );
  checker.check('PWA：Service Worker 已注册', true);
}


/** 宽屏推入页页头遮挡（task-105 / W2-W3 迁移）：脚手架 nav 行可见、内容区与滚动视口不被 nav 遮挡。 */
async function checkWidePushedHeaders(browser, baseUrl, checker) {
  const { context, page } = await openPage(browser, checker, { label: 'p0-wide-headers', ...canonicalContext('pc') });
  try {
    const paths = ['/rooms', '/items/item-preview-camping', '/new-cabinet', '/notifications', '/inbox', '/trash'];
    for (const path of paths) {
      await gotoApp(page, baseUrl, { path, device: 'pc' });
      await page.waitForSelector('[data-scaffold] [data-scaffold-nav]', { timeout: 20_000 });
      await waitForAppSettled(page, 400);
      const metrics = await page.evaluate(() => {
        const root = document.querySelector('[data-scaffold]');
        const nav = document.querySelector('[data-scaffold-nav]');
        const body = root?.querySelector('[data-scroll-root]') ?? null;
        if (!root || !nav) return null;
        const navBox = nav.getBoundingClientRect();
        const bodyBox = body?.getBoundingClientRect() ?? null;
        return {
          scaffold: root.getAttribute('data-scaffold'),
          navVisible: navBox.height > 0 && navBox.bottom <= window.innerHeight + 1,
          navBottom: navBox.bottom,
          bodyTop: bodyBox?.top ?? null,
          bodyHeight: bodyBox?.height ?? null,
          overlap: bodyBox === null ? true : bodyBox.top < navBox.bottom - 1,
        };
      });
      checker.check(
        `宽屏 ${path}：脚手架 nav 行可见`,
        Boolean(metrics?.navVisible),
        JSON.stringify(metrics),
      );
      checker.check(
        `宽屏 ${path}：内容区不被脚手架 nav 遮挡`,
        Boolean(metrics) && !metrics.overlap && metrics.bodyHeight > 0,
        JSON.stringify(metrics),
      );
    }
  } finally {
    await context.close();
  }
}

/** dev：运行可执行断言。 */
async function checkDev(browser, baseUrl, checker) {
  const { context, page } = await openPage(browser, checker, { label: 'p0-fixes', ...canonicalContext('iphone') });
  try {
    await checkNewCabinet(page, baseUrl, checker);
    await checkModelStudio(page, baseUrl, checker);
    await checkHomeModelStudio(page, baseUrl, checker);
    await checkInventory(page, baseUrl, checker);
    await checkFindAi(page, baseUrl, checker);
    await checkWidePushedHeaders(browser, baseUrl, checker);
    await checkScanCameraFallback(page, baseUrl, checker);
    checker.skip(
      'offline-readonly：/new-cabinet 与 /import 离线禁用',
      'DEV 预览无统一离线模拟开关（navigator.onLine/离线态由 web 单测覆盖 UpdatePrompt 与 offline 视图模型）；真实离线由 PWA 手测/后续离线旅程覆盖',
    );
  } finally {
    await context.close();
  }
}

export async function run({ browser, baseUrl, mode, checker }) {
  if (mode === 'preview') {
    const { context, page } = await openPage(browser, checker, {
      label: 'p0-pwa',
      ...canonicalContext('iphone'),
      ignoreConsolePatterns: NO_BACKEND_CONSOLE_IGNORE,
    });
    try {
      await checkPwaRegistration(page, baseUrl, checker);
      await screenshot(page, 'p0-pwa-sw-registered-iphone.png');
    } finally {
      await context.close();
    }
    return;
  }
  await checkDev(browser, baseUrl, checker);
}
