/**
 * 客户端模型系统 E2E（真实浏览器，验证结果与截图，不以进程退出码作为唯一判据）。
 *
 * 运行：
 *   $env:CLAY_E2E_SESSION_TOKEN = "<dev session token>"
 *   node apps/web/scripts/e2e-model-system.mjs
 *
 * 关注点：模型库入口、系统模型绑定版本、搜索选择崩溃、物品形状保存、
 * 客户端优先渲染（job result.platform=client）。失败会输出具体断言与页面截图路径。
 */
import fs from 'node:fs';
import path from 'node:path';
import { launchIsolatedBrowser } from './isolated-browser.mjs';

const BASE = process.env['CLAY_E2E_BASE_URL'] ?? 'https://ab.invalid';
const TOKEN = process.env['CLAY_E2E_SESSION_TOKEN'] ?? '';
const SHOTS = path.resolve('docs/progress/shots/clay-model-system');
const stamp = Date.now().toString(36);
const itemName = `E2E模型绑定-${stamp}`;
const checks = [];
const failures = [];

function check(name, ok, detail = '') {
  checks.push({ name, ok, detail });
  if (!ok) failures.push(`${name}${detail ? `：${detail}` : ''}`);
}

async function shot(page, name) {
  fs.mkdirSync(SHOTS, { recursive: true });
  const file = path.join(SHOTS, `e2e-${name}.png`);
  await page.screenshot({ path: file });
  return file;
}

if (TOKEN.length === 0) {
  console.error('缺少 CLAY_E2E_SESSION_TOKEN（dev 登录会话 token）');
  process.exit(2);
}

let browser;
try {
  browser = await launchIsolatedBrowser();
  const context = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 430, height: 932 } });
  await context.addCookies([
    { name: '__Host-guiwei_sid', value: TOKEN, url: BASE, secure: true, httpOnly: true, sameSite: 'Lax' },
  ]);
  const page = await context.newPage();
  const pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') pageErrors.push(message.text());
  });

  // 1. iPhone：首页底部入口；底部导航不再放模型 Tab。
  await page.goto(`${BASE}/`, { waitUntil: 'networkidle', timeout: 90_000 });
  await page.waitForTimeout(2_000);
  const tabbarHrefs = await page
    .locator('nav[aria-label="主导航"] a[href]')
    .evaluateAll((links) => links.map((link) => new URL(link.href).pathname));
  check('iPhone 底部导航不含模型入口', !tabbarHrefs.includes('/models'), tabbarHrefs.join(','));
  const homeModelEntry = page.locator('[data-testid="home-models-entry"]');
  check('iPhone 首页底部有模型入口', (await homeModelEntry.count()) === 1);
  check('没有悬浮模型库入口', (await page.locator('[data-testid="shell-models-entry"]').count()) === 0);
  await shot(page, 'nav-home');

  await homeModelEntry.first().click();
  await page.waitForURL(/\/models/, { timeout: 30_000 });
  await page.waitForTimeout(3_000);
  check('首页入口可打开模型库', page.url().includes('/models'));
  const modelsText = await page.locator('body').innerText();
  check('模型库三页签存在', ['系统模型', '家庭模型', '模型任务'].every((text) => modelsText.includes(text)));
  await shot(page, 'model-library');

  // 宽屏：模型入口应在侧边栏，而不是底部导航。
  const desktopPage = await context.newPage();
  await desktopPage.goto(`${BASE}/?device=desktop`, { waitUntil: 'networkidle', timeout: 90_000 });
  await desktopPage.waitForTimeout(1_500);
  const sidebarModelLinks = await desktopPage
    .locator('aside[aria-label="主导航"] a[href]')
    .evaluateAll((links) => links.map((link) => new URL(link.href).pathname));
  check('宽屏侧边栏含模型入口', sidebarModelLinks.includes('/models'), sidebarModelLinks.join(','));
  await shot(desktopPage, 'model-sidebar');
  await desktopPage.close();

  // 2. 新建瓶子物品；检查物品详情形状。
  await page.goto(`${BASE}/add?stage=form`, { waitUntil: 'networkidle', timeout: 90_000 });
  await page.waitForSelector('[data-testid="add-form"]', { timeout: 30_000 });
  const later = page.getByRole('button', { name: '稍后' });
  if ((await later.count()) > 0) await later.first().click().catch(() => undefined);
  await page.locator('[data-testid="add-name"]').fill(itemName);
  await page.locator('[data-testid="item-info-core"]').getByRole('button', { name: '家居', exact: true }).click();
  const attrSection = page.locator('[data-testid="item-info-attributes"]');
  await attrSection.scrollIntoViewIfNeeded();
  await attrSection.getByRole('button', { name: '瓶子', exact: true }).click();
  await page.waitForTimeout(2_000);
  await page.locator('[data-testid="add-save"]').click();
  await page.waitForSelector('[data-testid="add-success"]', { timeout: 30_000 });
  await page.locator('[data-testid="add-success-view"]').click();
  await page.waitForURL(/\/items\//, { timeout: 30_000 });
  await page.waitForTimeout(3_000);
  const itemId = page.url().split('/items/')[1];
  let detailText = await page.locator('body').innerText();
  check('物品详情可打开', page.url().includes(`/items/${itemId}`) && detailText.includes(itemName));
  check('新建物品形状=瓶子', detailText.includes('形状') && detailText.includes('瓶子'), itemName);
  await shot(page, 'item-bottle');

  // 3. 更换模型：详情页只留「模型管理」入口，绑定选择在模型管理 Sheet 内完成。
  await page.locator('[data-testid="item-model-manage"]').click();
  await page.waitForSelector('[data-testid="model-edit-sheet"]', { timeout: 20_000 });
  await page.locator('[data-testid="item-model-change"]').click();
  await page.waitForSelector('[data-testid="item-model-picker"]', { timeout: 20_000 });
  const pickerText = await page.locator('[data-testid="item-model-picker"]').innerText();
  check('绑定选择器无第 undefined 版', !pickerText.includes('undefined'), pickerText.slice(0, 120));
  await page.locator('[data-testid="item-model-picker-search"]').fill('瓶');
  await page.waitForTimeout(1_000);
  const options = page.locator('[data-testid^="item-model-option-"]');
  check('搜索模型有结果', (await options.count()) > 0);
  if ((await options.count()) > 0) {
    await options.first().click();
    const confirm = page.locator('[data-testid="item-model-picker-confirm"]');
    check('选中模型后可确认', !(await confirm.isDisabled()));
    await shot(page, 'model-picker-selected');
    await confirm.click();
    await page.waitForTimeout(4_000);
    await shot(page, 'model-picker-bound');
  }

  // 4. 编辑物品形状为罐子，保存后详情立即显示新值。
  await page.goto(`${BASE}/add?edit=${itemId}`, { waitUntil: 'networkidle', timeout: 90_000 });
  await page.waitForSelector('[data-testid="add-form"]', { timeout: 30_000 });
  const editLater = page.getByRole('button', { name: '稍后' });
  if ((await editLater.count()) > 0) await editLater.first().click().catch(() => undefined);
  const editAttr = page.locator('[data-testid="item-info-attributes"]');
  await editAttr.scrollIntoViewIfNeeded();
  await editAttr.getByRole('button', { name: '罐子', exact: true }).click();
  await page.locator('[data-testid="add-save"]').click();
  await page.waitForURL(/\/items\//, { timeout: 30_000 });
  await page.waitForTimeout(2_000);
  detailText = await page.locator('body').innerText();
  check('编辑物品形状保存后立即显示罐子', detailText.includes('形状') && detailText.includes('罐子'));
  await shot(page, 'item-edit-shape-saved');

  // 5. 客户端优先渲染：对当前物品绑定模型发起重渲，读取 job result.platform。
  const item = await page.evaluate(async (id) => {
    const response = await fetch(`/api/v1/items/${id}`, { credentials: 'same-origin' });
    return (await response.json()).item;
  }, itemId);
  const modelId = item?.model?.modelId;
  const revision = item?.model?.revision;
  check('物品已绑定模型', typeof modelId === 'string' && typeof revision === 'number');
  if (typeof modelId === 'string' && typeof revision === 'number') {
    // 客户端渲染只在非 iPhone（侧栏端）启动；iPhone 走服务端兜底，避免 Safari 内存/WebGL 稳定性问题。
    const renderPage = await context.newPage();
    await renderPage.goto(`${BASE}/?device=desktop`, { waitUntil: 'networkidle', timeout: 90_000 });
    await renderPage.waitForTimeout(3_000);
    const accepted = await renderPage.evaluate(async ({ id, rev }) => {
      const response = await fetch(`/api/v1/models/${id}/render`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
        body: JSON.stringify({ revision: rev }),
      });
      return { status: response.status, body: await response.json() };
    }, { id: modelId, rev: revision });
    check('渲染任务已受理', accepted.status === 202 && typeof accepted.body?.jobId === 'string', JSON.stringify(accepted));
    if (typeof accepted.body?.jobId === 'string') {
      let job = null;
      for (let i = 0; i < 60; i += 1) {
        await renderPage.waitForTimeout(2_000);
        job = await renderPage.evaluate(async (jobId) => {
          const response = await fetch(`/api/v1/jobs/${jobId}`, { credentials: 'same-origin' });
          const body = await response.json();
          return body.job ?? body;
        }, accepted.body.jobId);
        if (job.status === 'done' || job.status === 'failed' || job.status === 'dead') break;
      }
      check('渲染任务完成', job?.status === 'done', JSON.stringify(job?.error ?? job?.status));
      check('渲染由客户端完成', job?.result?.platform === 'client', JSON.stringify(job?.result ?? null).slice(0, 300));
      await shot(renderPage, 'client-render-done');
    }
    await renderPage.close();
  }

  const meaningfulErrors = pageErrors.filter(
    (message) =>
      !(
        message.includes('access control') &&
        (message.includes('/render-clients/') || message.includes('/render-jobs/'))
      ),
  );
  check('页面无脚本错误', meaningfulErrors.length === 0, meaningfulErrors.slice(0, 3).join(' | '));
  console.log(JSON.stringify({ itemId, checks, failures, pageErrors: pageErrors.slice(0, 10), ignoredNavigationErrors: pageErrors.length - meaningfulErrors.length }, null, 2));
  if (failures.length > 0) process.exitCode = 1;
} finally {
  if (browser) await browser.close();
}
