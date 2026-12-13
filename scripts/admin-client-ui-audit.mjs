/**
 * 后台管理 + 客户端逐页/逐按钮/弹层深度截图审计（task-204）。
 *
 * 环境：由 run-real-flows 的真实 API/账号/数据启动后串联执行；只用隔离浏览器（单实例）。
 * 输出：docs/progress/shots/admin-client-audit/**、docs/progress/admin-client-audit-index.json。
 * 不写业务数据、不访问生产；点击动作跳过删除/清空/退出等破坏性按钮。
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
const OUT_ROOT = path.join(REPO_ROOT, 'docs/progress/shots/admin-client-audit');
const INDEX_PATH = path.join(REPO_ROOT, 'docs/progress/admin-client-audit-index.json');
const MODEL_EVIDENCE_PATH = path.join(REPO_ROOT, 'docs/progress/admin-client-audit-model-error.json');
const ADMIN_VIEWS = [
  ['overview', '总览'], ['items', '物品'], ['low-stock', '低库存'], ['cabinets', '柜子'],
  ['containers', '收纳盒'], ['catalog', '商品目录'], ['models', '模型工作室'], ['exchange', '导入导出'],
  ['members', '成员'], ['ops-center', '运维中心'], ['jobs', '任务'], ['audit', '审计'], ['storage', '存储'],
  ['settings', '工作区设置'],
];
const CLIENT_PAGES = [
  ['home', '/', '首页'], ['spaces', '/spaces', '空间'], ['rooms', '/rooms', '房间'],
  ['new-cabinet', '/new-cabinet', '新建柜子'], ['add', '/add', '添加物品'], ['add-edit', null, '编辑物品'],
  ['item', null, '物品详情'], ['cabinet', null, '柜体'], ['find', '/find', '找物'], ['scan', '/scan', '扫码'],
  ['notifications', '/notifications', '提醒'], ['inbox', '/inbox', '待归位'], ['trash', '/trash', '回收站'],
  ['models', '/models', '模型库'], ['import', '/import', '模型生成工作室'], ['family', '/family', '家庭'],
  ['family-settings', '/family/settings', '家庭设置'], ['account', '/account', '我的账号'], ['install', '/install', '安装'],
  ['join-invalid', '/join/invalid-token', '邀请无效'], ['onboarding', '/onboarding', '登录/引导'],
];

let sequence = 0;
const index = [];
const networkLog = [];
let modelEvidence = { issueId: '01M76YPCSB0006YAPMS9MFYR00', attempts: [] };

const skipClick = /删除|清空|退出|注销|撤销|恢复|彻底|移除|重启|停用|重置|恢复默认|导入|覆盖|禁用/u;

async function snapshot(page, area, id, label, scroll, extra = {}) {
  sequence += 1;
  const dir = path.join(OUT_ROOT, area);
  await mkdir(dir, { recursive: true });
  const file = path.join(dir, `${String(sequence).padStart(3, '0')}-${id}.png`);
  await page.screenshot({ path: file, fullPage: false });
  const metrics = await collectMetrics(page, area);
  index.push({ id, label, area, scroll, url: page.url(), screenshot: path.relative(REPO_ROOT, file).replace(/\\/gu, '/'), metrics, ...extra });
}

async function collectMetrics(page, area) {
  return page.evaluate((scope) => {
    const visible = (el) => {
      const s = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      return s.display !== 'none' && s.visibility !== 'hidden' && r.width > 0 && r.height > 0;
    };
    const sample = (selector, limit = 8) => [...document.querySelectorAll(selector)].filter(visible).slice(0, limit).map((el) => {
      const s = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      return { text: (el.getAttribute('aria-label') ?? el.textContent ?? '').trim().slice(0, 40), fontSize: parseFloat(s.fontSize), lineHeight: parseFloat(s.lineHeight) || null, fontWeight: s.fontWeight, width: Math.round(r.width), height: Math.round(r.height) };
    });
    const scroller = document.querySelector('[data-scroll-root], [data-admin-scroll], .adm-main') ?? document.scrollingElement;
    const panel = document.querySelector('.adm-inspector, [class*="inspector"]');
    const panelRect = panel && visible(panel) ? panel.getBoundingClientRect() : null;
    const mainRect = document.querySelector('.adm-main, main')?.getBoundingClientRect() ?? null;
    const controls = [...document.querySelectorAll('main button, main a, main input, .adm-content button, .adm-content a')].filter(visible);
    const small = controls.filter((el) => { const r = el.getBoundingClientRect(); return r.width < 44 || r.height < 44; }).slice(0, 30).map((el) => {
      const r = el.getBoundingClientRect();
      return { text: (el.getAttribute('aria-label') ?? el.textContent ?? '').trim().slice(0, 30), width: Math.round(r.width), height: Math.round(r.height) };
    });
    const truncated = [...document.querySelectorAll('h1,h2,h3,p,span,td,th,button,label')].filter((el) => visible(el) && el.scrollWidth > el.clientWidth + 1).slice(0, 20).map((el) => ({ text: (el.textContent ?? '').trim().slice(0, 40), clientWidth: el.clientWidth, scrollWidth: el.scrollWidth }));
    return {
      scope,
      title: document.querySelector('h1')?.textContent?.trim().slice(0, 80) ?? null,
      headings: sample('h1,h2,h3', 12),
      body: sample('p,td,th,.adm-caption', 12),
      controls: sample('button,input,label', 12),
      documentHeight: document.documentElement.scrollHeight,
      contentHeight: scroller?.scrollHeight ?? null,
      scrollTop: scroller?.scrollTop ?? window.scrollY,
      viewport: { width: innerWidth, height: innerHeight, dpr: devicePixelRatio },
      horizontalOverflow: Math.max(0, document.documentElement.scrollWidth - innerWidth),
      mainWidth: mainRect ? Math.round(mainRect.width) : null,
      inspectorWidth: panelRect ? Math.round(panelRect.width) : null,
      inspectorUtilization: panelRect && mainRect ? Number((panelRect.width / mainRect.width).toFixed(3)) : null,
      smallControls: small,
      truncated,
      blankBelowContent: scroller ? Math.max(0, Math.round(((scroller.clientHeight - scroller.scrollHeight) / scroller.clientHeight) * 100)) : null,
    };
  }, area);
}

async function login(page, context) {
  const response = await fetch(`${BASE}/api/v1/auth/login/password`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ loginId: LOGIN_ID, password: PASSWORD }) });
  if (response.status !== 200) throw new Error(`登录失败 HTTP ${response.status}`);
  const cookie = (response.headers.getSetCookie?.() ?? []).find((entry) => entry.startsWith('__Host-guiwei_sid='));
  if (!cookie) throw new Error('缺少会话 Cookie');
  const value = cookie.split(';')[0];
  await context.setExtraHTTPHeaders({ cookie: value });
  await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded', timeout: 30_000 });
  await page.waitForSelector('[data-testid="home-screen"]', { timeout: 30_000 });
  return value;
}

async function getApi(cookieHeader, urlPath) {
  const response = await fetch(`${BASE}/api/v1${urlPath}`, { headers: { cookie: cookieHeader } });
  if (response.status !== 200) return null;
  return response.json().catch(() => null);
}

async function scrollShots(page, area, id, label) {
  for (const percent of [0, 50, 100]) {
    await page.evaluate((p) => {
      const el = document.querySelector('[data-scroll-root], [data-admin-scroll], .adm-main') ?? document.scrollingElement;
      if (el) el.scrollTop = Math.round((Math.max(0, el.scrollHeight - el.clientHeight) * p) / 100);
    }, percent);
    await page.waitForTimeout(220);
    await snapshot(page, area, `${id}-scroll-${percent}`, `${label} @${percent}%`, percent);
  }
}

async function clickCandidates(page, area, id, label, limit = 6) {
  const controls = page.locator('main button:visible, main a[href]:visible, main tbody tr:visible, .adm-content tr:visible, .adm-content [role="button"]:visible');
  const count = Math.min(await controls.count(), limit);
  for (let i = 0; i < count; i += 1) {
    const control = controls.nth(i);
    const text = ((await control.innerText().catch(() => '')) ?? '').replace(/\s+/gu, ' ').trim().slice(0, 40);
    if (!text || skipClick.test(text)) { index.push({ id: `${id}-click-${i + 1}`, label: `${label} 点击跳过`, area, screenshot: null, skipped: `破坏性/无文本：${text}` }); continue; }
    try {
      await control.click({ timeout: 3000 });
      await page.waitForTimeout(450);
      await snapshot(page, area, `${id}-click-${i + 1}`, `${label} 点击「${text}」`, 0, { clicked: text });
      await page.keyboard.press('Escape').catch(() => undefined);
      await page.waitForTimeout(150);
    } catch (error) {
      index.push({ id: `${id}-click-${i + 1}`, label: `${label} 点击「${text}」失败`, area, url: page.url(), screenshot: null, error: String(error?.message ?? error).slice(0, 300) });
    }
  }
}

async function adminAudit(browser) {
  const context = await browser.newContext(canonicalContext('pc'));
  const page = await context.newPage();
  page.setDefaultTimeout(20_000);
  page.on('response', async (response) => {
    if (!response.url().includes('/api/')) return;
    if (!/model|\/import|\/jobs/u.test(response.url())) return;
    networkLog.push({ url: response.url(), status: response.status(), method: response.request().method(), at: Date.now() });
  });
  await login(page, context);
  await page.goto(`${BASE}/admin`, { waitUntil: 'domcontentloaded', timeout: 30_000 });
  await page.waitForSelector('[data-testid="admin-console"]', { timeout: 30_000 });
  for (const [viewId, title] of ADMIN_VIEWS) {
    await page.locator(`[data-testid="admin-nav-${viewId}"]`).click().catch(() => undefined);
    await page.waitForTimeout(600);
    await scrollShots(page, 'admin', `admin-${viewId}`, `管理台-${title}`);
    await clickCandidates(page, 'admin', `admin-${viewId}`, `管理台-${title}`, 6);
  }
  // 命令面板 / 密度切换
  await page.locator('[data-testid="admin-command-open"]').click().catch(() => undefined);
  await page.waitForTimeout(400);
  await snapshot(page, 'admin', 'admin-command-palette', '管理台-命令面板', 0);
  const commandInput = page.locator('[data-testid="admin-command-input"]');
  if ((await commandInput.count()) > 0) {
    await commandInput.fill('模型');
    await page.waitForTimeout(300);
    await snapshot(page, 'admin', 'admin-command-filter-model', '管理台-命令面板过滤「模型」', 0);
  }
  await page.keyboard.press('Escape').catch(() => undefined);
  const density = page.locator('[data-testid="admin-density"]');
  if ((await density.count()) > 0) {
    for (const option of ['compact', 'comfortable', 'standard']) {
      await density.click().catch(() => undefined);
      await page.waitForTimeout(350);
      const item = page.locator(`[data-testid="admin-density-${option}"]`);
      if ((await item.count()) > 0) await item.click().catch(() => undefined);
      await page.waitForTimeout(300);
      await snapshot(page, 'admin', `admin-density-${option}`, `管理台-密度 ${option}`, 0, { density: option });
    }
  }
  // 模型详情：复现问题编号
  await page.locator('[data-testid="admin-nav-models"]').click().catch(() => undefined);
  await page.waitForTimeout(700);
  const modelEntries = page.locator('[data-testid^="admin-model-detail-"]');
  modelEvidence.attempts.push({ step: 'models view', entries: await modelEntries.count(), network: networkLog.slice(-20) });
  if ((await modelEntries.count()) > 0) {
    await modelEntries.first().click().catch(() => undefined);
    await page.waitForTimeout(1200);
    const failed = page.locator('[data-testid="admin-model-detail-error"], :text("模型详情加载失败")');
    const hasError = (await failed.count()) > 0;
    await snapshot(page, 'admin', hasError ? 'admin-model-detail-error' : 'admin-model-detail', hasError ? '模型详情加载失败' : '模型详情', 0, { modelIssue: '01M76YPCSB0006YAPMS9MFYR00', hasError });
    modelEvidence.attempts.push({ step: 'open detail', hasError, network: networkLog.slice(-20) });
    const body = await page.locator('body').innerText().catch(() => '');
    modelEvidence.lastBody = body.slice(0, 2000);
    await page.keyboard.press('Escape').catch(() => undefined);
  } else {
    await snapshot(page, 'admin', 'admin-models-empty', '模型工作室-无条目', 0);
    modelEvidence.attempts.push({ step: 'no model entries', body: (await page.locator('body').innerText().catch(() => '')).slice(0, 1000) });
  }
  await context.close();
}

async function clientAudit(browser) {
  const context = await browser.newContext(canonicalContext('iphone'));
  const page = await context.newPage();
  page.setDefaultTimeout(20_000);
  const cookieHeader = await login(page, context);
  const items = await getApi(cookieHeader, '/items?limit=20');
  const itemId = items?.items?.[0]?.id ?? null;
  const cabinets = await getApi(cookieHeader, '/cabinets?limit=5');
  const cabinetId = Array.isArray(cabinets) ? cabinets[0]?.id : cabinets?.items?.[0]?.id ?? cabinets?.cabinets?.[0]?.id ?? null;
  for (const [id, route, label] of CLIENT_PAGES) {
    const pathName = id === 'item' ? (itemId ? `/items/${itemId}` : '/spaces') : id === 'cabinet' ? (cabinetId ? `/cabinets/${cabinetId}` : '/spaces') : id === 'add-edit' ? (itemId ? `/add?edit=${itemId}` : '/add') : route;
    await page.goto(`${BASE}${pathName}`, { waitUntil: 'domcontentloaded', timeout: 30_000 }).catch(() => undefined);
    await page.waitForTimeout(700);
    await scrollShots(page, 'client', `client-${id}`, `客户端-${label}`);
    await clickCandidates(page, 'client', `client-${id}`, `客户端-${label}`, 4);
  }
  // 客户端模型生成工作室：捕获网络与错误
  await page.goto(`${BASE}/import`, { waitUntil: 'domcontentloaded', timeout: 30_000 }).catch(() => undefined);
  await page.waitForTimeout(1000);
  await snapshot(page, 'client', 'client-import-state', '客户端-模型生成工作室状态', 0, { modelIssue: '01M76YPCSB0006YAPMS9MFYR00' });
  await context.close();
}

async function main() {
  await mkdir(OUT_ROOT, { recursive: true });
  const browser = await launchIsolatedBrowser();
  try {
    await adminAudit(browser);
    await clientAudit(browser);
  } finally {
    await browser.close();
  }
  const document = {
    generatedAt: new Date().toISOString(),
    baseUrl: BASE,
    screenshots: index.filter((entry) => entry.screenshot).length,
    entries: index,
    adminViews: ADMIN_VIEWS.map(([id, title]) => ({ id, title })),
    clientPages: CLIENT_PAGES.map(([id, , title]) => ({ id, title })),
    network: networkLog,
    modelEvidence,
  };
  await writeFile(INDEX_PATH, `${JSON.stringify(document, null, 2)}\n`, 'utf8');
  await writeFile(MODEL_EVIDENCE_PATH, `${JSON.stringify(modelEvidence, null, 2)}\n`, 'utf8');
  console.log(`[admin-client-audit] 截图 ${document.screenshots} 张；索引 ${path.relative(REPO_ROOT, INDEX_PATH)}`);
}

main().catch((error) => {
  console.error(`[admin-client-audit] 失败：${error?.stack ?? error}`);
  process.exitCode = 1;
});
