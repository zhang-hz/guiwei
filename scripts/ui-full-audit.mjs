/**
 * 全量 UI 状态截图审计（task-184）。
 *
 * 目标：在真实 API + 真实测试账号环境，对 20+ 页面与可点击弹层做「首屏/滚动中/页尾/空态/加载/错误」
 * 及滚动态截图，并采集字号、页面高度、TabBar/FAB 遮挡、横向溢出、<44pt 控件（有效命中区，
 * 含 L1 伪元素热区）与真实文本截断指标。
 *
 * 用法（推荐由 run-real-flows 在真实环境启动后串联）：
 *   GUIWEI_AUDIT_BASE_URL=http://127.0.0.1:5207 \
 *   GUIWEI_E2E_LOGIN_ID=... GUIWEI_E2E_PASSWORD=... \
 *   node scripts/ui-full-audit.mjs
 *
 * 也可对任何已启动的真实 API + 前端（同源 /api）运行；不访问生产域名，不写业务数据。
 * 截图目录：docs/progress/shots/ui-full-audit/<device>/；索引：docs/progress/ui-full-audit-index.json。
 */

import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { launchIsolatedBrowser } from '../apps/web/scripts/isolated-browser.mjs';
import { canonicalContext, DEVICE_MATRIX } from '../tests/e2e/device-matrix.mjs';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BASE = (process.env.GUIWEI_AUDIT_BASE_URL ?? 'http://127.0.0.1:5207').replace(/\/+$/u, '');
const LOGIN_ID = process.env.GUIWEI_E2E_LOGIN_ID;
const PASSWORD = process.env.GUIWEI_E2E_PASSWORD;
const OUT_ROOT = path.join(REPO_ROOT, 'docs/progress/shots/ui-full-audit');
const INDEX_PATH = path.join(REPO_ROOT, 'docs/progress/ui-full-audit-index.json');
const DEVICE_KEYS = ['iphone', 'iphone-large', 'ipad-portrait', 'pc'];

if (!LOGIN_ID || !PASSWORD) {
  console.error('缺少 GUIWEI_E2E_LOGIN_ID / GUIWEI_E2E_PASSWORD（由编排脚本注入，不写入仓库）');
  process.exit(2);
}

/** 登录并桥接本地 http 的 Secure Cookie；返回 token + 数据上下文。 */
async function loginAndCollect(context, page) {
  const response = await fetch(`${BASE}/api/v1/auth/login/password`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ loginId: LOGIN_ID, password: PASSWORD }),
  });
  if (response.status !== 200) {
    throw new Error(`审计账号登录失败：HTTP ${response.status} ${await response.text().catch(() => '')}`);
  }
  const setCookies = response.headers.getSetCookie?.() ?? [];
  const cookie = setCookies.find((entry) => entry.startsWith('__Host-guiwei_sid='));
  if (!cookie) throw new Error('登录响应缺少 __Host-guiwei_sid Set-Cookie');
  const token = cookie.split(';')[0].slice('__Host-guiwei_sid='.length);
  const cookieHeader = `__Host-guiwei_sid=${token}`;
  await context.setExtraHTTPHeaders({ cookie: cookieHeader });
  await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded', timeout: 30_000 });
  await page.waitForSelector('[data-testid="home-screen"]', { timeout: 30_000 });
  return { token, cookieHeader };
}

/** 用真实 API 汇总审计所需 id（来自同一账号已存在数据）。 */
async function collectSeed(context, cookieHeader) {
  const request = context.request;
  const get = async (urlPath) => {
    const response = await request.get(`${BASE}/api/v1${urlPath}`, { headers: { cookie: cookieHeader } });
    if (response.status() !== 200) return null;
    return response.json();
  };
  const asList = (value, key) => {
    if (Array.isArray(value)) return value;
    if (Array.isArray(value?.[key])) return value[key];
    if (Array.isArray(value?.items)) return value.items;
    return [];
  };
  const items = asList(await get('/items?limit=50'), 'items');
  const cabinets = asList(await get('/cabinets?limit=20'), 'cabinets');
  const rooms = asList(await get('/rooms?limit=20'), 'rooms');
  const notifications = asList(await get('/notify/notifications?limit=20'), 'notifications');
  const inventoryItem = items.find((item) => item.inventory !== null) ?? items[0] ?? null;
  const favoriteItem = items[favoriteIndex(items)] ?? items[0] ?? null;
  return {
    items,
    inventoryItem,
    favoriteItem,
    cabinet: cabinets[0] ?? null,
    room: rooms[0] ?? null,
    notification: notifications[0] ?? null,
  };
}

function favoriteIndex(items) {
  const index = items.findIndex((item) => item.isFavorite === true);
  return index >= 0 ? index : 0;
}

/** 采集当前视口状态指标。 */
async function collectMetrics(page) {
  return page.evaluate(() => {
    const visible = (element) => {
      const style = getComputedStyle(element);
      const rect = element.getBoundingClientRect();
      return style.visibility !== 'hidden' && style.display !== 'none' && rect.width > 0 && rect.height > 0;
    };
    const rect = (selector) => {
      const element = document.querySelector(selector);
      if (!element || !visible(element)) return null;
      const box = element.getBoundingClientRect();
      return { top: box.top, bottom: box.bottom, left: box.left, right: box.right, width: box.width, height: box.height };
    };
    const title = document.querySelector('.screen__nav-title, .page-head h1, .home-greeting, h1');
    const body = document.body;
    const tabbar = rect('nav[aria-label="主导航"], .tabbar');
    const fab = rect('.shell-fab, .fab');
    const controls = [...document.querySelectorAll('button, a[href], input, select, textarea')].filter(visible);

    /**
     * 有效命中区：视觉盒 ∪ 指针可交互、绝对定位、最小 44 的伪元素覆盖层。
     * L1 layout-invariants 用伪元素扩大热区但保持视觉密度；只看 getBoundingClientRect
     * 会把已修好的控件误报为 <44pt，这里按实际可点区域计量。
     */
    const hitAreaOf = (element) => {
      const box = element.getBoundingClientRect();
      let width = box.width;
      let height = box.height;
      for (const pseudo of ['::before', '::after']) {
        const style = getComputedStyle(element, pseudo);
        if (!style.content || style.content === 'none' || style.content === 'normal') continue;
        if (style.display === 'none' || style.pointerEvents === 'none') continue;
        if (style.position !== 'absolute' && style.position !== 'fixed') continue;
        const minWidth = Number.parseFloat(style.minWidth) || 0;
        const minHeight = Number.parseFloat(style.minHeight) || 0;
        if (minWidth < 44 && minHeight < 44) continue;
        width = Math.max(width, minWidth);
        height = Math.max(height, minHeight);
      }
      // 输入控件可由关联 label 触达：命中区取控件盒与 label 盒中更大的一个。
      const label =
        element.closest('label') ||
        (element.id
          ? [...document.querySelectorAll('label[for]')].find((entry) => entry.htmlFor === element.id)
          : null);
      if (label) {
        const labelBox = label.getBoundingClientRect();
        width = Math.max(width, labelBox.width);
        height = Math.max(height, labelBox.height);
      }
      return { width, height };
    };

    const smallControls = controls
      .map((element) => ({ element, box: element.getBoundingClientRect() }))
      .map(({ element, box }) => ({ element, box, hit: hitAreaOf(element) }))
      .filter(({ hit }) => hit.width < 44 || hit.height < 44)
      .slice(0, 20)
      .map(({ element, box, hit }) => ({
        tag: element.tagName.toLowerCase(),
        label: (element.getAttribute('aria-label') ?? element.textContent ?? '').trim().slice(0, 30),
        width: Math.round(box.width),
        height: Math.round(box.height),
        hitWidth: Math.round(hit.width),
        hitHeight: Math.round(hit.height),
      }));

    /**
     * 文本截断：只统计「有直接文本 + 被 overflow/clip 真正裁掉」的叶子文本。
     * 命中区伪元素会把 scrollWidth 撑大，若不加文本与裁切条件会产生大量假阳性。
     */
    const truncated = [...document.querySelectorAll('h1,h2,h3,p,span,strong,small,a,button,label')]
      .filter((element) => {
        if (!visible(element)) return false;
        const style = getComputedStyle(element);
        const clamp = Number.parseInt(style.webkitLineClamp || '0', 10) || 0;
        const overflowHidden = /hidden|clip/u.test(style.overflowX);
        if (!overflowHidden) return false;
        const ownText = [...element.childNodes]
          .filter((node) => node.nodeType === Node.TEXT_NODE)
          .map((node) => node.textContent ?? '')
          .join('')
          .trim();
        if (!ownText) return false;
        if (style.whiteSpace === 'nowrap') return element.scrollWidth > element.clientWidth + 1;
        return clamp > 0 && element.scrollHeight > element.clientHeight + 1;
      })
      .slice(0, 20)
      .map((element) => ({
        tag: element.tagName.toLowerCase(),
        text: (element.textContent ?? '').trim().slice(0, 40),
        clientWidth: element.clientWidth,
        scrollWidth: element.scrollWidth,
        mode:
          Number.parseInt(getComputedStyle(element).webkitLineClamp || '0', 10) > 0
            ? 'line-clamp'
            : getComputedStyle(element).textOverflow === 'ellipsis'
              ? 'ellipsis'
              : 'hidden',
      }));
    const content = document.querySelector('[data-scroll-root]') ?? document.scrollingElement ?? body;
    return {
      title: title?.textContent?.trim().slice(0, 80) ?? null,
      titleFontPx: title ? Number.parseFloat(getComputedStyle(title).fontSize) : null,
      bodyFontPx: Number.parseFloat(getComputedStyle(body).fontSize),
      viewport: { width: window.innerWidth, height: window.innerHeight, dpr: window.devicePixelRatio },
      documentHeight: document.documentElement.scrollHeight,
      contentHeight: content?.scrollHeight ?? null,
      scrollTop: content?.scrollTop ?? window.scrollY,
      horizontalOverflow: Math.max(0, document.documentElement.scrollWidth - window.innerWidth),
      tabbar,
      fab,
      tabbarFabOverlap:
        tabbar !== null && fab !== null &&
        !(fab.bottom <= tabbar.top || fab.top >= tabbar.bottom || fab.right <= tabbar.left || fab.left >= tabbar.right),
      smallControls,
      truncated,
    };
  });
}

/** 滚动到内容的 0/50/100% 并截图。 */
async function captureScrollStates(page, device, pageId, label) {
  const shots = [];
  for (const percent of [0, 50, 100]) {
    await page.evaluate((value) => {
      const scroller = document.querySelector('[data-scroll-root]');
      if (scroller) {
        const max = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
        scroller.scrollTop = Math.round((max * value) / 100);
      } else {
        const max = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
        window.scrollTo(0, Math.round((max * value) / 100));
      }
    }, percent);
    await page.waitForTimeout(250);
    shots.push(await snap(page, device, `${pageId}-scroll-${percent}`, `${label} @${percent}%`, { saveMetrics: true }));
  }
  return shots;
}

let sequence = 0;
const index = [];

/** 截图 + 指标采集。 */
async function snap(page, device, id, label, { saveMetrics = false } = {}) {
  sequence += 1;
  const directory = path.join(OUT_ROOT, device);
  await mkdir(directory, { recursive: true });
  const file = path.join(directory, `${String(sequence).padStart(3, '0')}-${id}.png`);
  await page.screenshot({ path: file, fullPage: false });
  const entry = {
    id,
    label,
    device,
    url: page.url(),
    screenshot: path.relative(REPO_ROOT, file).replace(/\\/gu, '/'),
    metrics: saveMetrics ? await collectMetrics(page) : null,
  };
  index.push(entry);
  return entry;
}

/** 按 testid/选择器打开弹层并截图（不存在则记录 skipped）。 */
async function captureOverlay(page, device, options) {
  const { id, label, trigger, waitFor } = options;
  const locator = page.locator(trigger);
  if ((await locator.count()) === 0) {
    index.push({ id, label, device, url: page.url(), screenshot: null, skipped: 'trigger 不存在' });
    return;
  }
  await locator.first().click({ timeout: 10_000 }).catch(async () => {
    await locator.first().click({ force: true }).catch(() => undefined);
  });
  if (waitFor) {
    await page.waitForSelector(waitFor, { timeout: 10_000 }).catch(() => undefined);
  }
  await page.waitForTimeout(250);
  const shot = await snap(page, device, `${id}`, label, { saveMetrics: true });
  await page.keyboard.press('Escape').catch(() => undefined);
  await page.waitForTimeout(150);
  return shot;
}

function makePages(seed) {
  const pages = [
    { id: 'home', path: '/', label: '首页' },
    { id: 'spaces', path: '/spaces', label: '空间' },
    { id: 'rooms', path: '/rooms', label: '房间管理' },
    { id: 'new-cabinet', path: '/new-cabinet', label: '新建柜子' },
    { id: 'add', path: '/add', label: '添加物品' },
    { id: 'find', path: '/find', label: '找物' },
    { id: 'scan', path: '/scan', label: '扫码' },
    { id: 'notifications', path: '/notifications', label: '提醒中心' },
    { id: 'inbox', path: '/inbox', label: '待归位' },
    { id: 'trash', path: '/trash', label: '回收站' },
    { id: 'models', path: '/models', label: '模型库' },
    { id: 'import', path: '/import', label: '模型生成工作室' },
    { id: 'manage', path: '/manage', label: '管理台（旧入口重定向）' },
    { id: 'admin-entry', path: '/admin', label: '管理台入口（重定向）' },
    { id: 'family', path: '/family', label: '家庭页' },
    { id: 'family-settings', path: '/family/settings?tab=basic', label: '家庭设置' },
    { id: 'account', path: '/account', label: '我的账号' },
    { id: 'install', path: '/install', label: '安装到主屏' },
    { id: 'join-invalid', path: '/join/invite-invalid-token', label: '邀请无效态' },
  ];
  if (seed.cabinet) pages.push({ id: 'cabinet', path: `/cabinets/${seed.cabinet.id}`, label: '柜体场景' });
  if (seed.inventoryItem) pages.push({ id: 'item', path: `/items/${seed.inventoryItem.id}`, label: '物品详情' });
  if (seed.favoriteItem) pages.push({ id: 'add-edit', path: `/add?edit=${seed.favoriteItem.id}`, label: '编辑物品' });
  return pages;
}

/** 弹层/视图状态：Add 全步骤、Item、Family、Scan、Admin 等。 */
function makeOverlays(seed) {
  const list = [];
  // Add 入口/手动表单/位置 sheet
  list.push({ id: 'add-manual-form', label: '添加-手动表单', path: '/add', trigger: '[data-testid="add-manual-entry"]', waitFor: '[data-testid="add-form"]' });
  list.push({ id: 'add-location-sheet', label: '添加-位置选择 Sheet', path: '/add', setup: 'manual', trigger: '[data-testid="add-location"]', waitFor: '[data-testid="sheet-dialog"]' });
  list.push({ id: 'add-album', label: '添加-相册入口态', path: '/add', trigger: '[data-testid="add-camera-entry"], [data-testid="add-album-entry"]', waitFor: null });
  // 物品详情：库存/编辑/删除/状态
  if (seed.inventoryItem) {
    list.push({ id: 'item-take-sheet', label: '物品-取用 Sheet', path: `/items/${seed.inventoryItem.id}`, trigger: '[data-testid="inventory-action-take"]', waitFor: '[data-testid="inventory-take-amount"]' });
    list.push({ id: 'item-restock-sheet', label: '物品-补货 Sheet', path: `/items/${seed.inventoryItem.id}`, trigger: '[data-testid="inventory-action-restock"]', waitFor: '[data-testid="inventory-restock-amount"]' });
    list.push({ id: 'item-adjust-sheet', label: '物品-盘点 Sheet', path: `/items/${seed.inventoryItem.id}`, trigger: '[data-testid="inventory-action-adjust"]', waitFor: '[data-testid="inventory-adjust"]' });
    list.push({ id: 'item-edit-sheet', label: '物品-编辑入口', path: `/items/${seed.inventoryItem.id}`, trigger: '[data-testid="item-action-edit-dock"]', waitFor: null });
  }
  // 待归位移动 Sheet
  list.push({ id: 'inbox-move-sheet', label: '待归位-移动 Sheet', path: '/inbox', trigger: '[data-testid^="inbox-move-"]', waitFor: '[data-testid="inbox-move-sheet"]' });
  // 扫码手动 sheet
  list.push({ id: 'scan-manual-sheet', label: '扫码-手动条码 Sheet', path: '/scan', trigger: '[data-testid="scan-manual-open"]', waitFor: '[data-testid="scan-manual-sheet"]' });
  // 家庭：成员 Sheet / 邀请 Sheet（首页只保留成员管理卡与邀请主操作）
  list.push({ id: 'family-invite-sheet', label: '家庭-邀请 Sheet', path: '/family', trigger: '[data-testid="family-invite-primary"]', waitFor: '[data-testid="family-invite-sheet"]' });
  list.push({ id: 'family-member-sheet', label: '家庭-成员 Sheet', path: '/family', trigger: '[data-testid="family-members"] [data-testid^="family-member-"]', waitFor: '[data-testid="family-member-sheet"]' });
  // 家庭设置：默认选中「账号与安全」选项卡，验证家庭归属（转移所有权）Sheet
  list.push({ id: 'family-transfer-sheet', label: '家庭设置-所有权转移 Sheet', path: '/family/settings?tab=security', trigger: '[data-testid="family-transfer-ownership"]', waitFor: '[data-testid="family-transfer-sheet"]' });
  // 账号页：改密 / 恢复码轮换 / 添加 Passkey Sheet（账号安全唯一位置）
  list.push({ id: 'account-password-sheet', label: '账号-改密 Sheet', path: '/account', trigger: '[data-testid="account-password-action"]', waitFor: '[data-testid="family-password-sheet"]' });
  list.push({ id: 'account-recovery-sheet', label: '账号-恢复码轮换 Sheet', path: '/account', trigger: '[data-testid="account-recovery-action"]', waitFor: '[data-testid="family-recovery-sheet"]' });
  list.push({ id: 'account-add-passkey-sheet', label: '账号-添加 Passkey Sheet', path: '/account', trigger: '[data-testid="account-add-passkey"]', waitFor: '[data-testid="account-add-passkey-sheet"]' });
  // 管理台视图（侧栏导航；页面切换后等待视图根）
  for (const tab of ['members', 'models', 'ops-center', 'audit', 'storage']) {
    list.push({ id: `admin-view-${tab}`, label: `管理台-${tab}`, path: '/admin', trigger: `[data-testid="admin-nav-${tab}"]`, waitFor: `[data-testid="admin-view-${tab}"]` });
  }
  list.push({ id: 'admin-command-palette', label: '管理台-⌘K 命令面板', path: '/admin', keyboard: 'Control+k', waitFor: '[data-testid="admin-command-palette"]' });
  list.push({ id: 'admin-shortcuts', label: '管理台-? 快捷键帮助', path: '/admin', keyboard: '?', waitFor: '[data-testid="admin-shortcuts"]' });
  // 找物 AI 模式
  list.push({ id: 'find-ai-mode', label: '找物-AI 模式', path: '/find', setup: 'find-ai', trigger: '[data-testid="find-mode-ai"]', waitFor: '[data-testid="find-ai-card"], [data-testid="find-ai-error"]' });
  return list;
}

async function setupOverlay(page, overlay, seed) {
  if (overlay.setup === 'manual') {
    await page.getByTestId('add-manual-entry').click().catch(() => undefined);
    await page.waitForSelector('[data-testid="add-form"]', { timeout: 10_000 }).catch(() => undefined);
  }
  if (overlay.setup === 'find-ai') {
    await page.getByTestId('find-mode-ai').click().catch(() => undefined);
    const input = page.locator('[data-testid="find-search"] input, input[aria-label="搜索"]').first();
    if ((await input.count()) > 0) {
      await input.fill(`我的${seed.inventoryItem?.name ?? '物品'}放在哪里？`);
      await page.keyboard.press('Enter');
      await page.waitForTimeout(4000);
    }
  }
}

async function main() {
  await mkdir(OUT_ROOT, { recursive: true });
  const browser = await launchIsolatedBrowser();
  const devices = [];
  let seed = null;
  try {
    for (const deviceKey of DEVICE_KEYS) {
      const profile = DEVICE_MATRIX[deviceKey];
      const context = await browser.newContext(canonicalContext(deviceKey));
      const page = await context.newPage();
      page.setDefaultTimeout(20_000);
      const consoleErrors = [];
      page.on('console', (message) => {
        if (message.type() === 'error') consoleErrors.push(message.text().slice(0, 300));
      });
      const { cookieHeader } = await loginAndCollect(context, page);
      if (seed === null) seed = await collectSeed(context, cookieHeader);
      const pages = makePages(seed);
      const deviceShots = { device: deviceKey, width: profile.viewport.width, height: profile.viewport.height, pages: [], consoleErrors };
      for (const pageDef of pages) {
        await page.goto(`${BASE}${pageDef.path}`, { waitUntil: 'domcontentloaded', timeout: 30_000 });
        await page.waitForSelector('[data-testid], .screen, main', { timeout: 20_000 }).catch(() => undefined);
        await page.waitForTimeout(500);
        deviceShots.pages.push(pageDef.id);
        await snap(page, deviceKey, `${pageDef.id}-first`, `${pageDef.label} 首屏`, { saveMetrics: true });
        if (deviceKey === 'iphone') await captureScrollStates(page, deviceKey, pageDef.id, pageDef.label);
      }
      // 弹层/视图
      for (const overlay of makeOverlays(seed)) {
        await page.goto(`${BASE}${overlay.path}`, { waitUntil: 'domcontentloaded', timeout: 30_000 });
        await page.waitForTimeout(500);
        await setupOverlay(page, overlay, seed);
        if (overlay.keyboard) {
          await page.keyboard.press(overlay.keyboard);
          await page.waitForSelector(overlay.waitFor, { timeout: 10_000 }).catch(() => undefined);
          await page.waitForTimeout(250);
          await snap(page, deviceKey, overlay.id, overlay.label, { saveMetrics: true });
          await page.keyboard.press('Escape').catch(() => undefined);
        } else if (overlay.trigger) {
          await captureOverlay(page, deviceKey, overlay);
        }
      }
      devices.push(deviceShots);
      await context.close();
    }
    // 匿名登录页（登出/首次进入态）：独立无会话上下文，不写数据。
    const anonymousContext = await browser.newContext(canonicalContext('iphone'));
    const anonymousPage = await anonymousContext.newPage();
    anonymousPage.setDefaultTimeout(20_000);
    await anonymousPage.goto(`${BASE}/onboarding`, { waitUntil: 'domcontentloaded', timeout: 30_000 });
    // 登录页以密码表单为主路径：匿名访问直接渲染登录表单（不再有「使用密码登录」入口）。
    await anonymousPage.waitForSelector('[data-testid="onboarding-screen"]', { timeout: 20_000 }).catch(() => undefined);
    await anonymousPage.waitForTimeout(500);
    await snap(anonymousPage, 'anonymous', 'onboarding-first', '登录/引导 首屏', { saveMetrics: true });
    await anonymousPage.waitForSelector('#auth-login-id', { timeout: 10_000 }).catch(() => undefined);
    await snap(anonymousPage, 'anonymous', 'onboarding-password', '登录-密码表单', { saveMetrics: true });
    await anonymousContext.close();
  } finally {
    await browser.close();
  }
  const indexDocument = {
    generatedAt: new Date().toISOString(),
    baseUrl: BASE,
    screenshots: index.length,
    devices,
    entries: index,
  };
  await writeFile(INDEX_PATH, `${JSON.stringify(indexDocument, null, 2)}\n`, 'utf8');
  const total = index.filter((entry) => entry.screenshot).length;
  console.log(`[ui-full-audit] 页面/状态截图 ${total} 张；索引 ${path.relative(REPO_ROOT, INDEX_PATH)}`);
  if (total < 120) {
    console.error(`[ui-full-audit] 截图不足 120（实际 ${total}），请检查页面/弹层触发`);
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error(`[ui-full-audit] 失败：${error?.stack ?? error}`);
  process.exitCode = 1;
});
