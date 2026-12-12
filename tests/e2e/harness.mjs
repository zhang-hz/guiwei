/**
 * E2E 测试基座：页面会话、检查器、路径等待与产物管理。
 *
 * 用途：统一各检查脚本的浏览器上下文创建、页面错误收集、URL 构造、稳定等待与截图落盘，
 * 让检查脚本只表达「测什么」，不重复处理路径、端口、清理与错误汇总。
 *
 * 约束：
 * - 浏览器实例由统一入口创建并全流程复用，检查脚本不得自行启动浏览器；
 * - 每个上下文必须在 try/finally 中关闭；页面错误统一进入检查器汇总，不允许静默忽略；
 * - 选择器策略：优先语义/结构（landmark、aria-label、data-route、data-testid），
 *   不依赖将在 P4e 删除的原型壳层类名（如旧 TabBar/AppSidebar 组件）；
 * - 产物只写 tests/e2e/test-results/，文件名按内容命名（不按日期/轮次）。
 */

import { mkdir, rm } from 'node:fs/promises';
import path from 'node:path';

import { ARTIFACTS_DIR, REPO_ROOT, buildAppUrl } from './config.mjs';

/**
 * 创建检查器：记录 PASS/FAIL/SKIP，收集页面错误，输出可读结果。
 * 一个检查器对应一次检查运行，最终由统一入口汇总退出码。
 */
export function createChecker(name) {
  const results = [];
  const failures = [];
  const errors = [];

  return {
    name,
    results,
    failures,
    errors,
    /** 记录一条断言结果。 */
    check(label, passed, detail = '') {
      results.push({ label, passed });
      console.log(`${passed ? 'PASS' : 'FAIL'}  ${label}${detail ? `  (${detail})` : ''}`);
      if (!passed) failures.push(label);
    },
    /** 记录一条跳过说明（不算失败，用于明确不适用的检查）。 */
    skip(label, reason) {
      console.log(`SKIP  ${label}  (${reason})`);
    },
    /** 收集页面脚本错误；由 openPage 的错误监听器调用。 */
    addError(message) {
      errors.push(message);
    },
    /** 汇总页面错误为一条断言；在单个检查结束时调用。 */
    report() {
      if (errors.length === 0) {
        this.check('无 pageerror / console error', true);
      } else {
        this.check('无 pageerror / console error', false, errors.slice(0, 5).join(' | '));
      }
      const failed = this.failures.length;
      console.log(
        failed === 0
          ? `----- ${name} 检查通过（${results.length} 项断言） -----`
          : `----- ${name} 检查失败：${failed}/${results.length} 项断言失败 -----`,
      );
      return failed === 0;
    },
  };
}

/** 清空并重建产物目录；每次运行从空目录开始，避免旧截图混淆结论。 */
export async function prepareArtifactsDir() {
  await rm(ARTIFACTS_DIR, { recursive: true, force: true });
  await mkdir(ARTIFACTS_DIR, { recursive: true });
  return ARTIFACTS_DIR;
}

/**
 * 创建浏览器上下文与页面，并安装页面错误监听。
 * 调用方必须用 try/finally 关闭 context；错误会进入 checker.errors 并在 report() 汇总。
 */
export async function openPage(browser, checker, options = {}) {
  const {
    label = 'page',
    viewport = { width: 390, height: 844 },
    deviceScaleFactor = 1,
    reducedMotion = 'reduce',
    isMobile = false,
    hasTouch = false,
    colorScheme = 'light',
    /**
     * 需要忽略的 console error 文本（正则数组）。
     * 仅用于「无后端 preview」这类预期会出现的探测失败；调用方必须同时用 response 监听
     * 证明 4xx/5xx 只来自预期的 API 探测，避免把真实资源 404 吞掉。
     */
    ignoreConsolePatterns = [],
    /**
     * Service Worker 策略；隔离网络检查传 `block`，避免 SW 缓存/代理绕过探针路由，
     * 其余检查保持 Playwright 默认行为。
     */
    serviceWorkers,
    /**
     * 是否忽略证书错误。默认关闭（严格 TLS）；只有显式允许的局域网开发主机
     * （`.51` 内部 CA）一次性验收时才由调用方按环境变量开启。
     */
    ignoreHTTPSErrors = false,
  } = options;

  const context = await browser.newContext({
    viewport,
    deviceScaleFactor,
    reducedMotion,
    isMobile,
    hasTouch,
    colorScheme,
    ...(ignoreHTTPSErrors ? { ignoreHTTPSErrors: true } : {}),
    ...(serviceWorkers ? { serviceWorkers } : {}),
  });
  const page = await context.newPage();
  page.on('pageerror', (error) => checker.addError(`${label}: ${error.message}`));
  page.on('console', (message) => {
    if (message.type() !== 'error') return;
    const text = message.text();
    if (ignoreConsolePatterns.some((pattern) => pattern.test(text))) return;
    checker.addError(`${label}: ${text.slice(0, 160)}`);
  });
  return { context, page };
}

/**
 * 收集页面加载期间的 HTTP 失败响应（状态码 ≥ 400 与请求失败）。
 * 返回数组引用，调用方在页面稳定后读取并断言「失败来源符合预期」。
 *
 * @param {import('playwright').Page} page
 * @returns {{ failures: string[], stop(): void }}
 */
export function collectHttpFailures(page) {
  const failures = [];
  const onResponse = (response) => {
    if (response.status() >= 400) failures.push(`${response.status()} ${response.url()}`);
  };
  const onRequestFailed = (request) => failures.push(`FAILED ${request.url()} ${request.failure()?.errorText ?? ''}`);
  page.on('response', onResponse);
  page.on('requestfailed', onRequestFailed);
  return {
    failures,
    stop() {
      page.off('response', onResponse);
      page.off('requestfailed', onRequestFailed);
    },
  };
}

/**
 * 打开原型应用页面（BrowserRouter pathname 路由）。
 * @param {import('playwright').Page} page
 * @param {string} baseUrl
 * @param {object} [urlOptions] 见 config.buildAppUrl（path/query/device/mood/extraQuery 等）
 * @param {string} [waitUntil='domcontentloaded']
 */
export function gotoApp(page, baseUrl, urlOptions = {}, waitUntil = 'domcontentloaded') {
  return page.goto(buildAppUrl(baseUrl, urlOptions), { waitUntil, timeout: 45_000 });
}

/** 等待客户端路由切换到指定 pathname（BrowserRouter 的跳转不产生整页导航）。 */
export async function waitForPathname(page, expectedPathname, timeout = 15_000) {
  await page.waitForFunction(
    (expected) => window.location.pathname === expected,
    expectedPathname,
    { timeout },
  );
}

/** 当前 pathname（断言入口重定向/深链用）。 */
export function currentPathname(page) {
  return page.evaluate(() => window.location.pathname);
}

/** 等待字体就绪与渲染稳定；delayMs 用于等待原型应用的短时入场动画/异步数据。 */
export async function waitForAppSettled(page, delayMs = 800) {
  await page.evaluate(() => document.fonts.ready);
  if (delayMs > 0) await page.waitForTimeout(delayMs);
}

/** 截图写入产物目录，返回仓库相对路径用于日志与报告。 */
export async function screenshot(page, fileName) {
  const targetPath = path.join(ARTIFACTS_DIR, fileName);
  await page.screenshot({ path: targetPath, fullPage: false });
  const relative = path.relative(REPO_ROOT, targetPath).replace(/\\/gu, '/');
  console.log(`[e2e] 截图：${relative}`);
  return relative;
}
