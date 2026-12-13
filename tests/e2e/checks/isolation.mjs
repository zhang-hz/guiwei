/**
 * 隔离浏览器网络白名单检查。
 *
 * 职责：在唯一隔离浏览器实例中验证 `apps/web/scripts/isolated-browser.mjs` 的网络闸门：
 * 1. 白名单判定：本机回环、`data:`/`blob:`/`about:` 放行，外部站点、非白名单回环地址与
 *    `file:`/`ftp:` 等协议拒绝；
 * 2. 运行时正例：页面内请求同源本机地址可正常返回；
 * 3. 运行时反例：页面内请求非白名单回环地址被拒绝，且该地址上的探测服务器从未收到请求
 *    （证明请求在发出前即被隔离层阻断，而不是依赖目标不可达）；
 * 4. 运行时反例：页面内请求保留域名（`.invalid`）被拒绝；
 * 5. 页面加载期间出现的全部请求都必须是白名单目标，避免应用侧悄悄引入外部依赖。
 *
 * 边界：不修改隔离策略、不启动第二个浏览器、不访问 `.51`/生产/外部网络；探测服务器只绑定
 * `127.0.0.2`（回环网络中的非白名单地址）并监听随机端口，检查结束即关闭；不验证业务页面
 * 内容（由 smoke/routes 承担），不记录或使用任何凭据。
 *
 * 依赖方向：只依赖 Node 内置 `http` 模块、隔离浏览器入口导出的白名单判定函数、E2E 基座的
 * 页面打开/导航工具与设备矩阵；不导入业务源码或 `scripts/ci` 的编排模块。
 *
 * 关键不变量：
 * - 每个上下文在 `finally` 中关闭，探测服务器在 `finally` 中关闭且以零命中为通过条件；
 * - 页面内反例请求使用 `no-cors` 与短超时，失败只允许出现在探测 URL 上；
 * - 运行时反例的失败原因必须是隔离层阻断（Playwright WebKit 报 `Blocked by Web Inspector`，
 *   Chromium 系报 `blockedbyclient`），不能把 DNS 失败或 CSP 拒绝当作白名单生效的证据；
 * - 页面脚本错误与未预期的非白名单请求都判失败，不静默忽略。
 */

import http from 'node:http';

import { isAllowedTargetUrl } from '../../../apps/web/scripts/isolated-browser.mjs';
import { canonicalContext } from '../device-matrix.mjs';
import { gotoApp } from '../harness.mjs';

/**
 * 检查元数据。
 *
 * @type {{name: string, title: string, heavy: boolean}}
 */
export const meta = {
  name: 'isolation',
  title: '隔离浏览器网络白名单：外部/非白名单阻断、本机放行、探测不触网',
  heavy: false,
};

/** 探测服务器未收到请求时等待的稳定窗口，避免 requestfailed 事件晚于 fetch 拒绝。 */
const SETTLE_WAIT_MS = 500;

/** 保留域名：即使隔离失效也不会解析到真实外部服务，避免把外部请求打出去。 */
const EXTERNAL_PROBE_URL = 'https://example.invalid/isolation-probe';

/**
 * 启动只绑定 `127.0.0.2` 的探测服务器；该地址不在白名单内，命中即说明隔离失效。
 *
 * @returns {Promise<{server: import('node:http').Server, hits: string[], port: number}>} 服务器、
 * 请求路径记录与端口。
 */
function startProbeServer() {
  return new Promise((resolvePromise, reject) => {
    const hits = [];
    const server = http.createServer((request, response) => {
      hits.push(`${request.method ?? 'GET'} ${request.url ?? '/'}`);
      response.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' });
      response.end('probe');
    });
    server.once('error', reject);
    server.listen({ host: '127.0.0.2', port: 0 }, () => {
      const address = server.address();
      if (address === null || typeof address === 'string') {
        reject(new Error('探测服务器未返回 TCP 端口'));
        return;
      }
      resolvePromise({ server, hits, port: address.port });
    });
  });
}

/** 关闭探测服务器；返回是否正常关闭。 */
function closeProbeServer(server) {
  return new Promise((resolvePromise) => {
    server.close(() => resolvePromise(true));
  });
}

/**
 * 在页面内发起请求并返回可判定字符串；不抛出到页面外。
 *
 * @param {import('playwright').Page} page Playwright 页面。
 * @param {string} url 目标 URL。
 * @returns {Promise<string>} `completed:<type>` 或 `rejected:<name>:<message>`。
 */
function requestFromPage(page, url) {
  return page.evaluate(
    async (target) => {
      try {
        const response = await fetch(target, {
          mode: 'no-cors',
          cache: 'no-store',
          signal: AbortSignal.timeout(5000),
        });
        return `completed:${response.type}`;
      } catch (error) {
        return `rejected:${error?.name ?? 'Error'}:${String(error?.message ?? error)}`;
      }
    },
    url,
  );
}

/**
 * 运行隔离网络检查。
 *
 * @param {Object} options 运行参数。
 * @param {import('playwright').Browser} options.browser 唯一隔离浏览器实例。
 * @param {string} options.baseUrl 已校验的本机基础地址。
 * @param {{check: (label: string, passed: boolean, detail?: string) => void}} options.checker 检查器。
 * @returns {Promise<void>} 检查完成；失败通过 checker 汇总，不抛异常。
 */
export async function run({ browser, baseUrl, checker }) {
  // 1. 白名单判定的静态矩阵：证明策略层对目标分类正确。
  const policyCases = [
    { url: `${baseUrl}/`, expected: true, label: '本机回环地址放行' },
    { url: 'data:text/html,ok', expected: true, label: 'data: 放行' },
    { url: 'blob:http://127.0.0.1/4b3d6f', expected: true, label: 'blob: 放行' },
    { url: 'about:blank', expected: true, label: 'about: 放行' },
    { url: 'https://example.invalid/', expected: false, label: '保留外部域名拒绝' },
    { url: 'http://127.0.0.2:1/isolation-probe', expected: false, label: '非白名单回环地址拒绝' },
    { url: 'file:///etc/passwd', expected: false, label: 'file: 协议拒绝' },
    { url: 'ftp://127.0.0.1/resource', expected: false, label: 'ftp: 协议拒绝' },
  ];
  for (const entry of policyCases) {
    const allowed = await isAllowedTargetUrl(entry.url);
    checker.check(`策略：${entry.label}`, allowed === entry.expected, `${entry.url} → ${allowed}`);
  }

  let probe = null;
  let context = null;
  try {
    probe = await startProbeServer();
  } catch (error) {
    checker.check(
      '隔离探测服务器绑定 127.0.0.2 回环地址',
      false,
      `无法启动探测服务器：${error?.message ?? error}`,
    );
    return;
  }

  try {
    context = await browser.newContext({ ...canonicalContext('pc'), serviceWorkers: 'block' });
    const page = await context.newPage();
    const pageErrors = [];
    const requests = [];
    const failedRequests = [];
    page.on('pageerror', (error) => pageErrors.push(String(error?.message ?? error)));
    page.on('request', (request) => requests.push(request.url()));
    page.on('requestfailed', (request) => {
      failedRequests.push({ url: request.url(), reason: request.failure()?.errorText ?? '' });
    });

    try {
      await gotoApp(page, baseUrl, { path: '/onboarding', device: 'desktop' });
      await page.waitForSelector('.route-layer .screen', { timeout: 20_000 });

      // 2. 运行时正例：隔离层不应误伤白名单内的同源请求。
      const localStatus = await page.evaluate(
        async (url) => (await fetch(url, { cache: 'no-store' })).status,
        `${baseUrl}/`,
      );
      checker.check('运行时：本机同源请求正常返回 200', localStatus === 200, `status=${localStatus}`);

      // 3. 运行时反例：非白名单回环地址在发出前被阻断，探测服务器零命中。
      const probeUrl = `http://127.0.0.2:${probe.port}/isolation-probe`;
      const probeResult = await requestFromPage(page, probeUrl);
      await page.waitForTimeout(SETTLE_WAIT_MS);
      const probeFailure = failedRequests.find((entry) => entry.url === probeUrl);
      checker.check(
        '运行时：非白名单回环地址的页面请求被拒绝',
        probeResult.startsWith('rejected:'),
        probeResult,
      );
      checker.check(
        '运行时：探测服务器未收到任何请求（隔离层在发出前阻断）',
        probe.hits.length === 0,
        `hits=${probe.hits.length}${probe.hits.length > 0 ? `:${probe.hits.join(',')}` : ''}`,
      );
      checker.check(
        '运行时：非白名单请求失败原因为隔离层阻断',
        /blocked by web inspector|blockedbyclient/iu.test(probeFailure?.reason ?? ''),
        probeFailure?.reason ?? '未捕获 requestfailed',
      );

      // 4. 运行时反例：外部保留域名同样被阻断；`.invalid` 保证即使隔离失效也不会触达外部服务。
      const externalResult = await requestFromPage(page, EXTERNAL_PROBE_URL);
      await page.waitForTimeout(SETTLE_WAIT_MS);
      const externalFailure = failedRequests.find((entry) => entry.url === EXTERNAL_PROBE_URL);
      checker.check(
        '运行时：外部网络目标的页面请求被拒绝',
        externalResult.startsWith('rejected:'),
        externalResult,
      );
      checker.check(
        '运行时：外部网络目标未产生成功响应',
        !externalResult.startsWith('completed:'),
        externalResult,
      );
      checker.check(
        '运行时：外部网络请求失败原因为隔离层阻断',
        /blocked by web inspector|blockedbyclient/iu.test(externalFailure?.reason ?? ''),
        externalFailure?.reason ?? '未捕获 requestfailed',
      );

      // 5. 页面加载与探测期间，除上述反例外不得出现非白名单请求。
      const probeUrls = new Set([probeUrl, EXTERNAL_PROBE_URL]);
      const unexpected = [];
      for (const url of requests) {
        if (probeUrls.has(url)) continue;
        if (!(await isAllowedTargetUrl(url))) unexpected.push(url);
      }
      checker.check(
        '运行时：页面无未预期的非白名单请求',
        unexpected.length === 0,
        unexpected.slice(0, 5).join(' | '),
      );
      checker.check('运行时：页面无脚本错误', pageErrors.length === 0, pageErrors.slice(0, 5).join(' | '));

      // 证据行：失败原因写入适配器日志，便于复现与报告引用。
      console.log(
        `[e2e-isolation] probe hits=${probe.hits.length} blocked=${probeFailure?.reason ?? '无'} external=${externalFailure?.reason ?? '无'}`,
      );
    } finally {
      await context.close();
      context = null;
    }
  } finally {
    if (context !== null) await context.close().catch(() => undefined);
    if (probe !== null) {
      await closeProbeServer(probe.server).catch((error) => {
        checker.check(
          '隔离探测服务器在检查结束后关闭',
          false,
          `关闭失败：${error?.message ?? error}`,
        );
      });
    }
  }
}
