/**
 * P4d-2 页面 E2E 断言预置（物品详情 63a 已接入 dev-preview 夹具；添加物品 63b、柜体场景 63c 待检查点）。
 *
 * 双模式口径：
 * - dev：DEV 预览数据源渲染真实页面。63a 已覆盖 hero/位置/库存/历史 + viewer 只读、409 冲突提示、
 *   软删态恢复、未知 id 空态；63b/63c 检查点未提交时以明确 SKIP 记录，不静默放宽。
 * - preview（无后端）：受保护路由按会话语义重定向 `/onboarding`，只断言守卫与 standalone 壳层。
 *
 * 选择器策略：63a 以已提供的 `data-testid`（item-detail/item-identity/item-title/item-location-card/
 * item-inventory-card/item-history-section/item-permission-notice/item-feedback）为主；历史默认折叠，
 * 先展开再断言行内容；编辑/恢复等按钮使用语义 role/name，悬浮编辑胶囊用 item-action-edit-dock
 * （操作组不再重复声明同一「编辑物品」入口）。
 *
 * 双模式命令见 tests/e2e/README「双模式回归命令清单」。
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
  name: 'p4d-pages',
  title: 'P4d-2 页面：物品详情 63a / 添加物品 63b（成功页待夹具）/ 柜体场景 63c',
  heavy: false,
};

/** 无后端 preview 中预期出现的 API 探测失败（静态服务器对 /api/v1/* 返回 404）。 */
const NO_BACKEND_CONSOLE_IGNORE = [
  /Failed to load resource: the server responded with a status of 404 \(Not Found\)/u,
];

const PREVIEW_PATHS = ['/items/item-preview-camping', '/add', '/cabinets/cab-bedroom-wardrobe'];

/** 打开物品详情并等待内容渲染（dev-preview 夹具就绪）。 */
async function openItemDetail(page, baseUrl, extraQuery = {}) {
  await gotoApp(page, baseUrl, {
    path: '/items/item-preview-camping',
    device: 'iphone',
    ...(Object.keys(extraQuery).length > 0 ? { extraQuery } : {}),
  });
  await page.waitForSelector('[data-testid="item-identity"]', { timeout: 20_000 });
  await waitForAppSettled(page, 500);
}

/** 63a 内容断言：hero/标题/位置卡/库存卡（低库存）/历史/无 mock 文案。 */
async function checkItemDetailContent(page, checker) {
  // 根容器为主状态分支的 `.screen.item-screen`（`data-testid=item-detail` 仅加载分支存在，按稳定类兜底）。
  checker.check('63a：物品详情根容器', (await page.locator('.screen.item-screen').count()) === 1);
  checker.check('63a：身份块渲染', (await page.locator('[data-testid="item-identity"]').count()) === 1);
  const title = (await page.locator('[data-testid="item-title"]').innerText()).trim();
  checker.check('63a：物品标题非空', title.length > 0, title);
  checker.check('63a：位置卡存在', (await page.locator('[data-testid="item-location-card"]').count()) === 1);
  checker.check('63a：库存卡存在', (await page.locator('[data-testid="item-inventory-card"]').count()) === 1);
  const bodyText = await page.locator('body').innerText();
  checker.check('63a：低库存提示（夹具 remaining 3/10）', bodyText.includes('该补货了'));
  // 历史默认折叠：先展开，再断言行内容确实可达（折叠态只证明分区与摘要存在）。
  const historySection = page.locator('[data-testid="item-history-section"]');
  checker.check('63a：历史区存在（默认折叠）', (await historySection.count()) === 1);
  checker.check(
    '63a：历史区默认折叠',
    (await historySection.getAttribute('data-open')) === '0'
      && (await historySection.locator('[data-testid="item-history"]').count()) === 0,
  );
  await historySection.locator('.card-section__toggle').click();
  await page.waitForSelector('[data-testid="item-history"] .item-history__row', { timeout: 15_000 });
  const historyRows = await page.locator('[data-testid="item-history"] .item-history__title').count();
  checker.check('63a：展开后历史条目存在（夹具两页）', historyRows >= 1, `rows=${historyRows}`);
  checker.check('63a：页面不含 mock/原型文案', !/mock|原型|演示数据保存在本机/u.test(bodyText));
  await screenshot(page, 'p4d-item-detail-dev.png');
}

/** 63a viewer 只读：权限提示 + 编辑入口禁用。 */
async function checkViewerReadonly(page, baseUrl, checker) {
  await openItemDetail(page, baseUrl, { viewer: '1' });
  const notice = page.locator('[data-testid="item-permission-notice"]');
  checker.check('63a viewer：只读权限提示存在', (await notice.count()) === 1);
  checker.check('63a viewer：提示文案', (await notice.innerText()).includes('只读成员'));
  const editButton = page.getByRole('button', { name: /编辑物品/u }).first();
  checker.check('63a viewer：编辑入口存在且禁用（不隐藏入口）', (await editButton.count()) === 1 && (await editButton.isDisabled()));
  await notice.scrollIntoViewIfNeeded();
  await screenshot(page, 'p4d-item-detail-viewer-dev.png');
}

/** 63a 409 冲突：编辑保存后显示 notice 反馈（文案「家人刚修改过…」）。 */
async function checkConflictFeedback(page, baseUrl, checker) {
  await openItemDetail(page, baseUrl, { conflict: '1' });
  await page.getByRole('button', { name: /编辑物品/u }).first().click();
  const dialog = page.locator('[role="dialog"][aria-label="编辑物品"]');
  await dialog.waitFor({ state: 'visible', timeout: 15_000 });
  await dialog.locator('input.form-input').first().fill('露营头灯·改');
  await dialog.getByRole('button', { name: /保存修改/u }).click();
  const feedback = page.locator('[data-testid="item-feedback"][data-tone="notice"]');
  await feedback.waitFor({ state: 'visible', timeout: 15_000 });
  checker.check('63a 409：冲突提示为 notice 反馈', (await feedback.getAttribute('data-tone')) === 'notice');
  checker.check('63a 409：冲突文案', (await feedback.innerText()).includes('家人刚修改过'));
  await screenshot(page, 'p4d-item-detail-conflict-dev.png');
}

/** 63a 软删态：回收站提示 + 恢复按钮；点击恢复回正常态。 */
async function checkDeletedRestore(page, baseUrl, checker) {
  await openItemDetail(page, baseUrl, { deleted: '1' });
  const banner = page.locator('.inline-feedback--notice', { hasText: '回收站' }).first();
  checker.check('63a 软删：回收站提示条存在', (await banner.count()) === 1);
  const restore = page.getByRole('button', { name: /^恢复$/u }).first();
  checker.check('63a 软删：恢复按钮存在', (await restore.count()) === 1);
  // 恢复按钮位于浮动导航下方，常规点击会被导航拦截；用 DOM click 触发等价用户操作。
  await restore.evaluate((element) => element.click());
  await page.waitForSelector('[data-testid="item-feedback"][data-tone="notice"]', { timeout: 15_000 });
  checker.check('63a 软删：恢复后提示已恢复', (await page.locator('[data-testid="item-feedback"]').innerText()).includes('已恢复'));
  checker.check('63a 软删：恢复后回收站条消失', (await page.locator('.inline-feedback--notice', { hasText: '回收站' }).count()) === 0);
  await screenshot(page, 'p4d-item-detail-deleted-dev.png');
}

/** preview：受保护页面在无后端时按会话语义被引导到 /onboarding。 */
async function checkPreviewGuards(browser, baseUrl, checker) {
  const { context, page } = await openPage(browser, checker, {
    label: 'p4d-preview',
    ...canonicalContext('iphone'),
    ignoreConsolePatterns: NO_BACKEND_CONSOLE_IGNORE,
  });
  const http = collectHttpFailures(page);
  try {
    for (const path of PREVIEW_PATHS) {
      await gotoApp(page, baseUrl, { path, device: 'iphone' });
      await waitForPathname(page, '/onboarding', 20_000);
      await page.waitForSelector('.app--standalone', { timeout: 15_000 });
      checker.check(`preview：${path} 未认证被会话引导到 /onboarding`, (await currentPathname(page)) === '/onboarding');
      checker.check(`preview：${path} 重定向后为 standalone 壳层`, (await page.locator('.app--standalone').count()) === 1);
    }
    await screenshot(page, 'p4d-preview-session-guard.png');
    http.stop();
    const nonApi = http.failures.filter((entry) => !entry.includes('/api/v1/'));
    checker.check('preview：静态资源无意外 4xx/5xx（仅无后端 API 探测）', nonApi.length === 0, nonApi.slice(0, 5).join(' | '));
  } finally {
    http.stop();
    await context.close();
  }
}

/** 63b：从入口进入相机并注入图片（真实 dev-preview 上传写端口）。 */
async function startCameraUpload(page) {
  await page.locator('[data-testid="add-capture-entry"]').click();
  await page.waitForSelector('[data-testid="add-camera-stage"]', { timeout: 15_000 });
  const inputs = page.locator('input[type="file"]');
  await inputs.last().setInputFiles({
    name: 'e2e-add.png',
    mimeType: 'image/png',
    buffer: Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
      'base64',
    ),
  });
}

/** 63b：位置选择器 → 房间 → 柜子 → 格位 → 直接放格位（成功页柜体动作依赖真实位置）。 */
async function pickCellLocation(page) {
  // 表单底部保存按钮为固定 footer，会遮挡位置行：用 DOM click 触发等价交互。
  await page.locator('[data-testid="add-location"]').evaluate((element) => element.click());
  await page.waitForSelector('[data-testid="add-location-picker"]', { timeout: 15_000 });
  await page.locator('[data-testid^="add-location-room-"]').first().click();
  await page.locator('[data-testid^="add-location-cabinet-"]').first().click();
  await page.locator('[data-testid^="add-location-cell-"]').first().click();
  await page.waitForSelector('[data-testid="add-location-direct-cell"]', { timeout: 15_000 });
  await page.locator('[data-testid="add-location-direct-cell"]').click();
  await page.locator('[data-testid="add-location-confirm"]:not([disabled])').waitFor({
    timeout: 15_000,
  });
  await page.locator('[data-testid="add-location-confirm"]').click();
  await page.waitForSelector('[data-testid="sheet-dialog"]', {
    state: "detached",
    timeout: 15_000,
  });
}

/** dev：63a 物品详情 + 63b/63c 待补页面占位断言。 */
async function checkDevPages(browser, baseUrl, checker) {
  const { context, page } = await openPage(browser, checker, {
    label: 'p4d-dev',
    ...canonicalContext('iphone'),
  });
  try {
    // 63a：普通物品详情内容。
    await openItemDetail(page, baseUrl);
    checker.check('63a：文档标题为物品详情', (await page.title()).includes('物品详情'));
    await checkItemDetailContent(page, checker);

    // 63a：未知物品 id → 空态（不白屏、不误显示其他物品）。
    await gotoApp(page, baseUrl, { path: '/items/does-not-exist', device: 'iphone' });
    await waitForAppSettled(page, 1500);
    const unknownText = await page.locator('body').innerText();
    checker.check(
      '63a：未知物品 id 显示空态（这件物品不在了）',
      unknownText.includes('这件物品不在了'),
      unknownText.replace(/\s+/gu, ' ').slice(0, 80),
    );

    // 63a：viewer 只读、409 冲突、软删恢复。
    await checkViewerReadonly(page, baseUrl, checker);
    await checkConflictFeedback(page, baseUrl, checker);
    await checkDeletedRestore(page, baseUrl, checker);

    // 63b：添加物品真实数据流（testid 见 p4-frontend §47；DEV 写端口已就绪）。
    await gotoApp(page, baseUrl, { path: '/add', device: 'iphone' });
    await page.waitForSelector('[data-testid="add-screen"]', { timeout: 20_000 });
    checker.check('63b：/add 路由可达', (await page.title()).includes('添加物品'));
    const addEntryText = await page.locator('body').innerText();
    checker.check('63b：入口标题', (await page.locator('.add-hero__title').innerText()).includes('记录一件东西'));
    checker.check(
      '63b：入口四动作',
      (await page.locator('[data-testid="add-capture-entry"]').count()) === 1
        && (await page.locator('[data-testid="add-album-entry"]').count()) === 1
        && (await page.locator('[data-testid="add-scan-entry"]').count()) === 1
        && (await page.locator('[data-testid="add-manual-entry"]').count()) === 1,
    );
    checker.check('63b：AI 默认关闭说明文案', addEntryText.includes('照片仅用于本次识别') && addEntryText.includes('AI 默认关闭'));
    checker.check('63b：入口无 mock/原型文案', !/mock|原型|演示数据保存在本机/u.test(addEntryText));

    // 手动填写兜底：进入表单并断言位置入口、保存动作与手动 badge。
    await page.locator('[data-testid="add-manual-entry"]').click();
    await page.waitForSelector('[data-testid="add-form"]', { timeout: 15_000 });
    await waitForAppSettled(page, 400);
    const formText = await page.locator('body').innerText();
    checker.check('63b：手动表单兜底标题', formText.includes('手动填写，保存后归位'));
    checker.check('63b：位置入口', (await page.locator('[data-testid="add-location"]').count()) === 1);
    checker.check('63b：保存动作', (await page.locator('[data-testid="add-save"]').count()) === 1);
    checker.check('63b：手动徽标 data-tone=manual', (await page.locator('[data-testid="add-ai-badge"]').getAttribute('data-tone')) === 'manual');
    await screenshot(page, 'p4d-add-manual-dev.png');

    // 上传失败重试：?uploadFail=1 时首次内容写入失败，重试后成功进入表单。
    await gotoApp(page, baseUrl, { path: '/add', device: 'iphone', extraQuery: { uploadFail: '1' } });
    await page.waitForSelector('[data-testid="add-screen"]', { timeout: 20_000 });
    await startCameraUpload(page);
    await page.waitForSelector('[data-testid="add-upload-error"]', { timeout: 25_000 });
    checker.check('63b：上传失败提示', (await page.locator('[data-testid="add-upload-error"]').count()) === 1);
    checker.check('63b：上传失败可重试', (await page.locator('[data-testid="add-upload-retry"]').count()) === 1);
    checker.check('63b：上传失败可转手动', (await page.locator('[data-testid="add-upload-manual"]').count()) === 1);
    await screenshot(page, 'p4d-add-upload-failed-dev.png');
    await page.locator('[data-testid="add-upload-retry"]').click();
    await page.waitForSelector('[data-testid="add-form"]', { timeout: 25_000 });
    checker.check('63b：重试后进入表单', (await page.locator('[data-testid="add-form"]').count()) === 1);

    // AI 草稿成功页：?ai=draft → 上传识别预填 → 选格位 → 保存 → 成功页四动作。
    await gotoApp(page, baseUrl, { path: '/add', device: 'iphone', extraQuery: { ai: 'draft' } });
    await page.waitForSelector('[data-testid="add-screen"]', { timeout: 20_000 });
    await startCameraUpload(page);
    await page.waitForSelector('[data-testid="add-form"]', { timeout: 30_000 });
    checker.check('63b：AI 草稿徽标 data-tone=ai', (await page.locator('[data-testid="add-ai-badge"]').getAttribute('data-tone')) === 'ai');
    const nameInput = page.locator('[data-testid="add-name"]');
    if ((await nameInput.inputValue()).trim().length === 0) await nameInput.fill('E2E AI 草稿物品');
    await pickCellLocation(page);
    await page.locator('[data-testid="add-save"]').click();
    await page.waitForSelector('[data-testid="add-success"]', { timeout: 25_000 });
    checker.check('63b：成功页渲染', (await page.locator('[data-testid="add-success"]').getAttribute('data-edit')) === '0');
    checker.check(
      '63b：成功页四动作齐全（查看物品 / 在 3D 柜子里看看 / 继续添加 / 回到首页）',
      (await page.locator('[data-testid="add-success-view"]').count()) === 1
        && (await page.locator('[data-testid="add-success-cabinet"]').count()) === 1
        && (await page.locator('[data-testid="add-success-continue"]').count()) === 1
        && (await page.locator('[data-testid="add-success-home"]').count()) === 1,
    );
    await screenshot(page, 'p4d-add-success-dev.png');

    // AI 视觉不可用：?ai=degraded（旧预览夹具返回 200 降级）→ 页面必须显示明确错误，
    // 不自动进入手动表单；用户点击「改用手动填写」后才进入并持续标注已退出 AI。
    await gotoApp(page, baseUrl, { path: '/add', device: 'iphone', extraQuery: { ai: 'degraded' } });
    await page.waitForSelector('[data-testid="add-screen"]', { timeout: 20_000 });
    await startCameraUpload(page);
    await page.waitForSelector('[data-testid="add-recognition-error"]', { timeout: 30_000 });
    checker.check('63b：AI 失败显示明确错误', (await page.locator('[data-testid="add-recognition-error"]').count()) === 1);
    checker.check('63b：AI 失败不自动进入表单', (await page.locator('[data-testid="add-form"]').count()) === 0);
    checker.check('63b：AI 失败保留重试入口', (await page.locator('[data-testid="add-recognition-retry"]').count()) === 1);
    checker.check('63b：AI 失败提供手动选择', (await page.locator('[data-testid="add-recognition-manual"]').count()) === 1);
    await screenshot(page, 'p4d-add-ai-failed-dev.png');
    await page.locator('[data-testid="add-recognition-manual"]').click();
    await page.waitForSelector('[data-testid="add-form"]', { timeout: 20_000 });
    const notice = page.locator('[data-testid="add-recognition-notice"]');
    checker.check('63b：用户选择后标注已退出 AI', (await notice.count()) === 1);
    checker.check('63b：退出文案', (await notice.innerText()).includes('已退出 AI 能力'));
    checker.check('63b：手动徽标 data-tone=manual', (await page.locator('[data-testid="add-ai-badge"]').getAttribute('data-tone')) === 'manual');

    // 63c：柜体场景（真实数据 + dev-preview 场景夹具；选择器见 p4-frontend §42）。
    await gotoApp(page, baseUrl, { path: '/cabinets/cab-bedroom-wardrobe', device: 'iphone' });
    await page.waitForSelector('[data-testid="cabinet-scene"][data-state="ready"]', { timeout: 20_000 });
    await waitForAppSettled(page, 800);
    checker.check('63c：/cabinets/:id 路由可达', (await page.title()).includes('柜体'));
    checker.check('63c：场景根容器 data-state=ready', (await page.locator('[data-testid="cabinet-scene"][data-state="ready"]').count()) === 1);
    checker.check('63c：3D 画布存在', (await page.locator('.cabinet-canvas canvas').count()) === 1);
    // draw call 与 performance-gate 同口径：显式重绘一次后读 gl.info.render.calls。
    const drawCalls = await page.evaluate(() => {
      const globals = window;
      const gl = globals.__guiweiGL;
      const scene = globals.__guiweiScene;
      const camera = globals.__guiweiCamera;
      if (!gl || !scene || !camera) return null;
      gl.render(scene, camera);
      return gl.info.render.calls;
    });
    checker.check(
      '63c：draw call 在既有预算内（≤35，baseline 30 不变）',
      typeof drawCalls === 'number' && drawCalls > 0 && drawCalls <= 35,
      `calls=${String(drawCalls)}`,
    );
    const inbox = page.locator('[data-testid="cabinet-inbox-entry"]');
    checker.check('63c：待归位入口存在', (await inbox.count()) >= 1);
    const inboxCount = await inbox.first().getAttribute('data-count');
    checker.check('63c：待归位入口 data-count 可解析', inboxCount !== null && Number.isFinite(Number(inboxCount)), `count=${String(inboxCount)}`);

    // 先点列表视图，才有格位索引（§42）。
    await page.locator('[data-testid="cabinet-list-open"]').click();
    await page.waitForSelector('[data-testid="cabinet-list-sheet"]', { timeout: 15_000 });
    const cells = page.locator('[data-testid^="cabinet-cell-"]');
    await cells.first().waitFor({ state: 'visible', timeout: 15_000 });
    const cellCount = await cells.count();
    checker.check('63c：列表视图格位索引可见（≥2 格位）', cellCount >= 2, `cells=${cellCount}`);

    // 遍历格位找到含收纳盒的格位（场景夹具格位顺序与列表顺序不保证一致）。
    let cellChecked = false;
    let foundContainer = false;
    for (let index = 0; index < cellCount; index += 1) {
      if (index > 0) {
        await page.keyboard.press('Escape');
        await page.locator('[data-testid="cell-detail-sheet"]').waitFor({ state: 'detached', timeout: 10_000 });
        await page.locator('[data-testid="cabinet-list-open"]').click();
        await page.waitForSelector('[data-testid="cabinet-list-sheet"]', { timeout: 15_000 });
      }
      await page.locator('[data-testid^="cabinet-cell-"]').nth(index).click();
      await page.waitForSelector('[data-testid="cell-detail-sheet"]', { timeout: 15_000 });
      if (!cellChecked) {
        checker.check('63c：格位详情 Sheet 打开', (await page.locator('[data-testid="cell-detail-sheet"]').count()) === 1);
        const capacity = page.locator('[data-testid="cabinet-capacity-note"]');
        checker.check('63c：格位容量只展示行存在', (await capacity.count()) === 1);
        checker.check(
          '63c：容量行 data-over 标记（服务端展示值）',
          (await capacity.first().getAttribute('data-over')) !== null,
        );
        const cellSheetText = await page.locator('[data-testid="cell-detail-sheet"]').innerText();
        checker.check(
          '63c：无容量阻断文案（只提示不裁决）',
          !/容量不足|无法放置|已满|超出限制/u.test(cellSheetText),
          cellSheetText.replace(/\s+/gu, ' ').slice(0, 80),
        );
        cellChecked = true;
      }
      const containers = page.locator('[data-testid^="cabinet-container-"]');
      if ((await containers.count()) >= 1) {
        foundContainer = true;
        await containers.first().click();
        await page.waitForSelector('[data-testid="container-detail-sheet"]', { timeout: 15_000 });
        checker.check('63c：收纳盒详情 Sheet 打开', (await page.locator('[data-testid="container-detail-sheet"]').count()) === 1);
        checker.check(
          '63c：收纳盒容量只展示行存在',
          (await page.locator('[data-testid="cabinet-container-capacity"]').count()) === 1,
        );
        break;
      }
    }
    checker.check('63c：格位内收纳盒行存在', foundContainer);
    await screenshot(page, 'p4d-cabinet-scene-dev.png');
  } finally {
    await context.close();
  }
}

export async function run({ browser, baseUrl, mode, checker }) {
  if (mode === 'preview') {
    await checkPreviewGuards(browser, baseUrl, checker);
    return;
  }
  await checkDevPages(browser, baseUrl, checker);
}
