#!/usr/bin/env node
/**
 * `lint` 适配器：包装根 oxlint 全仓检查，并在 fast 下覆盖改动的 Web 源文件。
 *
 * 职责：ci 与 docs 之外的 profile 统一执行 `pnpm -w lint`；fast profile 额外把
 * `apps/web/**` 的现有源文件交给 Web 独立配置的 oxlint（根 lint 不覆盖 apps/web）。
 *
 * 边界：不使用 `--fix`，不修改源码或配置，不增加忽略规则；不把 warning 当 passing
 * 以外的结果（退出码由 oxlint 决定）；不负责类型检查与测试。
 *
 * 依赖方向：只声明命令与元数据；改动文件来自 `context.changes`（`scripts/ci/changes.mjs`），
 * 不直接调用 git 或读取工作树。
 *
 * 关键不变量：
 * - 根 lint 与 Web lint 使用各自配置文件，禁止把两套规则合并执行；
 * - fast 的 Web 检查只针对实际存在且被改动的源文件，删除的文件不传入 oxlint；
 * - 任一 lint 步骤失败，适配器失败；后续步骤仍执行以收集完整问题（continueOnFailure）。
 */

/**
 * lint 适配器定义。
 *
 * 用途：为各 profile 提供根 oxlint 全仓检查，并在 `fast` 下补充 Web 配置对改动文件的检查。
 *
 * @remarks
 * - `buildPlan(context)` 消费 `context.profile` 与 `context.changes.webFiles`；返回按序执行的
 *   lint 步骤，Web 步骤仅在 fast 且存在改动源文件时追加；
 * - 任一步骤失败即适配器失败；步骤标记 `continueOnFailure`，保证一次运行收集根与 Web 两类问题；
 * - `analyze(logText)` 从 oxlint 输出解析 warning/error 数量，解析失败时返回空对象。
 *
 * @type {import('../registry.mjs').AdapterDefinition}
 */
export default {
  id: 'lint',
  title: '静态检查',
  summary: '根 oxlint 全仓检查；fast 额外对改动的 Web 源文件执行 Web 配置检查。',
  status: 'ready',
  timeoutMs: 180_000,
  scopeSupport: true,
  resources: [],
  logFileName: 'lint.log',
  commands: [
    'pnpm -w lint',
    'fast 且改动包含 apps/web 源文件：pnpm --filter web exec oxlint <改动文件>',
  ],
  prerequisites: [],
  notes: ['根 lint 的扫描范围不含 apps/web；Web 源文件的 fast 检查使用 apps/web 的 oxlint 配置。'],
  /**
   * 生成 lint 步骤。
   *
   * @param {import('../registry.mjs').AdapterContext} context 运行上下文。
   * @returns {import('../registry.mjs').AdapterPlan} lint 步骤。
   */
  buildPlan(context) {
    const steps = [
      {
        label: '根 oxlint（全仓）',
        command: 'pnpm',
        args: ['-w', 'lint'],
        continueOnFailure: true,
      },
    ];

    const webFiles = context.changes?.webFiles ?? [];
    if (context.profile === 'fast' && webFiles.length > 0) {
      steps.push({
        label: `Web 改动文件 oxlint（${webFiles.length} 个）`,
        command: 'pnpm',
        args: ['--filter', 'web', 'exec', 'oxlint', ...webFiles],
        continueOnFailure: true,
      });
    }

    return { steps };
  },
  /**
   * 从 oxlint 输出提取 warning/error 数量，写入报告指标；解析失败时返回空对象。
   *
   * @param {string} logText 适配器日志文本。
   * @returns {Record<string, number>} 指标。
   */
  analyze(logText) {
    const warnings = [...logText.matchAll(/(\d+)\s+warnings?/g)].at(-1)?.[1];
    const errors = [...logText.matchAll(/(\d+)\s+errors?/g)].at(-1)?.[1];
    const metrics = {};
    if (warnings !== undefined) metrics.warnings = Number(warnings);
    if (errors !== undefined) metrics.errors = Number(errors);
    return metrics;
  },
};
