#!/usr/bin/env node
/**
 * `e2e` 适配器：生产站点预览栈 + 隔离 WebKit 的无凭据关键旅程。
 *
 * 职责：运行 `scripts/ci/e2e-session.mjs`，由会话脚本完成 Playwright WebKit 预检、动态回环端口
 * 分配、生产站点构建、`vite preview` 静态栈、唯一隔离浏览器实例，以及按注册顺序串行执行
 * `smoke`/`isolation`/`bundle` 检查；最后核对端口、浏览器锁、WebKit 进程与一次性容器。
 *
 * 边界：不连接后端/数据库，不输入账号或密码，不访问 `.51`、生产或外部网络；不启动第二个浏览器；
 * 不修改隔离策略、业务断言或生产构建配置；不把预览栈等同于完整认证链路 E2E。
 *
 * 依赖方向：只声明元数据与命令；浏览器/服务生命周期与清理核对位于 `scripts/ci/e2e-session.mjs`；
 * 现有旅程由 `tests/e2e/run.mjs` 与 `apps/web/scripts/isolated-browser.mjs` 提供；不导入入口、
 * 注册表或业务源码。
 *
 * 关键不变量：
 * - 浏览器单实例、检查串行、workers=1（入口不是 Playwright Test runner，不存在 worker 并行）；
 * - 只使用动态分配的回环端口，不复用开发/预览默认端口，不使用 `.51`/生产端口与卷；
 * - 旅程不需要凭据；运行日志与所选旅程源码出现凭据模式即失败；
 * - 外部网络与非白名单目标必须被隔离层阻断，探测服务器零命中；
 * - 结束后端口释放、浏览器锁释放、无 WebKit 进程与一次性容器残留，否则按失败处理；
 * - 前置缺失（WebKit 未安装、端口/锁占用）记录 `precondition:` 并退出 4，不伪造通过。
 */

import { fileURLToPath } from 'node:url';

/** 单次运行 E2E 会话脚本；与适配器同属编排层。 */
const E2E_SESSION_SCRIPT = fileURLToPath(new URL('../e2e-session.mjs', import.meta.url));

/**
 * e2e 适配器定义。
 *
 * 用途：为 `e2e` profile 提供真实浏览器旅程门禁；由注册表登记并由运行控制层串行执行。
 *
 * @remarks
 * - `buildPlan(context)` 只生成一个会话步骤，并把 runId 注入会话日志；
 * - 会话脚本负责生产构建、静态预览栈、唯一浏览器实例、旅程串行、安全核对与清理核对；
 * - 认证链路 E2E 需要登录凭据，不进入本适配器；本适配器只运行无凭据旅程；
 * - `analyze(logText)` 解析断言/旅程计数、外部阻断、清理与凭据检查结果；
 * - 失败/超时/清理不完整都按适配器失败处理，不自动重试。
 *
 * @type {import('../registry.mjs').AdapterDefinition}
 */
export default {
  id: 'e2e',
  title: '端到端测试',
  summary: '生产站点预览栈 + 隔离 WebKit 的 smoke/isolation/bundle 串行旅程（无凭据、无后端）。',
  status: 'ready',
  timeoutMs: 1_800_000,
  scopeSupport: false,
  resources: ['browser', 'renderer'],
  logFileName: 'e2e.log',
  commands: [
    'node scripts/ci/e2e-session.mjs',
    'node tests/e2e/run.mjs --server preview --base-url http://127.0.0.1:<动态端口> --check smoke,isolation,bundle',
    '单浏览器（launchIsolatedBrowser）+ workers=1 + 串行检查',
    '清理核对：端口释放、浏览器锁释放、WebKit 进程与一次性容器无残留',
  ],
  prerequisites: [
    'Playwright WebKit 已安装（pnpm --filter web exec playwright install webkit）',
    '动态回环端口可用；隔离浏览器锁空闲',
    'apps/web 生产构建可在本机完成（tsc -b + vite build）',
  ],
  notes: [
    '旅程不输入凭据、不连接后端/数据库；真实 API 与登录链路 E2E 不属于本 profile 的检查集合。',
    'Playwright WebKit headless 为软件渲染，只验证 PWA 壳层、路由语义、网络隔离与生产构建，不冒充硬件帧率。',
    '外部网络与非白名单回环目标必须在发出前被隔离层阻断；检查结束后清理核对不通过即判失败。',
  ],
  /**
   * 生成 E2E 会话步骤。
   *
   * @param {import('../registry.mjs').AdapterContext} context 运行上下文（使用 runId）。
   * @returns {import('../registry.mjs').AdapterPlan} 单次 E2E 会话步骤。
   */
  buildPlan(context) {
    return {
      steps: [
        {
          label: '生产预览栈 + 隔离浏览器关键旅程 + 清理与安全核对',
          command: process.execPath,
          args: [E2E_SESSION_SCRIPT],
          env: { OPS_TEST_RUN_ID: context.runId },
        },
      ],
    };
  },
  /**
   * 解析 E2E 会话日志中的旅程、断言、隔离与清理指标。
   *
   * @param {string} logText 适配器日志文本。
   * @returns {Record<string, number>} 指标；解析失败时为空对象。
   */
  analyze(logText) {
    const value = (pattern) => [...logText.matchAll(pattern)].at(-1)?.[1];
    const passed = value(/assertions passed=(\d+) failed=\d+/g);
    const failed = value(/assertions passed=\d+ failed=(\d+)/g);
    const journeys = value(/journeys passed=(\d+) total=\d+/g);
    const externalBlocked = value(/externalBlocked=(\d+)/g);
    const credentialsAbsent = /credentials=absent/u.test(logText) ? 1 : 0;
    const portReleased = /cleanup port=closed /u.test(logText) ? 1 : 0;
    const browserLockReleased = /browserLock=free /u.test(logText) ? 1 : 0;
    const webkitProcesses = value(/webkitProcesses=(\d+) containers=/g);
    const containers = value(/containers=(\d+)\n/gu);
    const browserInstances = value(/browserInstances=(\d+) workers=/g);
    const workers = value(/browserInstances=\d+ workers=(\d+)/g);
    const metrics = {
      credentialsAbsent,
      externalRequestsBlocked: externalBlocked === undefined ? 0 : Number(externalBlocked),
      portReleased,
      browserLockReleased,
    };
    if (browserInstances !== undefined) metrics.browserInstances = Number(browserInstances);
    if (workers !== undefined) metrics.workers = Number(workers);
    if (passed !== undefined) metrics.assertionsPassed = Number(passed);
    if (failed !== undefined) metrics.assertionsFailed = Number(failed);
    if (journeys !== undefined) metrics.journeysPassed = Number(journeys);
    if (webkitProcesses !== undefined) metrics.webkitProcessesAfter = Number(webkitProcesses);
    if (containers !== undefined) metrics.containersAfter = Number(containers);
    return metrics;
  },
};
