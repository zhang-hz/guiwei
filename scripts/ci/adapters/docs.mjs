#!/usr/bin/env node
/**
 * `docs` 适配器：包装知识文档审计、代码参考生成同步与 VitePress 站点构建。
 *
 * 职责：依次运行 `scripts/audit/knowledge-docs.mjs`（相对链接与时效措辞审计）、
 * `pnpm -w docs:code:check`（官方 TypeDoc 生成器重新生成 `docs/reference` 并校验与 Git 记录一致）
 * 与 `pnpm -w docs:build`（VitePress 构建）；三步都执行完再汇总，避免前序失败时丢失后续证据。
 *
 * 边界：不手改文档或 `docs/reference` 生成物；生成与同步只通过官方 `scripts/docs/generate.mjs`
 * 与 `scripts/docs/comment-coverage.mjs`；不检查外部 URL 可达性与锚点；不负责业务代码的 TSDoc
 * 覆盖率之外的文档质量。
 *
 * 依赖方向：Node 脚本使用当前进程的 Node 可执行文件（与 `ops test` 启动版本一致）；
 * 生成与站点构建使用根 pnpm 脚本；不导入文档生成器或 VitePress 模块。
 *
 * 关键不变量：
 * - 审计、生成同步与构建各自贡献退出码，任一失败即适配器失败；
 * - 三步均设置 continueOnFailure，保证一次运行收集全部证据；
 * - 禁止以跳过审计、跳过生成同步或关闭死链检查换取通过；
 * - `docs:code:check` 以 Git 记录为基准；工作树中未提交的生成物变更会被明确报告为失败。
 */

/**
 * docs 适配器定义。
 *
 * 用途：为 `docs` profile 提供「链接/措辞审计 → 代码参考生成同步 → VitePress 构建」的串行门禁，
 * 由注册表登记、由 `runAdapter()` 调用。
 *
 * @remarks
 * - `buildPlan()` 无参数，返回三个 `continueOnFailure` 步骤，确保一次运行尽量收集同类证据；
 * - `buildPlan()` 失败时由运行控制层记为 `plan-error` 并判定适配器失败，不会产生绿灯；
 * - `analyze(logText)` 解析审计与生成器输出中的断链、禁用词、页数与注释覆盖率指标；
 *   解析不到时返回空对象，不影响退出码结论；
 * - 适配器不做写入之外的副作用：不部署、不访问网络、不修改源码。
 *
 * @type {import('../registry.mjs').AdapterDefinition}
 */
export default {
  id: 'docs',
  title: '文档门禁',
  summary: '知识文档链接/措辞审计、代码参考生成同步与 VitePress 站点构建。',
  status: 'ready',
  // 无站点缓存时 VitePress 需重建全量页面（数千 md 与生成页），耗时接近 5 分钟；
  // 上限必须覆盖冷缓存构建，不得靠缓存预热、跳过审计或跳过构建换取通过。
  timeoutMs: 600_000,
  scopeSupport: false,
  resources: [],
  logFileName: 'docs.log',
  commands: [
    'node scripts/audit/knowledge-docs.mjs',
    'pnpm -w docs:code:check',
    'pnpm -w docs:build',
  ],
  prerequisites: ['tools/docs 的 TypeDoc 已安装（pnpm install）'],
  notes: [
    'docs:code:check 由官方生成器重建 docs/reference 并要求与已提交内容一致；禁止手改生成页。',
    '生成同步失败时仍继续执行站点构建，保留「生成物问题」与「站点构建问题」两类证据。',
  ],
  /**
   * 生成文档门禁步骤。
   *
   * @returns {import('../registry.mjs').AdapterPlan} 审计、生成同步与站点构建三个串行步骤。
   */
  buildPlan() {
    return {
      steps: [
        {
          label: '知识文档审计（相对链接 + 时效/进度措辞）',
          command: process.execPath,
          args: ['scripts/audit/knowledge-docs.mjs'],
          continueOnFailure: true,
        },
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
   * 解析审计与代码参考生成输出，写入数量与覆盖率指标。
   *
   * @param {string} logText 适配器日志文本。
   * @returns {Record<string, number>} 指标；解析失败时为空对象。
   */
  analyze(logText) {
    const brokenLinks = [...logText.matchAll(/断链：(\d+)/g)].at(-1)?.[1];
    const bannedTerms = [...logText.matchAll(/禁用词：(\d+)/g)].at(-1)?.[1];
    const referencePages = [...logText.matchAll(/合计：(\d+) 页/g)].at(-1)?.[1];
    const coverage = [...logText.matchAll(/覆盖率 (\d+(?:\.\d+)?)%/g)].at(-1)?.[1];
    const metrics = {};
    if (brokenLinks !== undefined) metrics.brokenLinks = Number(brokenLinks);
    if (bannedTerms !== undefined) metrics.bannedTerms = Number(bannedTerms);
    if (referencePages !== undefined) metrics.referencePages = Number(referencePages);
    if (coverage !== undefined) metrics.commentCoveragePercent = Number(coverage);
    return metrics;
  },
};
