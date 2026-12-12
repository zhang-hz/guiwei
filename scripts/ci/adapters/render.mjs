#!/usr/bin/env node
/**
 * `render` 适配器：Clay 编译/渲染回归、21 canonical 基线、golden 同步与渲染器集成测试。
 *
 * 职责：按串行链路验证渲染相关产物：
 * 1. 构建工作区与 Clay 页面运行时（renderer 集成测试的前置）；
 * 2. 运行官方 `build:library`（21 canonical + 3 系统 + 3 包装，27 模型）；
 * 3. 运行官方 `build:golden-manifest` 校验 golden 与当前源内容身份一致（`CLAY_GOLDEN_STALE` 即失败）；
 * 4. 输出 golden 渲染器类型/平台/耗时/确定性摘要；
 * 5. 运行真实 Playwright WebKit 渲染器集成测试（六视图、尺寸、双渲染确定性）；
 * 6. 运行 Clay Library 构建/清单/渲染 dry-run、Worker 形状上下文与 Harness render 契约定向单测。
 *
 * 边界：不在测试中重渲 golden、不降低 DPR/画质、不减少几何或用例换取通过；golden 的官方重渲
 * 路径是 `scripts/clay/render-golden.mjs`，只在显式维护时执行并需记录图片变化。
 *
 * 依赖方向：只声明命令与元数据；不导入 renderer、clay-library 或入口模块。
 *
 * 关键不变量：
 * - 构建与 `build:library` 必须在 golden 校验/测试之前完成；
 * - golden 过期或视图文件/哈希不符时失败，不自动更新基线；
 * - 渲染器集成测试使用真实 Playwright WebKit；报告必须记录软件渲染事实，不能作为硬件帧率证据。
 */

import { fileURLToPath } from 'node:url';

/** golden 摘要脚本。 */
const RENDER_SUMMARY_SCRIPT = fileURLToPath(new URL('../render-summary.mjs', import.meta.url));

/** 定向渲染回归单测文件；不使用 watch 或全量单测。 */
const RENDER_TEST_FILES = [
  'packages/clay-library/src/build.test.ts',
  'packages/clay-library/src/golden-manifest.test.ts',
  'packages/clay-library/src/render-golden.test.ts',
  'packages/backend/src/modules/clay/authoring-render-port.test.ts',
  'packages/harness/src/tools/tool-executor.test.ts',
];

/**
 * render 适配器定义。
 *
 * 用途：为 `render` profile 提供真实渲染链路的门禁，由注册表登记并由运行控制层串行执行。
 *
 * @remarks
 * - `buildPlan()` 不接收上下文，返回固定串行步骤；前序构建失败时后续步骤默认跳过；
 * - golden 校验失败（`CLAY_GOLDEN_STALE`）时明确报告，不自动重渲或手改清单；
 * - 渲染器集成测试在隔离 WebKit 中启动单实例并在脚本内 `finally` 关闭；
 * - `analyze(logText)` 解析渲染器版本/平台/模型与耗时指标；字符串事实写入日志而非数字指标。
 *
 * @type {import('../registry.mjs').AdapterDefinition}
 */
export default {
  id: 'render',
  title: '渲染回归',
  summary: 'Clay 27 模型编译、golden 同步校验、WebKit 六视图集成与渲染端口/Harness 定向单测。',
  status: 'ready',
  timeoutMs: 1_200_000,
  scopeSupport: false,
  resources: ['renderer'],
  logFileName: 'render.log',
  commands: [
    'pnpm -w build',
    'pnpm --filter @guiwei/clay-render build',
    'pnpm --filter @guiwei/renderer build',
    'pnpm --filter @guiwei/clay-library build:library',
    'pnpm --filter @guiwei/clay-library build:golden-manifest',
    'node scripts/ci/render-summary.mjs',
    'node apps/renderer/test/render.integration.mjs',
    'pnpm -w exec vitest run packages/clay-library/src/build.test.ts packages/clay-library/src/golden-manifest.test.ts packages/clay-library/src/render-golden.test.ts packages/backend/src/modules/clay/authoring-render-port.test.ts packages/harness/src/tools/tool-executor.test.ts --maxWorkers=2',
  ],
  prerequisites: [
    'Playwright WebKit 浏览器已安装（pnpm exec playwright install webkit）',
    'Playwright WebKit headless 为软件渲染；硬件帧时间需真机遥测，不能由本 profile 代替',
  ],
  notes: [
    '不重渲 golden；`CLAY_GOLDEN_STALE` 表示源内容已漂移，需显式执行官方 render-golden 并记录图片变化。',
    '渲染器集成测试单实例、无外网、脚本内 finally 关闭；只验证画质不变量与确定性，不把软件渲染帧率当硬件指标。',
    'draw call 与帧时间不在现有 golden 回执中；报告只记录 renderer 回执的 renderMs。',
  ],
  /**
   * 生成渲染回归步骤。
   *
   * @returns {import('../registry.mjs').AdapterPlan} 构建、golden 校验、渲染器集成与定向单测步骤。
   */
  buildPlan() {
    return {
      steps: [
        {
          label: '构建工作区（渲染依赖前置）',
          command: 'pnpm',
          args: ['-w', 'build'],
        },
        {
          label: '构建 Clay 页面运行时',
          command: 'pnpm',
          args: ['--filter', '@guiwei/clay-render', 'build'],
        },
        {
          label: '构建 Renderer 服务',
          command: 'pnpm',
          args: ['--filter', '@guiwei/renderer', 'build'],
        },
        {
          label: '构建 Clay Library（21 canonical + 3 系统 + 3 包装）',
          command: 'pnpm',
          args: ['--filter', '@guiwei/clay-library', 'build:library'],
        },
        {
          label: 'golden 同步校验（build:golden-manifest）',
          command: 'pnpm',
          args: ['--filter', '@guiwei/clay-library', 'build:golden-manifest'],
        },
        {
          label: 'golden 渲染器类型/耗时摘要',
          command: process.execPath,
          args: [RENDER_SUMMARY_SCRIPT],
        },
        {
          label: 'Playwright WebKit 渲染器集成（六视图 + 双渲染确定性）',
          command: process.execPath,
          args: ['apps/renderer/test/render.integration.mjs'],
        },
        {
          label: 'Clay 构建/golden/渲染 dry-run、Worker 形状上下文与 Harness render 契约单测',
          command: 'pnpm',
          args: ['-w', 'exec', 'vitest', 'run', ...RENDER_TEST_FILES, '--maxWorkers=2'],
        },
      ],
    };
  },
  /**
   * 解析渲染与单测日志中的模型、耗时和检查计数。
   *
   * @param {string} logText 适配器日志文本。
   * @returns {Record<string, number>} 指标；解析失败时为空对象。
   */
  analyze(logText) {
    const value = (pattern) => [...logText.matchAll(pattern)].at(-1)?.[1];
    const models = value(/\[render-summary\] models=(\d+)/g);
    const deterministic = value(/\[render-summary\] models=\d+ viewsPerModel=\d+ deterministic=(\d+)/g);
    const renderMsTotal = value(/\[render-summary\] renderMs total=(\d+)/g);
    const renderMsMax = value(/\[render-summary\] renderMs total=\d+ avg=\d+ max=(\d+)/g);
    const passedChecks = [...logText.matchAll(/^PASS\s+/gm)].length;
    const failedChecks = [...logText.matchAll(/^FAIL\s+/gm)].length;
    const testSummary = value(/(?:^|\n)\s*Tests\s+([^\n]+)/g);
    const countKeyword = (summary, keyword) => {
      if (!summary) return 0;
      const match = summary.match(new RegExp(`(\\d+)\\s+${keyword}`));
      return match ? Number(match[1]) : 0;
    };
    const metrics = {};
    if (models !== undefined) metrics.goldenModels = Number(models);
    if (deterministic !== undefined) metrics.deterministicModels = Number(deterministic);
    if (renderMsTotal !== undefined) metrics.renderMsTotal = Number(renderMsTotal);
    if (renderMsMax !== undefined) metrics.renderMsMax = Number(renderMsMax);
    if (passedChecks + failedChecks > 0) {
      metrics.rendererChecksPassed = passedChecks;
      metrics.rendererChecksFailed = failedChecks;
    }
    if (testSummary) {
      metrics.testsPassed = countKeyword(testSummary, 'passed');
      metrics.testsFailed = countKeyword(testSummary, 'failed');
    }
    const canonical = (logText.match(/role=canonical\b/g) ?? []).length;
    const system = (logText.match(/role=system\b/g) ?? []).length;
    const packaging = (logText.match(/role=packaging\b/g) ?? []).length;
    if (canonical + system + packaging > 0) {
      metrics.canonicalModels = canonical;
      metrics.systemModels = system;
      metrics.packagingModels = packaging;
    }
    return metrics;
  },
};
