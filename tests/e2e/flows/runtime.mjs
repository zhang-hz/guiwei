/**
 * 分步 E2E 运行时：设备上下文、真实会话桥、网络/控制台采集、截图与失败产物。
 *
 * 真实会话桥（仅本地 http 开发态需要）：
 * `__Host-guiwei_sid` 必须带 Secure；隔离 WebKit 在 http://127.0.0.1 下不会把该 Cookie
 * 回传给页面网络。这里把登录响应里的真实会话令牌保存下来，仅对 `/api/v1/**` 请求补充
 * Cookie 头，仍由真实 API 处理与鉴权——不是 mock，也不改变服务端行为；HTTPS 环境无需此桥。
 *
 * 失败产物：`docs/progress/shots/e2e-real-flows/<journey>/` 下的失败截图 + `-fail.json`
 * （步骤、URL、控制台、页面错误、失败请求、DOM 摘要），便于直接定位。
 */

import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { REPO_ROOT } from '../config.mjs';
import { canonicalContext } from '../device-matrix.mjs';

/** 截图根目录（进度型证据目录）。 */
export const SHOTS_ROOT = process.env.GUIWEI_E2E_SHOTS_ROOT
  ? path.resolve(REPO_ROOT, process.env.GUIWEI_E2E_SHOTS_ROOT)
  : path.join(REPO_ROOT, 'docs', 'progress', 'shots', 'e2e-real-flows');

/** 默认允许的失败请求：登录前探测与开发态性能上报。 */
const DEFAULT_ALLOWED_FAILURES = [
  { url: /\/api\/perf(?:$|\?)/, statuses: [400, 404, 405] },
  { url: /\/api\/v1\/auth\/session$/, statuses: [401], beforeLogin: true },
  { url: /\/api\/v1\/auth\/register\/begin$/, statuses: [403, 409, 429] },
  { url: /\/api\/v1\/ai\/recognize$/, statuses: [503, 501] },
  { url: /\/api\/v1\/ai\/search$/, statuses: [503, 501] },
];

function sleep(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

/** 文件名安全化：保留中文与字母数字，其余替换为连字符。 */
export function slugify(value) {
  return String(value)
    .trim()
    .replace(/[^\p{Letter}\p{Number}]+/gu, '-')
    .replace(/^-+|-+$/gu, '')
    .slice(0, 48) || 'step';
}

/**
 * 创建一次设备运行的页面上下文。
 *
 * @param {object} options
 * @param {import('playwright').Browser} options.browser 唯一隔离浏览器实例。
 * @param {string} options.baseUrl 已校验的本机服务地址。
 * @param {string} options.device 设备档 key（device-matrix）。
 * @param {string} options.runStamp 本次运行标识（用于实体命名与产物不冲突）。
 */
export async function createDeviceRuntime({ browser, baseUrl, device, runStamp }) {
  const context = await browser.newContext({
    ...canonicalContext(device, { colorScheme: 'light' }),
    viewport: { ...canonicalContext(device).viewport },
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15_000);

  let token = null;
  let headerPromise = Promise.resolve();
  let currentStep = null;
  let stepStartedAt = Date.now();
  const consoleEntries = [];
  const pageErrors = [];
  const apiResponses = [];
  const requestFailures = [];
  let shotSequence = 0;
  let journeySlug = 'unknown';

  // 会话头桥接（仅本地 http 开发态）：浏览器不会回传 Secure 的 __Host- Cookie，但
  // context.setExtraHTTPHeaders 会把它附加到页面网络请求上。相比 route.fetch 重组请求，
  // 它保留原始请求体，上传字节流不会被破坏；服务端仍做真实鉴权。
  const applySessionHeader = () => {
    headerPromise = context.setExtraHTTPHeaders({ cookie: `__Host-guiwei_sid=${token ?? ''}` });
    return headerPromise;
  };

  page.on('console', (message) => {
    if (message.type() !== 'error') return;
    consoleEntries.push({ step: currentStep, text: message.text().slice(0, 400), at: Date.now() });
  });
  page.on('pageerror', (error) => {
    pageErrors.push({ step: currentStep, message: error.message, stack: (error.stack ?? '').slice(0, 1200), at: Date.now() });
  });
  page.on('requestfailed', (request) => {
    requestFailures.push({
      step: currentStep,
      method: request.method(),
      url: request.url(),
      reason: request.failure()?.errorText ?? '',
      at: Date.now(),
    });
  });
  page.on('response', (response) => {
    const url = response.url();
    if (!url.includes('/api/')) return;
    const setCookie = response.headers()['set-cookie'] ?? '';
    const match = /__Host-guiwei_sid=([^;]+)/u.exec(setCookie);
    if (match && match[1] !== token) {
      token = match[1];
      void applySessionHeader();
    }
    apiResponses.push({
      step: currentStep,
      status: response.status(),
      method: response.request().method(),
      url: url.replace(baseUrl, ''),
      at: Date.now(),
    });
  });

  /** 等待真实会话令牌（登录响应 Set-Cookie）被捕获，并确保请求头已生效。 */
  async function waitForSession(timeoutMs = 20_000) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (token !== null) {
        await headerPromise;
        return token;
      }
      await sleep(100);
    }
    throw new Error(`等待登录会话超时（${timeoutMs}ms）：登录接口未返回 ${'__Host-guiwei_sid'}`);
  }

  /** 用真实 API 准备/校验数据；经页面上下文携带真实会话 Cookie。 */
  async function api(method, apiPath, options = {}) {
    const { data, headers = {} } = options;
    const response = await page.request.fetch(`${baseUrl}/api/v1${apiPath}`, {
      method,
      ...(data === undefined ? {} : { data }),
      headers: {
        'content-type': 'application/json',
        ...(token === null ? {} : { cookie: `__Host-guiwei_sid=${token}` }),
        ...headers,
      },
    });
    return response;
  }

  /** 截图落盘；返回仓库相对路径。 */
  async function capture(slug, { fullPage = false } = {}) {
    shotSequence += 1;
    const directory = path.join(SHOTS_ROOT, journeySlug);
    await mkdir(directory, { recursive: true });
    const fileName = `${device}-${String(shotSequence).padStart(2, '0')}-${slugify(slug)}.png`;
    const absolute = path.join(directory, fileName);
    await page.screenshot({ path: absolute, fullPage });
    return path.relative(REPO_ROOT, absolute).replace(/\\/gu, '/');
  }

  /** 采样当前 DOM 摘要（失败产物用，避免只给截图）。 */
  async function domExcerpt(limit = 1500) {
    try {
      return await page.evaluate((max) => {
        const text = (document.body?.innerText ?? '').replace(/\s+/gu, ' ').trim();
        return text.slice(0, max);
      }, limit);
    } catch {
      return '';
    }
  }

  /** 写失败产物（截图 + JSON）；截图失败不掩盖原始错误。 */
  async function captureFailure(failure, stepName) {
    let screenshot = null;
    try {
      screenshot = await capture(`FAIL-${stepName}`, { fullPage: true });
    } catch (error) {
      consoleEntries.push({ step: stepName, text: `失败截图未生成：${error?.message ?? error}`, at: Date.now() });
    }
    const debug = {
      ...failure,
      screenshot,
      url: page.url(),
      domExcerpt: await domExcerpt(),
      consoleErrors: consoleEntries.slice(-20),
      pageErrors: pageErrors.slice(-10),
      failedRequests: requestFailures.slice(-10),
      unexpectedResponses: readUnexpectedResponses(stepStartedAt),
    };
    const directory = path.join(SHOTS_ROOT, journeySlug);
    await mkdir(directory, { recursive: true });
    const fileName = `${device}-${String(shotSequence).padStart(2, '0')}-${slugify(stepName)}-fail.json`;
    const absolute = path.join(directory, fileName);
    await writeFile(absolute, `${JSON.stringify(debug, null, 2)}\n`, 'utf8');
    return { screenshot, debugPath: path.relative(REPO_ROOT, absolute).replace(/\\/gu, '/'), debug };
  }

  /** 判定响应是否属于预期失败（登录前探测、AI 关闭等）。 */
  function isAllowedFailure(response) {
    const { status, url } = response;
    const beforeLogin = response.at < loginAt;
    return DEFAULT_ALLOWED_FAILURES.some((rule) => {
      if (!rule.url.test(url) || !rule.statuses.includes(status)) return false;
      if (rule.beforeLogin === true) return beforeLogin;
      return true;
    });
  }

  let loginAt = Number.POSITIVE_INFINITY;

  /** 自某时刻起的非预期 4xx/5xx。 */
  function readUnexpectedResponses(since) {
    return apiResponses
      .filter((entry) => entry.at >= since && entry.status >= 400 && !isAllowedFailure(entry))
      .map((entry) => ({ status: entry.status, method: entry.method, url: entry.url, step: entry.step }));
  }

  return {
    device,
    baseUrl,
    runStamp,
    context,
    page,
    get token() {
      return token;
    },
    get journeySlug() {
      return journeySlug;
    },
    setJourney(slug) {
      journeySlug = slug;
      shotSequence = 0;
    },
    beginStep(step) {
      currentStep = step;
      stepStartedAt = Date.now();
    },
    markLoggedIn() {
      loginAt = Date.now();
    },
    /** 在登录成功后调用：之后出现的 401/403 不再视为预期。 */
    waitForSession,
    clearToken() {
      token = null;
      headerPromise = context.setExtraHTTPHeaders({ cookie: '' });
      return headerPromise;
    },
    api,
    capture,
    captureFailure,
    readUnexpectedResponses,
    consoleEntries,
    pageErrors,
    requestFailures,
    apiResponses,
    close: () => context.close(),
  };
}
