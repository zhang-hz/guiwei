#!/usr/bin/env node
/**
 * `docs` 适配器：知识文档链接与措辞审计（轻量门禁）。
 *
 * 职责：运行 `scripts/audit/knowledge-docs.mjs`，检查相对链接、时效/进度措辞与文档分层。
 *
 * 边界：不生成 `docs/reference`、不构建 VitePress 站点（由 `docs-full` 适配器在推送与
 * 释放前执行）；不检查外部 URL 可达性与锚点；不手改文档。
 *
 * 依赖方向：Node 脚本使用当前进程的 Node 可执行文件；不导入文档生成器或 VitePress 模块。
 *
 * 关键不变量：
 * - 审计失败即适配器失败，不得跳过；
 * - 每次测试只做只读审计，耗时与仓库文档规模线性相关，不做生成或构建；
 * - 生成物一致性与站点构建结论只来自 `docs-full`，本适配器不产出该证据。
 */

/**
 * docs 适配器定义。
 *
 * 用途：为 `docs` profile 提供日常链接/措辞审计，作为 PR 的必需检查。
 *
 * @remarks
 * - `buildPlan()` 无参数，返回一个审计步骤；
 * - `analyze(logText)` 解析断链数与禁用词数；
 * - 适配器只读文档与生成配置，不写文件、不访问网络。
 *
 * @type {import('../registry.mjs').AdapterDefinition}
 */
export default {
  id: 'docs',
  title: '文档审计',
  summary: '知识文档相对链接与时效/进度措辞审计；代码参考生成与站点构建见 docs-full。',
  status: 'ready',
  timeoutMs: 180_000,
  scopeSupport: false,
  resources: [],
  logFileName: 'docs.log',
  commands: ['node scripts/audit/knowledge-docs.mjs'],
  prerequisites: [],
  notes: [
    '只做链接与措辞审计；docs:code:check 与 VitePress 构建由 docs-full 在推送前执行。',
    '生成物不一致不会在本适配器暴露，发布与推送门禁必须包含 docs-full。',
  ],
  /**
   * 生成文档审计步骤。
   *
   * @returns {import('../registry.mjs').AdapterPlan} 单个审计步骤。
   */
  buildPlan() {
    return {
      steps: [
        {
          label: '知识文档审计（相对链接 + 时效/进度措辞）',
          command: process.execPath,
          args: ['scripts/audit/knowledge-docs.mjs'],
        },
      ],
    };
  },
  /**
   * 解析审计输出中的断链与禁用词数量。
   *
   * @param {string} logText 适配器日志文本。
   * @returns {Record<string, number>} 指标；解析失败时为空对象。
   */
  analyze(logText) {
    const brokenLinks = [...logText.matchAll(/断链：(\d+)/g)].at(-1)?.[1];
    const bannedTerms = [...logText.matchAll(/禁用词：(\d+)/g)].at(-1)?.[1];
    const metrics = {};
    if (brokenLinks !== undefined) metrics.brokenLinks = Number(brokenLinks);
    if (bannedTerms !== undefined) metrics.bannedTerms = Number(bannedTerms);
    return metrics;
  },
};
