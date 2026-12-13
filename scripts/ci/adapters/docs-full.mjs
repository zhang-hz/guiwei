#!/usr/bin/env node
/**
 * `docs-full` 适配器：代码参考生成同步与 VitePress 站点构建。
 *
 * 职责：运行 `pnpm -w docs:code:check`（TypeDoc 重生成 `docs/reference` 并与 Git 记录比对）
 * 与 `pnpm -w docs:build`（VitePress 全量构建），只由 `release` profile 与推送前检查调用。
 *
 * 边界：不执行链接/措辞审计（由 `docs` 适配器负责）、不手改生成物、不启动预览服务器；
 * 不负责业务代码 TSDoc 覆盖率之外的文档质量。
 *
 * 依赖方向：只声明命令与元数据；生成与构建使用根 pnpm 脚本，不导入文档生成器模块。
 *
 * 关键不变量：
 * - 两步都设置 continueOnFailure，一次运行收集生成物与站点构建两类证据；
 * - `docs:code:check` 以 Git 记录为基准，工作树中未提交的生成物变更直接失败；
 * - 禁止以跳过生成同步、跳过站点构建或预热缓存换取通过。
 */

/**
 * docs-full 适配器定义。
 *
 * 用途：为推送与发布提供一次性的文档生成与站点构建门禁；日常 `docs` profile 不执行。
 *
 * @remarks
 * - `buildPlan()` 无参数，返回「生成同步 → 站点构建」两个串行步骤；
 * - `analyze(logText)` 解析生成页数与注释覆盖率指标，解析失败不影响退出码结论；
 * - 冷缓存构建可能接近 5 分钟，超时预算按最坏情况设置。
 *
 * @type {import('../registry.mjs').AdapterDefinition}
 */
export default {
  id: 'docs-full',
  title: '文档生成与站点构建',
  summary: '代码参考生成同步与 VitePress 站点构建；只在释放与推送前执行。',
  status: 'ready',
  timeoutMs: 600_000,
  scopeSupport: false,
  resources: [],
  logFileName: 'docs-full.log',
  commands: ['pnpm -w docs:code:check', 'pnpm -w docs:build'],
  prerequisites: ['tools/docs 的 TypeDoc 已安装（pnpm install）'],
  notes: [
    'docs:code:check 由官方生成器重建 docs/reference 并要求与已提交内容一致；禁止手改生成页。',
    '生成同步失败时仍继续执行站点构建，保留两类证据。',
    '本适配器不进入 ci/docs profile，避免每次测试都做全量生成与构建。',
  ],
  /**
   * 生成文档生成与构建步骤。
   *
   * @returns {import('../registry.mjs').AdapterPlan} 生成同步与站点构建步骤。
   */
  buildPlan() {
    return {
      steps: [
        {
          label: '代码参考生成同步（docs:code:check）',
          command: 'pnpm',
          args: ['-w', 'docs:code:check'],
          continueOnFailure: true,
        },
        {
          label: 'VitePress 文档站构建',
          command: 'pnpm',
          args: ['-w', 'docs:build'],
          continueOnFailure: true,
        },
      ],
    };
  },
  /**
   * 解析生成页数与注释覆盖率指标。
   *
   * @param {string} logText 适配器日志文本。
   * @returns {Record<string, number>} 指标；解析失败时为空对象。
   */
  analyze(logText) {
    const referencePages = [...logText.matchAll(/合计：(\d+) 页/g)].at(-1)?.[1];
    const coverage = [...logText.matchAll(/覆盖率 (\d+(?:\.\d+)?)%/g)].at(-1)?.[1];
    const metrics = {};
    if (referencePages !== undefined) metrics.referencePages = Number(referencePages);
    if (coverage !== undefined) metrics.commentCoveragePercent = Number(coverage);
    return metrics;
  },
};
