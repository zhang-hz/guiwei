/**
 * AI 能力的真实浏览器端到端：iPhone 与 PC 上验证识别预填、AI 找物/回答、用量展示与降级提示。
 *
 * 约束：只使用 `isolated-browser.mjs` 的隔离 WebKit（headless、单实例锁、仅本机地址）；
 * 页面连接真实 Vite + 真实 API；截图落 `docs/progress/shots/ai-real-e2e/`，断言文本来自真实响应。
 */
import path from 'node:path';

import { mkdir } from 'node:fs/promises';

const SHOTS_DIR = path.resolve('docs/progress/shots/ai-real-e2e');

function sleep(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

/** 截图并返回仓库相对路径。 */
async function screenshot(page, device, name) {
  await mkdir(SHOTS_DIR, { recursive: true });
  const file = path.join(SHOTS_DIR, `${device}-${name}.png`);
  await page.screenshot({ path: file, fullPage: false });
  return path.relative(process.cwd(), file).replace(/\\/gu, '/');
}

/** 打开应用路由并等待壳层挂载。 */
async function openApp(page, baseUrl, route) {
  await page.goto(`${baseUrl}${route}`, { waitUntil: 'domcontentloaded', timeout: 45_000 });
  await page.waitForSelector('#root > *', { timeout: 20_000 });
  await sleep(200);
}

/** 等待隔离浏览器锁空闲（其他自动化任务运行中时排队，不并发启动）。 */
async function waitForBrowserSlot(timeoutMs) {
  const { readBrowserLockState } = await import('../../../apps/web/scripts/isolated-browser.mjs');
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const state = readBrowserLockState();
    if (state.state !== 'active') {
      return { free: true, waitedMs: timeoutMs - (deadline - Date.now()) };
    }
    console.warn(`[ai-real-e2e] 隔离浏览器被占用（${state.reason}），等待…`);
    await sleep(5_000);
  }
  return { free: false, waitedMs: timeoutMs };
}

/**
 * 运行 UI 验收。
 *
 * @param {object} options
 * @param {string} options.webBase Vite dev 地址。
 * @param {string} options.cookie 真实会话 Cookie 头。
 * @param {string} options.itemName 真实物品名。
 * @param {string} options.itemId 真实物品 id。
 * @param {string} options.findQuery 自然语言查询。
 * @param {string} options.imagePath 识别用真实图片路径。
 * @param {import('./ai-real-api.mjs').Checker} options.checker 断言记录器。
 * @param {{disableAi:Function, enableAi:Function}} options.familyToggle 家庭 AI 开关（真实 API）。
 * @returns {Promise<object>} 截图与断言证据。
 */
export async function runUiChecks({
  webBase,
  cookie,
  itemName,
  itemId,
  findQuery,
  imagePath,
  checker,
  familyToggle,
}) {
  const evidence = { screenshots: [], blocked: null };
  const slot = await waitForBrowserSlot(15 * 60_000);
  if (!slot.free) {
    checker.blocked('UI 端到端：隔离浏览器单实例锁被占用，等待超时', slot);
    evidence.blocked = 'browser-lock-busy';
    return evidence;
  }

  const { launchIsolatedBrowser } = await import('../../../apps/web/scripts/isolated-browser.mjs');
  const { canonicalContext } = await import('../../../tests/e2e/device-matrix.mjs');
  const browser = await launchIsolatedBrowser();
  const pageErrors = [];
  try {
    for (const device of ['iphone', 'pc']) {
      const context = await browser.newContext({
        ...canonicalContext(device, { colorScheme: 'light', locale: 'zh-CN' }),
        extraHTTPHeaders: { cookie },
      });
      const page = await context.newPage();
      page.setDefaultTimeout(30_000);
      page.on('pageerror', (error) => pageErrors.push({ device, message: error.message.slice(0, 500) }));
      try {
        // ---------- 拍照/相册识别 → 真实预填 ----------
        await openApp(page, webBase, '/add');
        await page.waitForSelector('[data-testid="add-screen"]', { timeout: 30_000 });
        const inputs = page.locator('input[type="file"]');
        const count = await inputs.count();
        if (count < 2) {
          checker.check(`${device}：添加页存在相册文件输入`, false, { fileInputs: count });
        } else {
          await inputs.nth(count - 1).setInputFiles(imagePath);
          await page.waitForSelector('[data-testid="add-form"]', { timeout: 90_000 });
          const name = (await page.locator('[data-testid="add-name"]').inputValue()).trim();
          const badge = (await page.locator('[data-testid="add-ai-badge"]').innerText()).trim();
          const notice = (await page.locator('[data-testid="add-ai-notice"]').innerText().catch(() => '')).trim();
          evidence.screenshots.push(await screenshot(page, device, 'add-recognize-prefill'));
          checker.check(`${device}：相册照片触发真实识别并进入表单`, true, { badge });
          checker.check(`${device}：AI 识别预填名称非空`, name.length > 0, { name, badge, notice });
          checker.check(`${device}：表单徽标显示 AI 识别（非降级）`, badge.includes('AI 识别'), { badge });
        }

        // ---------- AI 找物 → 一句话答案 ----------
        await openApp(page, webBase, `/find?q=${encodeURIComponent(findQuery)}&mode=ai`);
        await page.waitForSelector('[data-testid="find-ai-card"]', { timeout: 90_000 });
        await page.waitForSelector('[data-testid="find-ai-answer"]', { timeout: 90_000 });
        const answer = (await page.locator('[data-testid="find-ai-answer"]').innerText()).trim();
        const results = (await page.locator('[data-testid="find-results"]').innerText()).trim();
        const badge = (await page.locator('[data-testid="find-ai-badge"]').innerText()).trim();
        evidence.screenshots.push(await screenshot(page, device, 'find-ai-answer'));
        checker.check(`${device}：AI 找物展示 AI 徽标`, badge.includes('AI 已理解'), { badge });
        checker.check(`${device}：AI 答案引用真实物品`, answer.includes('手电筒'), { answer });
        checker.check(`${device}：结果卡渲染真实物品与位置`, results.includes(itemName) && results.length > itemName.length, {
          results: results.slice(0, 400),
          itemId,
        });

        // ---------- 家庭用量 ----------
        await openApp(page, webBase, '/family');
        const aiSection = page.locator('section.family-block--ai');
        await aiSection.scrollIntoViewIfNeeded({ timeout: 20_000 });
        await sleep(1_200);
        const familyText = (await aiSection.innerText()).trim();
        evidence.screenshots.push(await screenshot(page, device, 'family-ai-usage'));
        checker.check(`${device}：家庭页展示 AI 用量与配额`, familyText.includes('本月用量') && /\d+\s*\/\s*300/u.test(familyText), {
          text: familyText.slice(0, 700),
        });
        checker.check(`${device}：用量列表展示拍照识别与找物理解`, familyText.includes('拍照识别') && familyText.includes('找物理解'), {
          text: familyText.slice(0, 700),
        });

        if (device === 'iphone') {
          // ---------- 家庭关闭 AI → 明确错误；只有用户主动点击才改用关键词 ----------
          await familyToggle.disableAi();
          try {
            await openApp(page, webBase, `/find?q=${encodeURIComponent('露营手电筒')}&mode=ai&degraded=1`);
            await page.waitForSelector('[data-testid="find-ai-error"]', { timeout: 60_000 });
            const errorText = (await page.locator('[data-testid="find-ai-error"]').innerText()).trim();
            const errorBadge = (await page.locator('[data-testid="find-ai-badge"]').innerText()).trim();
            evidence.screenshots.push(await screenshot(page, device, 'find-ai-explicit-error'));
            checker.check(`${device}：家庭关闭 AI 后找物展示明确错误（不自动降级）`, errorText.includes('AI 找物没有完成') && errorText.includes('AI_UNAVAILABLE'), {
              errorText: errorText.slice(0, 500),
              badge: errorBadge,
            });
            checker.check(`${device}：明确错误状态不渲染 AI 结果`, (await page.locator('[data-testid="find-results"]').count()) === 0, {
              resultsCount: await page.locator('[data-testid="find-results"]').count(),
            });
            // 用户主动选择关键词路径：结果必须明确标注非 AI。
            await page.getByRole('button', { name: '改用关键词搜索' }).click();
            await page.waitForSelector('[data-testid="find-results"]', { timeout: 30_000 });
            const keywordText = (await page.locator('[data-testid="find-results"]').innerText()).trim();
            const keywordBadge = (await page.locator('[data-testid="find-ai-badge"]').innerText()).trim();
            evidence.screenshots.push(await screenshot(page, device, 'find-ai-keyword-choice'));
            checker.check(`${device}：用户主动改用关键词后展示关键词结果`, keywordText.includes('露营手电筒'), {
              text: keywordText.slice(0, 300),
            });
            checker.check(`${device}：关键词路径明确标注 AI 未参与`, keywordBadge.includes('仅关键词检索'), {
              badge: keywordBadge,
            });
          } finally {
            await familyToggle.enableAi();
          }
        }
      } finally {
        await context.close();
      }
    }
    checker.check('UI：页面无未捕获 JS 异常', pageErrors.length === 0, pageErrors.slice(0, 5));
  } finally {
    await browser.close();
  }
  evidence.pageErrors = pageErrors;
  return evidence;
}
