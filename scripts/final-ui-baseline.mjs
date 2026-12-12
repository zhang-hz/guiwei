/**
 * 最终 UI 验收测量基线（task-225，先做基线不写最终结论）。
 *
 * 在 run-real-flows 的真实 dev 环境后串联：--final-baseline。
 * 采集 iPhone/iPad/PC App/后台的 body 字号、字号种类、<10px、button/caption role 多值；
 * 顺带回归物品 Dialog 单滚动/状态区/控件、客户端步进器/颜色选择器。
 * 不改产品代码；截图/JSON 写 docs/progress/。
 */

import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { launchIsolatedBrowser } from '../apps/web/scripts/isolated-browser.mjs';
import { canonicalContext } from '../tests/e2e/device-matrix.mjs';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BASE = (process.env.GUIWEI_AUDIT_BASE_URL ?? 'http://127.0.0.1:5207').replace(/\/+$/u, '');
const LOGIN_ID = process.env.GUIWEI_E2E_LOGIN_ID;
const PASSWORD = process.env.GUIWEI_E2E_PASSWORD;
const OUT_DIR = path.join(REPO_ROOT, 'docs/progress/shots/final-ui-verification/final');
const EVIDENCE_PATH = path.join(REPO_ROOT, 'docs/progress/final-ui-verification.json');

const SCOPES = [
  ['iphone', 'iPhone 390×844', 'client'],
  ['ipad-portrait', 'iPad 834×1194', 'client'],
  ['pc', 'PC App 1440×900', 'client'],
  ['admin', '后台 1440×900', 'admin'],
];

async function login(context, page) {
  const response = await fetch(`${BASE}/api/v1/auth/login/password`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ loginId: LOGIN_ID, password: PASSWORD }) });
  if (response.status !== 200) throw new Error(`登录失败 HTTP ${response.status}`);
  const cookie = (response.headers.getSetCookie?.() ?? []).find((entry) => entry.startsWith('__Host-guiwei_sid='));
  if (!cookie) throw new Error('缺少会话 Cookie');
  const cookieHeader = cookie.split(';')[0];
  await context.setExtraHTTPHeaders({ cookie: cookieHeader });
  await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded', timeout: 30_000 });
  await page.waitForSelector('[data-testid="home-screen"]', { timeout: 30_000 });
  return cookieHeader;
}

async function api(cookieHeader, urlPath) {
  const response = await fetch(`${BASE}/api/v1${urlPath}`, { headers: { cookie: cookieHeader } });
  if (response.status !== 200) return null;
  return response.json().catch(() => null);
}

async function collectTypography(page) {
  return page.evaluate(() => {
    const visible = (el) => {
      const s = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      return s.display !== 'none' && s.visibility !== 'hidden' && r.width > 0 && r.height > 0;
    };
    const sizes = new Map();
    const under10Nodes = [];
    const roleSizes = { button: new Set(), caption: new Set(), heading: new Set(), body: new Set(), label: new Set() };
    let under10 = 0; let truncated = 0;
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, { acceptNode: (node) => node.nodeValue?.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT });
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const el = node.parentElement;
      if (!el || !visible(el) || el.closest('script,style,noscript')) continue;
      const size = Number.parseFloat(getComputedStyle(el).fontSize);
      sizes.set(size, (sizes.get(size) ?? 0) + 1);
      if (size < 10) under10 += 1;
      if (size < 10) under10Nodes.push({ tag: el.tagName, className: typeof el.className === 'string' ? el.className : '', text: (node.nodeValue ?? '').trim().slice(0, 40), size });
      if (el.scrollWidth > el.clientWidth + 1) truncated += 1;
      const role = /^h[1-6]$/u.test(el.tagName.toLowerCase()) ? 'heading' : el.closest('button') ? 'button' : el.closest('label') ? 'label' : /caption|hint|subtitle/u.test(el.className) ? 'caption' : 'body';
      roleSizes[role]?.add(size);
    }
    const controls = [...document.querySelectorAll('button,a[href],input,select,textarea')].filter(visible);
    return {
      bodyFont: Number.parseFloat(getComputedStyle(document.body).fontSize),
      rootFont: (() => {
        const root = document.querySelector('.adm-console, .app--desktop, .app');
        return root ? Number.parseFloat(getComputedStyle(root).fontSize) : null;
      })(),
      roleFonts: (() => {
        const measure = (selector) => {
          const element = [...document.querySelectorAll(selector)].find(visible);
          return element ? Number.parseFloat(getComputedStyle(element).fontSize) : null;
        };
        return {
          pageTitle: measure('.page-head__title, .adm-header__title'),
          dialogTitle: measure('[role="dialog"] h2, .desk-dialog__title'),
          sectionTitle: measure('h2, h3'),
          paragraph: measure('p'),
          fieldLabel: measure('label, .form-label'),
          tableHead: measure('th, .adm-table__row--head'),
        };
      })(),
      sizes: Object.fromEntries([...sizes.entries()].sort((a, b) => a[0] - b[0])),
      under10,
      under10Nodes: under10Nodes.slice(0, 40),
      truncated,
      controls: controls.length,
      controlsUnder44: controls.filter((el) => { const r = el.getBoundingClientRect(); return r.width < 44 || r.height < 44; }).length,
      roleSizes: Object.fromEntries(Object.entries(roleSizes).map(([role, set]) => [role, [...set].sort((a, b) => a - b)])),
      horizontalOverflow: Math.max(0, document.documentElement.scrollWidth - innerWidth),
    };
  });
}

async function samplePage(page, cookieHeader) {
  const items = await api(cookieHeader, '/items?limit=1');
  const itemId = items?.items?.[0]?.id ?? null;
  const pages = [
    ['home', '/'],
    ['add', '/add'],
    ['add-edit', itemId ? `/add?edit=${itemId}` : '/add'],
    ['item', itemId ? `/items/${itemId}` : '/spaces'],
  ];
  const result = [];
  for (const [id, route] of pages) {
    await page.goto(`${BASE}${route}`, { waitUntil: 'domcontentloaded', timeout: 30_000 }).catch(() => undefined);
    await page.waitForTimeout(700);
    result.push({ id, route, ...(await collectTypography(page)) });
  }
  return { pages: result, itemId };
}

async function adminDialogCheck(page) {
  await page.goto(`${BASE}/manage`, { waitUntil: 'domcontentloaded', timeout: 30_000 });
  await page.waitForSelector('[data-testid="admin-console"]', { timeout: 30_000 });
  await page.locator('[data-testid="admin-nav-items"]').click();
  await page.waitForSelector('[data-testid="admin-view-items"]', { timeout: 20_000 });
  const row = page.locator('[data-row-id]').first();
  await row.waitFor({ state: 'visible', timeout: 20_000 });
  await row.click();
  await page.keyboard.press('e');
  let dialogOpened = true;
  try {
    await page.waitForSelector('[data-testid="admin-item-editor-fields"]', { timeout: 10_000 });
  } catch {
    dialogOpened = false;
  }
  await page.waitForTimeout(400);
  if (!dialogOpened) {
    return { dialog: false, reason: 'row click + E 未打开 ItemEditorDialog', url: page.url() };
  }
  await page.waitForTimeout(500);
  const metrics = await page.evaluate(() => {
    const visible = (el) => { const s = getComputedStyle(el); const r = el.getBoundingClientRect(); return s.display !== 'none' && s.visibility !== 'hidden' && r.width > 0 && r.height > 0; };
    const dialogs = [...document.querySelectorAll('[role="dialog"]')].filter(visible);
    const dialog = dialogs.at(-1) ?? null;
    const scrollables = dialog ? [...dialog.querySelectorAll('*')].filter((el) => visible(el) && ['auto', 'scroll'].includes(getComputedStyle(el).overflowY) && el.scrollHeight > el.clientHeight + 1) : [];
    return {
      dialog: Boolean(dialog),
      scrollableCount: scrollables.length,
      scrollableClasses: scrollables.map((el) => el.className).slice(0, 5),
      statusFields: dialog?.querySelectorAll('[data-testid^="admin-item-editor-status"]').length ?? 0,
      colorPicker: Boolean(dialog?.querySelector('[data-testid="admin-item-editor-color"]')),
      horizontalOverflow: dialog ? Math.max(0, dialog.scrollWidth - dialog.clientWidth) : null,
      controls: dialog?.querySelectorAll('button,input,select,textarea').length ?? 0,
      text: (dialog?.innerText ?? '').slice(0, 500),
    };
  });
  await page.screenshot({ path: path.join(OUT_DIR, 'admin-item-dialog.png'), fullPage: false });
  await page.keyboard.press('Escape').catch(() => undefined);
  await page.waitForTimeout(300);
  let editorDialog = false;
  try {
    await page.goto(`${BASE}/manage`, { waitUntil: 'domcontentloaded', timeout: 30_000 });
    await page.waitForSelector('[data-testid="admin-console"]', { timeout: 20_000 });
    await page.locator('[data-testid="admin-nav-items"]').click();
    await page.waitForSelector('[data-testid="admin-view-items"]', { timeout: 20_000 });
    const editorRow = page.locator('[data-row-id]').first();
    await editorRow.waitFor({ state: 'visible', timeout: 20_000 });
    await editorRow.dblclick();
    await page.waitForSelector('[data-testid="admin-item-editor-fields"]', { timeout: 10_000 });
    editorDialog = true;
    await page.screenshot({ path: path.join(OUT_DIR, 'admin-item-editor-dialog.png'), fullPage: false });
    await page.keyboard.press('Escape').catch(() => undefined);
  } catch {
    editorDialog = false;
  }
  return { ...metrics, independentEditorDialog: editorDialog };
}

async function clientControlsCheck(page, cookieHeader) {
  const items = await api(cookieHeader, '/items?limit=1');
  const itemId = items?.items?.[0]?.id ?? null;
  await page.goto(`${BASE}/add`, { waitUntil: 'domcontentloaded', timeout: 30_000 });
  await page.getByTestId('add-manual-entry').click();
  await page.waitForSelector('[data-testid="add-form"]', { timeout: 20_000 });
  const quantity = page.locator('[data-testid="add-quantity-stepper-control"] input');
  const before = await quantity.inputValue();
  await page.locator('[data-testid="add-quantity-stepper-control-increment"]').click({ timeout: 5_000 });
  await page.waitForTimeout(200);
  const after = await quantity.inputValue();
  await page.screenshot({ path: path.join(OUT_DIR, 'client-stepper.png') });
  let color = null;
  if (itemId) {
    await page.goto(`${BASE}/add?edit=${itemId}`, { waitUntil: 'domcontentloaded', timeout: 30_000 });
    await page.waitForTimeout(800);
    const picker = page.locator('[data-testid="add-item-color"]');
    if ((await picker.count()) > 0) {
      const options = picker.locator('[data-testid^="add-item-color-option-"]');
      const optionCount = await options.count();
      if (optionCount > 0) await options.first().click().catch(() => undefined);
      await page.waitForTimeout(250);
      color = {
        optionCount,
        value: await picker.getAttribute('data-value'),
        specs: await page.locator('[data-testid^="add-spec-"]').count(),
        sizes: await page.locator('[data-testid^="add-size"]').count(),
        packaging: await page.locator('[data-testid^="add-packaging"]').count(),
      };
      await page.screenshot({ path: path.join(OUT_DIR, 'client-color-picker.png') });
    } else {
      color = { optionCount: 0, value: null };
    }
  }
  return { stepper: { before, after }, color };
}

async function main() {
  if (!LOGIN_ID || !PASSWORD) throw new Error('缺少测试账号凭据');
  await mkdir(OUT_DIR, { recursive: true });
  const evidence = { startedAt: new Date().toISOString(), baseUrl: BASE, scopes: {}, regressions: {}, errors: [] };
  let browser = null;
  try {
    browser = await launchIsolatedBrowser();
    for (const [scope, label, kind] of SCOPES) {
      const context = await browser.newContext(canonicalContext(kind === 'admin' ? 'pc' : scope));
      const page = await context.newPage();
      page.setDefaultTimeout(20_000);
      const cookieHeader = await login(context, page);
      if (kind === 'admin') {
        await page.goto(`${BASE}/manage`, { waitUntil: 'domcontentloaded', timeout: 30_000 });
        await page.waitForSelector('[data-testid="admin-console"]', { timeout: 30_000 });
        const typography = await collectTypography(page);
        const dialog = await adminDialogCheck(page);
        evidence.scopes[scope] = { label, kind, pages: [{ id: 'manage', ...typography }], dialog };
      } else {
        const sample = await samplePage(page, cookieHeader);
        const bodyModes = sample.pages.map((entry) => entry.bodyFont);
        const mode = bodyModes.sort((a, b) => bodyModes.filter((v) => v === b).length - bodyModes.filter((v) => v === a).length)[0] ?? null;
        const allSizes = new Set(sample.pages.flatMap((entry) => Object.keys(entry.sizes).map(Number)));
        const sizeCounts = {};
        for (const entry of sample.pages) for (const [size, count] of Object.entries(entry.sizes)) sizeCounts[size] = (sizeCounts[size] ?? 0) + count;
        const textMode = Object.entries(sizeCounts).sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
        evidence.scopes[scope] = {
          label,
          kind,
          bodyFonts: sample.pages.map((entry) => ({ page: entry.id, bodyFont: entry.bodyFont })),
          rootFonts: sample.pages.map((entry) => ({ page: entry.id, rootFont: entry.rootFont })),
          roleFontsByPage: sample.pages.map((entry) => ({ page: entry.id, roleFonts: entry.roleFonts })),
          under10Nodes: sample.pages.flatMap((entry) => entry.under10Nodes ?? []),
          bodyMode: mode,
          textSizeCounts: sizeCounts,
          textMode: Number(textMode),
          fontKinds: [...allSizes].sort((a, b) => a - b),
          under10: sample.pages.reduce((sum, entry) => sum + entry.under10, 0),
          truncated: sample.pages.reduce((sum, entry) => sum + entry.truncated, 0),
          roleSizes: sample.pages[0]?.roleSizes ?? {},
          horizontalOverflow: sample.pages.reduce((max, entry) => Math.max(max, entry.horizontalOverflow), 0),
        };
        if (scope === 'iphone') evidence.regressions.client = await clientControlsCheck(page, cookieHeader);
      }
      await page.screenshot({ path: path.join(OUT_DIR, `${scope}-baseline.png`), fullPage: false });
      await context.close();
    }
  } catch (error) {
    evidence.errors.push(String(error?.stack ?? error));
  } finally {
    await browser?.close().catch(() => undefined);
  }
  evidence.finishedAt = new Date().toISOString();
  await writeFile(EVIDENCE_PATH, `${JSON.stringify(evidence, null, 2)}\n`, 'utf8');
  const scopes = Object.keys(evidence.scopes);
  console.log(`[final-baseline] scopes=${scopes.length}；iphoneBodyMode=${evidence.scopes.iphone?.bodyMode}；ipad=${evidence.scopes['ipad-portrait']?.bodyMode}；pc=${evidence.scopes.pc?.bodyMode}；admin=${evidence.scopes.admin?.dialog?.colorPicker}；errors=${evidence.errors.length}`);
  if (evidence.errors.length > 0) process.exitCode = 1;
}

main().catch((error) => {
  console.error(`[final-baseline] 失败：${error?.stack ?? error}`);
  process.exitCode = 1;
});
