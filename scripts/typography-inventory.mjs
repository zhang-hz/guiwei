/**
 * 穷举字体/排版盘点（task-209）。
 *
 * 对 iPhone / iPad / PC App / 后台四个端逐页提取每个可见文本节点的 computed 字体属性、
 * 颜色/对比度、截断、区域/role/layer；控件另测尺寸/对齐/滚动溢出。只读，不改产品。
 *
 * 环境：由 run-real-flows 的真实 API/账号/数据启动后串联：--typography。
 * 输出：docs/progress/typography-inventory.json / .md、
 *       docs/progress/shots/typography-inventory/<scope>/<page>.png。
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
const OUT_ROOT = path.join(REPO_ROOT, 'docs/progress/shots/typography-inventory');
const JSON_PATH = path.join(REPO_ROOT, 'docs/progress/typography-inventory.json');
const MD_PATH = path.join(REPO_ROOT, 'docs/progress/typography-inventory.md');

const CLIENT_PAGES = [
  ['home', '/', '首页'], ['spaces', '/spaces', '空间'], ['rooms', '/rooms', '房间'],
  ['new-cabinet', '/new-cabinet', '新建柜子'], ['add', '/add', '添加物品'], ['add-edit', null, '编辑物品'],
  ['item', null, '物品详情'], ['cabinet', null, '柜体'], ['find', '/find', '找物'], ['scan', '/scan', '扫码'],
  ['notifications', '/notifications', '提醒'], ['inbox', '/inbox', '待归位'], ['trash', '/trash', '回收站'],
  ['models', '/models', '模型库'], ['import', '/import', '模型工作室'], ['family', '/family', '家庭'],
  ['family-settings', '/family/settings', '家庭设置'], ['account', '/account', '我的账号'], ['install', '/install', '安装'],
  ['join-invalid', '/join/invalid-token', '邀请无效'], ['onboarding', '/onboarding', '登录/引导'],
];
const ADMIN_VIEWS = [
  ['overview', '总览'], ['items', '物品'], ['low-stock', '低库存'], ['cabinets', '柜子'],
  ['containers', '收纳盒'], ['catalog', '商品目录'], ['models', '模型工作室'], ['exchange', '导入导出'],
  ['members', '成员'], ['ops-center', '运维中心'], ['jobs', '任务'], ['audit', '审计'], ['storage', '存储'],
  ['settings', '设置'],
];
const SCOPES = [
  ['iphone', 'iPhone 390×844', 'client'],
  ['ipad-portrait', 'iPad 834×1194', 'client'],
  ['pc', 'PC App 1440×900', 'client'],
  ['admin', '后台 1440×900', 'admin'],
];
const skipClick = /删除|清空|退出|注销|撤销|恢复|彻底|移除|重启|停用|重置|导入|覆盖|禁用/u;

let shotSequence = 0;
const pages = [];
let browser;

async function login(context, page) {
  const response = await fetch(`${BASE}/api/v1/auth/login/password`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ loginId: LOGIN_ID, password: PASSWORD }) });
  if (response.status !== 200) throw new Error(`登录失败 HTTP ${response.status}`);
  const cookie = (response.headers.getSetCookie?.() ?? []).find((entry) => entry.startsWith('__Host-guiwei_sid='));
  if (!cookie) throw new Error('缺少会话 Cookie');
  await context.setExtraHTTPHeaders({ cookie: cookie.split(';')[0] });
  await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded', timeout: 30_000 });
  await page.waitForSelector('[data-testid="home-screen"]', { timeout: 30_000 });
  return cookie.split(';')[0];
}

async function getApi(cookieHeader, urlPath) {
  const response = await fetch(`${BASE}/api/v1${urlPath}`, { headers: { cookie: cookieHeader } });
  if (response.status !== 200) return null;
  return response.json().catch(() => null);
}

/** 页面内提取文本节点/控件/层级。 */
async function extract(page) {
  return page.evaluate(() => {
    const visible = (el) => {
      if (!el || !(el instanceof Element)) return false;
      const s = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      return s.display !== 'none' && s.visibility !== 'hidden' && Number(s.opacity) > 0 && r.width > 0 && r.height > 0;
    };
    const parseColor = (value) => {
      const m = /rgba?\(([^)]+)\)/u.exec(value ?? '');
      if (!m) return null;
      const [r, g, b, a = 1] = m[1].split(',').map((part) => Number.parseFloat(part.trim()));
      return { r, g, b, a };
    };
    const luminance = ({ r, g, b }) => {
      const channel = (v) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
      return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
    };
    const contrast = (fg, bg) => {
      if (!fg || !bg) return null;
      const l1 = luminance(fg); const l2 = luminance(bg);
      const [hi, lo] = l1 >= l2 ? [l1, l2] : [l2, l1];
      return Number(((hi + 0.05) / (lo + 0.05)).toFixed(2));
    };
    const backgroundOf = (el) => {
      for (let node = el; node; node = node.parentElement) {
        const c = parseColor(getComputedStyle(node).backgroundColor);
        if (c && c.a > 0.1) return c;
      }
      return parseColor(getComputedStyle(document.body).backgroundColor);
    };
    const inferRole = (el) => {
      const tag = el.tagName.toLowerCase();
      if (el.closest('[role="dialog"], .sheet, [class*="dialog"]')) return 'dialog-text';
      if (/^h[1-6]$/u.test(tag)) return tag;
      if (el.closest('button')) return 'button';
      if (el.closest('a[href]')) return 'link';
      if (el.closest('th')) return 'table-head';
      if (el.closest('td')) return 'table-cell';
      if (el.closest('label')) return 'label';
      if (el.closest('input,select,textarea')) return 'control';
      if (el.closest('table')) return 'table';
      const cls = typeof el.className === 'string' ? el.className : '';
      if (/caption|hint|subtitle|secondary|tertiary|meta/u.test(cls)) return 'caption';
      return 'body';
    };
    const inferRegion = (el) => {
      const holder = el.closest('[role="dialog"], .sheet, [class*="dialog"], header, nav, aside, main, section, article, footer, [data-testid]');
      if (!holder) return 'page';
      const testid = holder.getAttribute('data-testid');
      if (holder.matches('[role="dialog"], .sheet, [class*="dialog"]')) return `overlay:${testid ?? holder.tagName.toLowerCase()}`;
      if (holder.matches('header')) return `header:${testid ?? ''}`;
      if (holder.matches('nav')) return `nav:${testid ?? ''}`;
      if (holder.matches('aside')) return `aside:${testid ?? ''}`;
      if (holder.matches('footer')) return `footer:${testid ?? ''}`;
      return `section:${testid ?? holder.tagName.toLowerCase()}`;
    };
    const inferLayer = (el) => {
      if (el.closest('[role="dialog"], .sheet, [class*="dialog"], [class*="popover"], [class*="menu"]')) return 'overlay';
      for (let node = el; node; node = node.parentElement) {
        const s = getComputedStyle(node);
        if (s.position === 'fixed' || s.position === 'sticky') return 'fixed';
        if (node === document.body) break;
      }
      return 'content';
    };
    const texts = new Map();
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        if (!node.nodeValue?.trim()) return NodeFilter.FILTER_REJECT;
        const parent = node.parentElement;
        if (!parent || !visible(parent)) return NodeFilter.FILTER_REJECT;
        if (parent.closest('script,style,noscript,template')) return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      },
    });
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const el = node.parentElement;
      const s = getComputedStyle(el);
      const rect = el.getBoundingClientRect();
      const fg = parseColor(s.color);
      const bg = backgroundOf(el);
      const trunc = el.scrollWidth > el.clientWidth + 1;
      const key = [node.nodeValue.trim().slice(0, 120), s.fontSize, s.lineHeight, s.fontWeight, s.letterSpacing, s.fontFamily, s.color, inferRole(el), inferRegion(el), inferLayer(el), trunc].join('|');
      const current = texts.get(key);
      if (current) { current.count += 1; continue; }
      texts.set(key, {
        text: node.nodeValue.trim().slice(0, 120),
        fontSize: Number.parseFloat(s.fontSize),
        lineHeight: Number.parseFloat(s.lineHeight) || null,
        fontWeight: s.fontWeight,
        letterSpacing: Number.parseFloat(s.letterSpacing) || 0,
        fontFamily: s.fontFamily.split(',')[0].replace(/["']/gu, '').trim(),
        color: s.color,
        contrast: contrast(fg, bg),
        role: inferRole(el),
        region: inferRegion(el),
        layer: inferLayer(el),
        truncated: trunc,
        textOverflow: s.textOverflow,
        width: Math.round(rect.width),
        height: Math.round(rect.height),
        count: 1,
      });
    }
    const controlSelector = 'button,a[href],input,select,textarea,[role="button"],[role="tab"],[role="combobox"]';
    const controls = [...document.querySelectorAll(controlSelector)].filter(visible).map((el) => {
      const s = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      return {
        tag: el.tagName.toLowerCase(),
        role: el.getAttribute('role') ?? (el.tagName.toLowerCase() === 'a' ? 'link' : el.tagName.toLowerCase() === 'button' ? 'button' : 'control'),
        label: (el.getAttribute('aria-label') ?? el.textContent ?? '').replace(/\s+/gu, ' ').trim().slice(0, 60),
        fontSize: Number.parseFloat(s.fontSize),
        fontWeight: s.fontWeight,
        lineHeight: Number.parseFloat(s.lineHeight) || null,
        width: Math.round(r.width),
        height: Math.round(r.height),
        textAlign: s.textAlign,
        overflowX: el.scrollWidth > el.clientWidth + 1,
        overflowY: el.scrollHeight > el.clientHeight + 1,
        disabled: el.disabled === true || el.getAttribute('aria-disabled') === 'true',
        region: inferRegion(el),
        layer: inferLayer(el),
      };
    });
    const root = document.querySelector('[data-scroll-root], [data-admin-scroll], .adm-main') ?? document.scrollingElement;
    return {
      url: location.pathname + location.search,
      title: document.title,
      viewport: { width: innerWidth, height: innerHeight, dpr: devicePixelRatio },
      scroll: { height: root?.scrollHeight ?? null, top: root?.scrollTop ?? null },
      horizontalOverflow: Math.max(0, document.documentElement.scrollWidth - innerWidth),
      texts: [...texts.values()],
      controls,
      textNodeCount: [...texts.values()].reduce((sum, item) => sum + item.count, 0),
    };
  });
}

async function screenshot(page, scope, pageId, stateId) {
  shotSequence += 1;
  const dir = path.join(OUT_ROOT, scope);
  await mkdir(dir, { recursive: true });
  const file = path.join(dir, `${String(shotSequence).padStart(3, '0')}-${pageId}-${stateId}.png`);
  await page.screenshot({ path: file, fullPage: false });
  return path.relative(REPO_ROOT, file).replace(/\\/gu, '/');
}

async function recordState(page, scope, pageEntry, pageTitle, stateId, label, captureScreenshot) {
  const data = await extract(page);
  const entry = { state: stateId, label, ...data, screenshot: captureScreenshot ? await screenshot(page, scope, pageEntry.id, stateId) : null };
  pageEntry.states.push(entry);
  return entry;
}

async function fillStatesToThree(page, scope, pageEntry, pageTitle) {
  for (const percent of [50, 100]) {
    if (pageEntry.states.length >= 3) break;
    await page.evaluate((value) => {
      const el = document.querySelector('[data-scroll-root], [data-admin-scroll], .adm-main') ?? document.scrollingElement;
      if (el) el.scrollTop = Math.round((Math.max(0, el.scrollHeight - el.clientHeight) * value) / 100);
    }, percent);
    await page.waitForTimeout(220);
    await recordState(page, scope, pageEntry, pageTitle, `scroll-${percent}`, `${pageTitle} 滚动 ${percent}%`, false);
  }
}

async function clickStates(page, pageEntry, scope, max = 3) {
  const candidates = page.locator('main button:visible, main a[href]:visible, main [role="button"]:visible, main tbody tr:visible, .adm-content tr:visible, .adm-content button:visible');
  const total = Math.min(await candidates.count(), max);
  let capturedDialog = false;
  for (let i = 0; i < total; i += 1) {
    const control = candidates.nth(i);
    const text = ((await control.innerText().catch(() => '')) ?? '').replace(/\s+/gu, ' ').trim().slice(0, 40);
    if (!text || skipClick.test(text)) continue;
    try {
      await control.click({ timeout: 2500 });
      await page.waitForTimeout(450);
      const dialog = await page.locator('[role="dialog"], .sheet, [class*="dialog"], [class*="inspector"]').filter({ visible: true }).count().catch(() => 0);
      await recordState(page, scope, pageEntry, text, `click-${i + 1}`, `点击：${text}`, !capturedDialog && dialog > 0);
      if (dialog > 0) capturedDialog = true;
      await page.keyboard.press('Escape').catch(() => undefined);
      await page.waitForTimeout(200);
    } catch {
      // 禁用/离屏控件不计；代表性状态已保留。
    }
  }
}

async function auditClient(browser, scope, profileKey) {
  const context = await browser.newContext(canonicalContext(profileKey));
  const page = await context.newPage();
  page.setDefaultTimeout(20_000);
  const cookieHeader = await login(context, page);
  const items = await getApi(cookieHeader, '/items?limit=20');
  const itemId = items?.items?.[0]?.id ?? null;
  const cabinets = await getApi(cookieHeader, '/cabinets?limit=5');
  const cabinetId = Array.isArray(cabinets) ? cabinets[0]?.id : cabinets?.items?.[0]?.id ?? cabinets?.cabinets?.[0]?.id ?? null;
  for (const [id, route, title] of CLIENT_PAGES) {
    const pathName = id === 'item' ? (itemId ? `/items/${itemId}` : '/spaces') : id === 'cabinet' ? (cabinetId ? `/cabinets/${cabinetId}` : '/spaces') : id === 'add-edit' ? (itemId ? `/add?edit=${itemId}` : '/add') : route;
    const pageEntry = { scope, id, title, path: pathName, states: [] };
    await page.goto(`${BASE}${pathName}`, { waitUntil: 'domcontentloaded', timeout: 30_000 }).catch(() => undefined);
    await page.waitForTimeout(650);
    await recordState(page, scope, pageEntry, title, 'base', `${title} 首屏`, true);
    await clickStates(page, pageEntry, scope, 3);
    await fillStatesToThree(page, scope, pageEntry, title);
    pages.push(pageEntry);
    if (id !== 'onboarding') await page.goto(`${BASE}${pathName}`, { waitUntil: 'domcontentloaded', timeout: 30_000 }).catch(() => undefined);
  }
  await context.close();
}

async function auditAdmin(browser) {
  const context = await browser.newContext(canonicalContext('pc'));
  const page = await context.newPage();
  page.setDefaultTimeout(20_000);
  await login(context, page);
  await page.goto(`${BASE}/manage`, { waitUntil: 'domcontentloaded', timeout: 30_000 });
  await page.waitForSelector('[data-testid="admin-console"]', { timeout: 30_000 });
  for (const [viewId, title] of ADMIN_VIEWS) {
    const pageEntry = { scope: 'admin', id: viewId, title, path: `/manage#${viewId}`, states: [] };
    await page.locator(`[data-testid="admin-nav-${viewId}"]`).click().catch(() => undefined);
    await page.waitForTimeout(600);
    await recordState(page, 'admin', pageEntry, title, 'base', `后台-${title} 首屏`, true);
    await clickStates(page, pageEntry, 'admin', 3);
    await fillStatesToThree(page, 'admin', pageEntry, title);
    pages.push(pageEntry);
    await page.locator(`[data-testid="admin-nav-${viewId}"]`).click().catch(() => undefined);
  }
  // 命令面板（全局浮层）
  const commandEntry = { scope: 'admin', id: 'command-palette', title: '命令面板', path: '/manage', states: [] };
  await page.locator('[data-testid="admin-command-open"]').click().catch(() => undefined);
  await page.waitForTimeout(350);
  await recordState(page, 'admin', commandEntry, '命令面板', 'base', '后台-命令面板', true);
  const commandInput = page.locator('[data-testid="admin-command-input"]');
  if ((await commandInput.count()) > 0) {
    await commandInput.fill('模型');
    await page.waitForTimeout(250);
    await recordState(page, 'admin', commandEntry, '命令面板', 'filter-model', '后台-命令面板过滤「模型」', true);
  }
  await page.keyboard.press('Escape').catch(() => undefined);
  await page.waitForTimeout(250);
  await recordState(page, 'admin', commandEntry, '命令面板', 'closed', '后台-命令面板关闭后', false);
  pages.push(commandEntry);
  await page.keyboard.press('Escape').catch(() => undefined);
  await context.close();
}

async function main() {
  if (!LOGIN_ID || !PASSWORD) throw new Error('缺少 GUIWEI_E2E_LOGIN_ID / GUIWEI_E2E_PASSWORD');
  await mkdir(OUT_ROOT, { recursive: true });
  browser = await launchIsolatedBrowser();
  try {
    for (const [scope, label, kind] of SCOPES) {
      if (kind === 'admin') await auditAdmin(browser);
      else await auditClient(browser, scope, scope);
      console.log(`[typography] ${label} 完成，累计页面 ${pages.length}`);
    }
  } finally {
    await browser.close();
  }
  const allTexts = pages.flatMap((page) => page.states.flatMap((state) => state.texts.map((text) => ({ ...text, scope: page.scope, page: page.id, state: state.state }))));
  const allControls = pages.flatMap((page) => page.states.flatMap((state) => state.controls.map((control) => ({ ...control, scope: page.scope, page: page.id, state: state.state }))));
  const fontCounts = new Map();
  for (const text of allTexts) {
    const key = String(text.fontSize);
    const entry = fontCounts.get(key) ?? { fontSize: text.fontSize, count: 0, pages: new Set(), roles: new Set(), layers: new Set() };
    entry.count += text.count ?? 1;
    entry.pages.add(`${text.scope}/${text.page}`);
    entry.roles.add(text.role);
    entry.layers.add(text.layer);
    fontCounts.set(key, entry);
  }
  const fontSizes = [...fontCounts.values()].map((entry) => ({ ...entry, pages: [...entry.pages].length, roles: [...entry.roles], layers: [...entry.layers] })).sort((a, b) => a.fontSize - b.fontSize);
  const roleSizes = {};
  for (const text of allTexts) {
    roleSizes[text.role] ??= {};
    roleSizes[text.role][text.scope] ??= new Set();
    roleSizes[text.role][text.scope].add(text.fontSize);
  }
  const roleMatrix = Object.fromEntries(Object.entries(roleSizes).map(([role, scopes]) => [role, Object.fromEntries(Object.entries(scopes).map(([scope, set]) => [scope, [...set].sort((a, b) => a - b)]))]));
  const sameRoleDifferentValues = Object.entries(roleMatrix).map(([role, scopeValues]) => ({ role, values: scopeValues })).filter((entry) => new Set(Object.values(entry.values).flat()).size > 1).slice(0, 30);
  const familyCounts = new Map();
  for (const text of allTexts) familyCounts.set(text.fontFamily, (familyCounts.get(text.fontFamily) ?? 0) + 1);
  const fontFamilies = [...familyCounts.entries()].sort((a, b) => b[1] - a[1]).map(([family, count]) => ({ family, count }));
  const trim = (value, max) => value.length > max ? `${value.slice(0, max)}…` : value;
  const roleValueDiffs = [];
  for (const [role, scopeValues] of Object.entries(roleMatrix)) {
    const all = new Set(Object.values(scopeValues).flat());
    if (all.size > 1) roleValueDiffs.push({ role, scopeValues });
  }
  const inversions = [];
  for (const page of pages) {
    for (const state of page.states) {
      const headings = state.texts.filter((text) => /^h[1-6]$/u.test(text.role)).map((text) => ({ level: Number(text.role[1]), size: text.fontSize, text: text.text }));
      const byLevel = {};
      for (const heading of headings) byLevel[heading.level] = Math.max(byLevel[heading.level] ?? 0, heading.size);
      const levels = Object.keys(byLevel).map(Number).sort((a, b) => a - b);
      for (let i = 1; i < levels.length; i += 1) {
        if (byLevel[levels[i]] >= byLevel[levels[i - 1]]) inversions.push({ scope: page.scope, page: page.id, state: state.state, from: levels[i - 1], fromSize: byLevel[levels[i - 1]], to: levels[i], toSize: byLevel[levels[i]] });
      }
    }
  }
  const truncations = allTexts.filter((text) => text.truncated).sort((a, b) => b.width - a.width).slice(0, 100).map((text) => ({ scope: text.scope, page: text.page, role: text.role, text: trim(text.text, 60), fontSize: text.fontSize, width: text.width }));
  const lowContrast = allTexts.filter((text) => text.contrast !== null && text.contrast < 3).sort((a, b) => a.contrast - b.contrast).slice(0, 50).map((text) => ({ scope: text.scope, page: text.page, role: text.role, text: trim(text.text, 50), contrast: text.contrast, fontSize: text.fontSize, color: text.color }));
  const controlSummary = {
    total: allControls.length,
    heightUnder44: allControls.filter((control) => control.height < 44).length,
    overflowX: allControls.filter((control) => control.overflowX).length,
    overflowY: allControls.filter((control) => control.overflowY).length,
    disabled: allControls.filter((control) => control.disabled).length,
    heights: [...new Set(allControls.map((control) => control.height))].sort((a, b) => a - b),
    fontSizes: [...new Set(allControls.map((control) => control.fontSize))].sort((a, b) => a - b),
    textAligns: [...new Set(allControls.map((control) => control.textAlign))],
    byScope: Object.fromEntries([...new Set(allControls.map((control) => control.scope))].map((scope) => { const items = allControls.filter((control) => control.scope === scope); return [scope, { total: items.length, under44: items.filter((control) => control.height < 44).length, overflow: items.filter((control) => control.overflowX || control.overflowY).length, heights: [...new Set(items.map((control) => control.height))].sort((a, b) => a - b) }]; })),
  };
  const controlIssues = allControls.filter((control) => control.overflowX || control.overflowY || control.height < 44).slice(0, 80).map((control) => ({ scope: control.scope, page: control.page, tag: control.tag, label: trim(control.label, 40), width: control.width, height: control.height, overflowX: control.overflowX, overflowY: control.overflowY, fontSize: control.fontSize }));
  const scopePixelSets = {};
  for (const text of allTexts) { scopePixelSets[text.scope] ??= new Set(); scopePixelSets[text.scope].add(text.fontSize); }
  const document = {
    generatedAt: new Date().toISOString(),
    baseUrl: BASE,
    scopes: SCOPES.map(([scope, label, kind]) => ({ scope, label, kind })),
    pages: pages.map((page) => ({ scope: page.scope, id: page.id, title: page.title, path: page.path, states: page.states.map((state) => ({ state: state.state, label: state.label, url: state.url, screenshot: state.screenshot, textNodeCount: state.textNodeCount, uniqueTexts: state.texts.length, controlCount: state.controls.length, horizontalOverflow: state.horizontalOverflow, scroll: state.scroll, texts: state.texts, controls: state.controls })) })),
    summary: {
      pageCount: pages.length,
      stateCount: pages.reduce((sum, page) => sum + page.states.length, 0),
      textNodeCount: pages.reduce((sum, page) => sum + page.states.reduce((n, state) => n + state.textNodeCount, 0), 0),
      uniqueTextCount: allTexts.length,
      controlCount: allControls.length,
      fontSizes: fontSizes.map((entry) => ({ ...entry, roles: entry.roles })),
      fontFamilies,
      roleMatrix,
      sameRoleDifferentValues,
      crossScopeDiffs: roleValueDiffs,
      scopePixelSets: Object.fromEntries(Object.entries(scopePixelSets).map(([scope, set]) => [scope, [...set].sort((a, b) => a - b)])),
      inversions,
      truncations,
      lowContrast,
      controlSummary,
      controlIssues,
    },
  };
  await writeFile(JSON_PATH, `${JSON.stringify(document, null, 2)}\n`, 'utf8');
  const lines = [];
  lines.push('# 全站字体/排版穷举盘点（task-209）', '');
  lines.push(`- 生成：${document.generatedAt}；环境：开发真实 API（${BASE}）；只读审计，未改产品代码。`);
  lines.push(`- 页面 **${document.summary.pageCount}**、状态 **${document.summary.stateCount}**、文本节点 **${document.summary.textNodeCount}**、去重文本签名 **${document.summary.uniqueTextCount}**、控件 **${document.summary.controlCount}** 个。`);
  lines.push(`- 截图：\`docs/progress/shots/typography-inventory/\`；原始数据：\`docs/progress/typography-inventory.json\`。`);
  lines.push('', '## 1. 字号出现次数（按节点计数）', '', '| 字号 | 节点数 | 页面数 | 角色 | layer |', '|-----:|-------:|-------:|------|-------|');
  for (const entry of fontSizes) lines.push(`| ${entry.fontSize}px | ${entry.count} | ${entry.pages} | ${entry.roles.join('/')} | ${entry.layers.join('/')} |`);
  lines.push('', '## 2. 字体家族出现次数', '', '| font-family | 节点数 |', '|-------------|-------:|');
  for (const family of fontFamilies) lines.push(`| ${family.family} | ${family.count} |`);
  lines.push('', '## 3. 各端字号集合', '');
  for (const [scope, values] of Object.entries(document.summary.scopePixelSets)) lines.push(`- **${scope}**：${values.map((value) => `${value}px`).join(' / ')}`);
  lines.push('', '## 4. 同角色不同字号（role × scope）', '', '| role | scope→字号 |', '|------|-----------|');
  for (const entry of sameRoleDifferentValues) lines.push(`| ${entry.role} | ${Object.entries(entry.values).map(([scope, values]) => `${scope}: ${values.map((v) => `${v}px`).join('/')}`).join('；')} |`);
  lines.push('', '## 5. 层级倒挂（h1–h6 实际字号非递减）', '');
  if (inversions.length === 0) lines.push('未发现（按实际 computed font-size）。');
  else for (const entry of inversions.slice(0, 50)) lines.push(`- ${entry.scope}/${entry.page}/${entry.state}：h${entry.from}=${entry.fromSize}px ≥ h${entry.to}=${entry.toSize}px`);
  lines.push('', '## 6. 控件', '', `- 总数 ${controlSummary.total}；高度 <44px **${controlSummary.heightUnder44}**；横向滚动溢出 **${controlSummary.overflowX}**；纵向滚动溢出 **${controlSummary.overflowY}**；禁用 **${controlSummary.disabled}**。`, `- 高度集合：${controlSummary.heights.join(' / ')}；字号集合：${controlSummary.fontSizes.join(' / ')}；对齐：${controlSummary.textAligns.join(' / ')}。`);
  lines.push('', '| 端 | 控件数 | <44px | 溢出 | 高度集合 |', '|----|-------:|------:|-----:|----------|');
  for (const [scope, value] of Object.entries(controlSummary.byScope)) lines.push(`| ${scope} | ${value.total} | ${value.under44} | ${value.overflow} | ${value.heights.join('/')} |`);
  lines.push('', '## 7. 截断与低对比度（Top）', '');
  lines.push(`- 截断文本 ${truncations.length} 条（列前 100）；低对比度文本 ${lowContrast.length} 条（阈值 <3，列前 50）。`);
  lines.push('', '| 端/页 | role | 文本 | 字号 | 宽度 |', '|-------|------|------|-----:|-----:|');
  for (const item of truncations.slice(0, 30)) lines.push(`| ${item.scope}/${item.page} | ${item.role} | ${item.text.replace(/\|/gu, '\\|')} | ${item.fontSize}px | ${item.width}px |`);
  lines.push('', '## 8. 截图索引', '');
  for (const page of pages) for (const state of page.states) if (state.screenshot) lines.push(`- ${page.scope}/${page.id}/${state.state}：\`${state.screenshot}\``);
  lines.push('', '## 9. 方法/边界', '', '- 每个可见文本节点测量 computed font-size/line-height/weight/letter-spacing/font-family/color；区域/role/layer 由 DOM 结构推断；对比度按最近不透明背景估算。', '- 每页采集首屏 + 最多 3 次安全点击后的状态（点击删除/清空/退出等破坏性动作会跳过）；弹出层单独截图。', '- 未注入慢网/错误态；真实开发数据；不访问生产；隔离 WebKit 单实例。', '');
  await writeFile(MD_PATH, `${lines.join('\n')}\n`, 'utf8');
  console.log(`[typography] 页面 ${document.summary.pageCount}，状态 ${document.summary.stateCount}，文本节点 ${document.summary.textNodeCount}，控件 ${document.summary.controlCount}；输出 ${path.relative(REPO_ROOT, JSON_PATH)}`);
}

main().catch((error) => {
  console.error(`[typography] 失败：${error?.stack ?? error}`);
  process.exitCode = 1;
});
