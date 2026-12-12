#!/usr/bin/env node
/**
 * `e2e` profile 的单次运行会话：生产站点预览栈 + 隔离浏览器关键旅程 + 清理核对。
 *
 * 职责：为一次 `ops test --profile e2e` 提供隔离的浏览器运行环境：
 * 1. 预检 Playwright WebKit 可执行文件、隔离浏览器锁与动态回环端口；
 * 2. 以现有 `tests/e2e/run.mjs --server preview` 构建生产站点、启动 `vite preview`，
 *    由 `launchIsolatedBrowser()` 启动唯一 WebKit headless 实例；
 * 3. 串行运行无需凭据的旅程：`smoke`（PWA 壳层/会话引导）、`isolation`（网络白名单运行时验证）、
 *    `bundle`（生产构建扫描）；
 * 4. 运行结束后核对端口释放、浏览器锁释放、WebKit 进程与一次性容器无残留；
 * 5. 扫描运行日志与所选旅程源码中的凭据模式，任何命中都按失败处理。
 *
 * 边界：不启动第二个浏览器实例，不连接后端/数据库，不输入账号或密码，不访问 `.51`、生产或
 * 外部网络；不修改隔离策略与业务断言；不构建发布产物。真实 API 旅程需要凭据，不进入本 profile。
 *
 * 依赖方向：Node 内置模块、`apps/web` 提供的 `playwright` 包（只读取可执行文件路径与版本）、
 * 隔离浏览器入口导出的锁状态函数，以及现有 `tests/e2e/run.mjs`；不导入 `scripts/ci` 的入口、
 * 注册表或业务源码。
 *
 * 关键不变量：
 * - 子进程以独立进程组启动，超时/信号时先 SIGTERM 整个进程组、宽限后 SIGKILL；
 * - 只使用动态分配的回环端口，不使用 5177/5178 开发默认端口，不占用 `.51` 或 live 服务；
 * - 凭据环境变量与数据库连接变量在派生子进程前被清除，选中旅程不得出现凭据输入；
 * - 清理核对失败、凭据命中或子进程非零退出都返回失败；前置缺失返回退出码 4 并标记
 *   `precondition:`，不伪造通过；
 * - 浏览器实例、服务进程与锁的最终清理由 `tests/e2e/run.mjs` 的 `finally` 负责，本会话只核对
 *   结果并在信号路径补发进程组终止。
 */

import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createConnection, createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** 仓库根目录：本模块位于 `<repo>/scripts/ci/`。 */
const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url)).replace(/[\\/]$/u, '');

/** 现有 E2E 统一入口。 */
const E2E_RUN_SCRIPT = join(REPO_ROOT, 'tests', 'e2e', 'run.mjs');

/** 本 profile 串行运行的旅程；顺序由 `tests/e2e/run.mjs` 的检查注册表决定。 */
const CHECKS = ['smoke', 'isolation', 'bundle'];

/** 子进程总超时；覆盖生产构建、服务启动与全部轻量旅程。 */
const CHILD_TIMEOUT_MS = 600_000;

/** 超时或信号后等待进程自行退出的宽限时间。 */
const KILL_GRACE_MS = 5_000;

/** 端口/进程清理的轮询上限。 */
const CLEANUP_TIMEOUT_MS = 10_000;

/** 隔离浏览器锁文件名；与 `isolated-browser.mjs` 的约定一致。 */
const BROWSER_LOCK_NAME = 'guiwei-isolated-browser.lock';

/** 所选旅程与基座源码；用于检查是否存在凭据输入。 */
const SOURCE_FILES = [
  'tests/e2e/run.mjs',
  'tests/e2e/config.mjs',
  'tests/e2e/server.mjs',
  'tests/e2e/harness.mjs',
  'tests/e2e/device-matrix.mjs',
  'tests/e2e/checks/smoke.mjs',
  'tests/e2e/checks/isolation.mjs',
  'tests/e2e/checks/production-bundle.mjs',
];

/** 凭据模式：只匹配赋值、Cookie 与 Authorization 头，不匹配中文说明文字。 */
const CREDENTIAL_PATTERNS = [
  { label: 'E2E 密码环境变量赋值', pattern: /GUIWEI_E2E_PASSWORD\s*[=:]/iu },
  { label: 'E2E 登录标识环境变量赋值', pattern: /GUIWEI_E2E_LOGIN_ID\s*[=:]/iu },
  { label: '会话 Cookie 值', pattern: /__Host-guiwei_sid=[^;\s]+/iu },
  { label: 'Authorization Bearer 值', pattern: /Authorization:\s*Bearer\s+\S+/iu },
  { label: '密码输入填充', pattern: /\.fill\(\s*[^)]*password/iu },
];

/** 前置条件缺失；入口映射为适配器退出码 4，并按检查失败汇总。 */
class PreconditionError extends Error {
  constructor(message) {
    super(`precondition: ${message}`);
    this.name = 'PreconditionError';
  }
}

/** 当前运行中的子进程；信号路径据此终止整个进程组。 */
let activeChild = null;

/** 输出带统一前缀的会话日志。 */
function log(message) {
  process.stdout.write(`[e2e-session] ${message}\n`);
}

/** 输出错误并保留在 stderr。 */
function logError(message) {
  process.stderr.write(`[e2e-session] ${message}\n`);
}

/** 延迟指定毫秒。 */
function delay(milliseconds) {
  return new Promise((resolvePromise) => setTimeout(resolvePromise, milliseconds));
}

/** 读取 runId；由 e2e 适配器注入，缺失时只用于日志展示。 */
function readRunId() {
  const runId = process.env['OPS_TEST_RUN_ID'] ?? 'manual';
  return /^[A-Za-z0-9-]{1,64}$/u.test(runId) ? runId : 'manual';
}

/**
 * 解析 WebKit 可执行文件路径与 Playwright 版本。
 *
 * @returns {{executablePath: string, playwrightVersion: string, webkitRevision: string}} 运行时事实。
 * @throws {PreconditionError} Playwright 包缺失或 WebKit 未安装时抛出。
 */
function inspectPlaywright() {
  const requireFromWeb = createRequire(join(REPO_ROOT, 'apps', 'web', 'package.json'));
  let playwright;
  try {
    playwright = requireFromWeb('playwright');
  } catch (error) {
    throw new PreconditionError(
      `无法加载 apps/web 的 playwright 包（${error?.message ?? error}）；请先执行 pnpm install。`,
    );
  }
  let playwrightVersion = 'unknown';
  try {
    playwrightVersion = String(requireFromWeb('playwright/package.json').version ?? 'unknown');
  } catch {
    // 版本读取失败不影响可执行文件预检。
  }
  const executablePath = playwright.webkit.executablePath();
  if (!executablePath || !existsSync(executablePath)) {
    throw new PreconditionError(
      `Playwright WebKit 未安装或路径不存在（${executablePath || '空路径'}）；` +
        '请执行 pnpm --filter web exec playwright install webkit。',
    );
  }
  const webkitRevision = /webkit-(\d+)/u.exec(executablePath)?.[1] ?? 'unknown';
  return { executablePath, playwrightVersion, webkitRevision };
}

/**
 * 读取隔离浏览器锁状态。
 *
 * @returns {{state: 'free'|'active'|'stale', reason: string, payload?: Object|null}} 锁状态。
 * @throws {PreconditionError} 隔离浏览器模块不可加载时抛出。
 */
async function readBrowserLockState() {
  let module;
  try {
    module = await import('../../apps/web/scripts/isolated-browser.mjs');
  } catch (error) {
    throw new PreconditionError(`无法加载隔离浏览器入口（${error?.message ?? error}）。`);
  }
  return module.readBrowserLockState();
}

/** 生成锁文件路径；用于失败诊断。 */
function browserLockPath() {
  return join(tmpdir(), BROWSER_LOCK_NAME);
}

/**
 * 在同一回环地址上探测端口是否可连接。
 *
 * @param {string} host 主机名或 IP。
 * @param {number} port 端口。
 * @param {number} [timeoutMs=1000] 连接超时。
 * @returns {Promise<boolean>} 可连接返回 true。
 */
function isPortOpen(host, port, timeoutMs = 1_000) {
  return new Promise((resolvePromise) => {
    const socket = createConnection({ host, port });
    const finish = (open) => {
      socket.destroy();
      resolvePromise(open);
    };
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => finish(true));
    socket.once('timeout', () => finish(false));
    socket.once('error', () => finish(false));
  });
}

/**
 * 动态申请一个回环空闲端口。
 *
 * @returns {Promise<number>} 未占用的端口；不固定为 5177/5178。
 * @throws {PreconditionError} 无法申请端口时抛出。
 */
function allocateFreePort() {
  return new Promise((resolvePromise, reject) => {
    const server = createServer();
    server.unref();
    server.once('error', (error) => {
      reject(new PreconditionError(`无法申请回环端口（${error.message}）。`));
    });
    server.listen({ host: '127.0.0.1', port: 0 }, () => {
      const address = server.address();
      if (address === null || typeof address === 'string') {
        server.close();
        reject(new PreconditionError('回环端口申请未返回 TCP 地址。'));
        return;
      }
      const port = address.port;
      server.close(() => resolvePromise(port));
    });
  });
}

/**
 * 列出当前存在的 WebKit 进程（Linux 使用 `ps`）。
 *
 * @returns {Set<number>|null} 进程号集合；平台不支持或命令不可用时返回 null。
 */
function listWebKitProcesses() {
  if (process.platform === 'win32') return null;
  const result = spawnSync('ps', ['-eo', 'pid=,args='], { encoding: 'utf8', timeout: 10_000 });
  if (result.error || result.status !== 0) return null;
  const pids = new Set();
  for (const line of result.stdout.split('\n')) {
    const match = /^\s*(\d+)\s+(.*)$/u.exec(line);
    if (match === null) continue;
    if (/WebKitWebProcess|WebKitNetworkProcess|MiniBrowser|pw_run\.sh/u.test(match[2])) {
      pids.add(Number(match[1]));
    }
  }
  return pids;
}

/**
 * 列出带 `guiwei.ops-test` 标签的容器。
 *
 * @returns {string[]|null} 容器名列表；Docker 不可用时返回 null。
 */
function listOpsTestContainers() {
  const result = spawnSync(
    'docker',
    ['ps', '-a', '--filter', 'label=guiwei.ops-test', '--format', '{{.Names}}'],
    { encoding: 'utf8', timeout: 10_000 },
  );
  if (result.error || result.status !== 0) return null;
  return result.stdout
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}

/** 终止子进程所在的整个进程组。 */
function killProcessGroup(child, signal) {
  if (!child?.pid) return;
  try {
    process.kill(-child.pid, signal);
  } catch {
    try {
      child.kill(signal);
    } catch {
      // 进程已退出：忽略。
    }
  }
}

/** 构造子进程环境：清除凭据、数据库连接与外部基础地址覆盖。 */
function buildChildEnv() {
  const env = { ...process.env };
  for (const key of Object.keys(env)) {
    if (
      key.startsWith('GUIWEI_E2E_') ||
      key === 'BASE_URL' ||
      key === 'DATABASE_URL' ||
      key === 'DATABASE_URL_TEST' ||
      key === 'GUIWEI_TEST_DATABASE_URL'
    ) {
      delete env[key];
    }
  }
  env.CI = '1';
  env.BROWSER = 'none';
  env.FORCE_COLOR = '0';
  env.NO_COLOR = '1';
  return env;
}

/**
 * 运行子进程并流式写入本会话日志；超时终止整个进程组。
 *
 * @param {string[]} args `tests/e2e/run.mjs` 参数。
 * @param {string} baseUrl 本次运行的基础地址。
 * @returns {Promise<{exitCode: number|null, signal: string|null, timedOut: boolean, output: string}>} 运行结果。
 */
function runE2EChild(args, baseUrl) {
  return new Promise((resolvePromise) => {
    let output = '';
    let timedOut = false;
    let settled = false;
    let killTimer = null;
    let timeoutTimer = null;

    log(`启动 E2E 入口：node tests/e2e/run.mjs ${args.join(' ')}`);
    log(`基础地址：${baseUrl}（动态回环端口，单浏览器、串行）`);

    const child = spawn(process.execPath, [E2E_RUN_SCRIPT, ...args], {
      cwd: REPO_ROOT,
      env: buildChildEnv(),
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: true,
    });
    activeChild = child;

    const append = (chunk) => {
      const text = chunk.toString('utf8');
      process.stdout.write(text);
      if (output.length < 8_000_000) output += text;
    };
    child.stdout.on('data', append);
    child.stderr.on('data', append);

    const finish = (exitCode, signal) => {
      if (settled) return;
      settled = true;
      if (timeoutTimer) clearTimeout(timeoutTimer);
      if (killTimer) clearTimeout(killTimer);
      if (activeChild === child) activeChild = null;
      resolvePromise({ exitCode, signal, timedOut, output });
    };

    timeoutTimer = setTimeout(() => {
      timedOut = true;
      logError(`E2E 子进程超过 ${CHILD_TIMEOUT_MS}ms，终止进程组。`);
      killProcessGroup(child, 'SIGTERM');
      killTimer = setTimeout(() => killProcessGroup(child, 'SIGKILL'), KILL_GRACE_MS);
    }, CHILD_TIMEOUT_MS);

    child.on('error', (error) => {
      logError(`无法启动 E2E 子进程：${error.message}`);
      finish(null, null);
    });
    child.on('close', (code, signal) => finish(code, signal));
  });
}

/** 扫描运行输出中的凭据模式。 */
function scanOutputForCredentials(output) {
  const hits = [];
  for (const { label, pattern } of CREDENTIAL_PATTERNS) {
    if (pattern.test(output)) hits.push(label);
  }
  return hits;
}

/** 扫描所选旅程源码中的凭据输入。 */
function scanSourcesForCredentials() {
  const hits = [];
  for (const relativePath of SOURCE_FILES) {
    const absolutePath = join(REPO_ROOT, relativePath);
    let text;
    try {
      text = readFileSync(absolutePath, 'utf8');
    } catch {
      hits.push(`${relativePath} 不可读`);
      continue;
    }
    for (const { label, pattern } of CREDENTIAL_PATTERNS) {
      if (pattern.test(text)) hits.push(`${relativePath}: ${label}`);
    }
  }
  return hits;
}

/**
 * 等待端口关闭。
 *
 * @param {string} host 主机。
 * @param {number} port 端口。
 * @returns {Promise<boolean>} 在超时前关闭返回 true。
 */
async function waitForPortClosed(host, port) {
  const deadline = Date.now() + CLEANUP_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (!(await isPortOpen(host, port, 300))) return true;
    await delay(250);
  }
  return !(await isPortOpen(host, port, 300));
}

/**
 * 等待指定进程集合消失。
 *
 * @param {Set<number>} baseline 基线进程集合。
 * @returns {Promise<{ok: boolean, remaining: number[]}|null>} 清理结果；无法扫描时返回 null。
 */
async function waitForWebKitProcesses(baseline) {
  const deadline = Date.now() + CLEANUP_TIMEOUT_MS;
  while (Date.now() < deadline) {
    const current = listWebKitProcesses();
    if (current === null) return null;
    const remaining = [...current].filter((pid) => !baseline.has(pid));
    if (remaining.length === 0) return { ok: true, remaining: [] };
    await delay(250);
  }
  const current = listWebKitProcesses();
  if (current === null) return null;
  const remaining = [...current].filter((pid) => !baseline.has(pid));
  return { ok: remaining.length === 0, remaining };
}

/** 从 E2E 输出解析断言与旅程计数。 */
function parseAssertionCounts(output) {
  const assertionsPassed = (output.match(/^PASS\s/gmu) ?? []).length;
  const assertionsFailed = (output.match(/^FAIL\s/gmu) ?? []).length;
  const journeysPassed = (output.match(/----- \S+ 检查通过（/gu) ?? []).length;
  return { assertionsPassed, assertionsFailed, journeysPassed };
}

/** 安装信号处理器：终止 E2E 子进程组并退出。 */
function installSignalHandlers() {
  for (const [signal, code] of [
    ['SIGINT', 130],
    ['SIGTERM', 143],
    ['SIGHUP', 129],
  ]) {
    process.once(signal, () => {
      logError(`收到 ${signal}，终止 E2E 子进程组后退出。`);
      const child = activeChild;
      if (child) {
        killProcessGroup(child, 'SIGTERM');
        setTimeout(() => {
          killProcessGroup(child, 'SIGKILL');
          process.exit(code);
        }, KILL_GRACE_MS);
      }
      process.exit(code);
    });
  }
}

/** 主流程：预检 → 运行旅程 → 清理核对 → 安全扫描 → 汇总。 */
async function main() {
  installSignalHandlers();
  const runId = readRunId();
  const startedAtMs = Date.now();

  log(`runId=${runId} profile=e2e Node=${process.version} platform=${process.platform}-${process.arch}`);

  const playwrightInfo = inspectPlaywright();
  const renderer = `Playwright WebKit ${playwrightInfo.playwrightVersion} (webkit-${playwrightInfo.webkitRevision}) headless 软件渲染`;
  log(`renderer=${renderer}`);
  log('browserInstances=1 workers=1（单实例串行；非 Playwright Test runner）');

  const lockBefore = await readBrowserLockState();
  if (lockBefore.state === 'active') {
    throw new PreconditionError(
      `隔离浏览器锁被占用：${lockBefore.reason}（${browserLockPath()}）；请等待当前浏览器测试结束。`,
    );
  }
  if (lockBefore.state === 'stale') {
    log(`检测到陈旧浏览器锁（${lockBefore.reason}），由子进程启动时回收。`);
  }

  const port = await allocateFreePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  if (port === 5177 || port === 5178) {
    throw new PreconditionError(`动态端口 ${port} 与开发服务默认端口冲突，拒绝使用。`);
  }
  if (await isPortOpen('127.0.0.1', port, 300)) {
    throw new PreconditionError(`动态端口 ${port} 已被占用，拒绝复用既有服务。`);
  }

  const webkitBefore = listWebKitProcesses();
  if (webkitBefore === null) log('清理核对：当前平台无法枚举 WebKit 进程，跳过进程数断言。');
  const containersBefore = listOpsTestContainers();
  if (containersBefore === null) log('清理核对：Docker 不可用，跳过容器断言。');

  let childResult = null;
  let portClosed = false;
  let lockAfter = null;
  let webkitAfter = null;
  let containersAfter = null;
  let credentials = [];
  let sourceHits = [];

  try {
    childResult = await runE2EChild(
      ['--server', 'preview', '--base-url', baseUrl, '--check', CHECKS.join(',')],
      baseUrl,
    );
  } finally {
    // 正常路径由 run.mjs 的 finally 清理；异常路径在这里补发进程组终止，避免服务/浏览器残留。
    if (childResult === null) {
      const child = activeChild;
      if (child) killProcessGroup(child, 'SIGTERM');
      await delay(1_000);
    }

    portClosed = await waitForPortClosed('127.0.0.1', port);
    lockAfter = await readBrowserLockState();
    webkitAfter = webkitBefore === null ? null : await waitForWebKitProcesses(webkitBefore);
    containersAfter = containersBefore === null ? null : listOpsTestContainers();
    credentials = scanOutputForCredentials(childResult?.output ?? '');
    sourceHits = scanSourcesForCredentials();
  }

  const counts = parseAssertionCounts(childResult?.output ?? '');
  const externalBlocked =
    /\[e2e-isolation\] probe hits=0\b/u.test(childResult?.output ?? '') ? 1 : 0;
  const containerResidue =
    containersAfter === null ? 0 : containersAfter.filter((name) => !containersBefore.includes(name)).length;
  const webkitResidue = webkitAfter?.ok === false ? webkitAfter.remaining.length : 0;
  const browserLockResidue = lockAfter?.state === 'free' ? 0 : 1;

  log(
    `assertions passed=${counts.assertionsPassed} failed=${counts.assertionsFailed} ` +
      `journeys passed=${counts.journeysPassed} total=${CHECKS.length}`,
  );
  log(
    `cleanup port=${portClosed ? 'closed' : 'open'} browserLock=${lockAfter?.state ?? 'unknown'} ` +
      `webkitProcesses=${webkitAfter === null ? 'unknown' : String(webkitResidue)} ` +
      `containers=${containersAfter === null ? 'unknown' : String(containerResidue)}`,
  );
  log(`credentials=${credentials.length === 0 && sourceHits.length === 0 ? 'absent' : 'present'}`);
  log(`externalBlocked=${externalBlocked} localAllowed=${childResult?.exitCode === 0 ? 1 : 0}`);

  const problems = [];
  if (childResult === null) problems.push('E2E 子进程未启动或异常中断');
  if (childResult?.timedOut) problems.push(`E2E 子进程超时（${CHILD_TIMEOUT_MS}ms）`);
  if (childResult !== null && childResult.exitCode !== 0) {
    problems.push(`E2E 子进程退出码 ${childResult.exitCode ?? 'null'}${childResult.signal ? `（${childResult.signal}）` : ''}`);
  }
  if (!portClosed) problems.push(`端口仍被占用：${baseUrl}`);
  if (browserLockResidue !== 0) problems.push(`隔离浏览器锁未释放：${browserLockPath()}`);
  if (webkitAfter?.ok === false) problems.push(`WebKit 进程残留：${webkitAfter.remaining.join(',')}`);
  if (containerResidue > 0) {
    problems.push(
      `新增一次性容器残留：${containersAfter.filter((name) => !containersBefore.includes(name)).join(',')}`,
    );
  }
  if (credentials.length > 0) problems.push(`运行日志出现凭据模式：${credentials.join('、')}`);
  if (sourceHits.length > 0) problems.push(`旅程源码出现凭据输入：${sourceHits.join('、')}`);
  if (externalBlocked !== 1) problems.push('隔离网络检查未确认外部请求阻断');

  if (problems.length > 0) {
    for (const problem of problems) logError(problem);
    logError(`结果：失败（耗时 ${Date.now() - startedAtMs}ms）`);
    process.exitCode = 1;
    return;
  }

  log(`webKitExecutable=${playwrightInfo.executablePath}`);
  log(`结果：通过（耗时 ${Date.now() - startedAtMs}ms；浏览器实例 1，workers=1，串行）`);
  process.exitCode = 0;
}

await main().catch((error) => {
  logError(String(error?.message ?? error));
  if (activeChild) killProcessGroup(activeChild, 'SIGTERM');
  process.exitCode = error instanceof PreconditionError ? 4 : 1;
});
