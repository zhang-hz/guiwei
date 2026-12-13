#!/usr/bin/env node
/**
 * `ui-framework` 适配器：UI 框架硬门禁（层权 / 页面 DIY / 共享组件注册表）。
 *
 * 职责：在 `ops test` profile 内执行 `node scripts/ui-framework-check.mjs --selftest` 与
 * `--baseline`，以仓库基线冻结既有 CSS/TSX 违规、拦截新增违规，并执行不参与冻结的组件
 * 准入规则（REG-06…13）；把报告写到适配器日志，供 `ops test` 报告归档。
 *
 * 边界：不实现规则（规则在 `scripts/ui-framework/`）、不修改源码、不自动更新基线、
 * 不运行构建与浏览器；不把 `--force`/`--update-baseline` 暴露为门禁路径。
 *
 * 依赖方向：只声明命令与元数据；不导入规则模块、apps/web 源码或运行控制层。
 *
 * 关键不变量：
 * - 门禁默认即失败：任何新增未分层样式、页面视觉/间距属性、原生控件、自建第二套共享组件、
 *   未登记共享组件都会使适配器失败；
 * - 先跑规则自检再跑基线门禁：规则退化为空扫描时适配器本身失败；
 * - 组件准入规则（未登记/未审批/自审/单消费视觉/冻结消费/领域组合边界）任何情况下失败；
 * - 基线只降不升；适配器不提供跳过或强制放行参数；
 * - 层顺序由 `styles/layers.css` 与 `apps/web/vite.config.ts` 双源一致校验，构建产物层顺序
 *   与开发态层顺序不可能分叉。
 *
 * @type {import('../registry.mjs').AdapterDefinition}
 */
export default {
  id: 'ui-framework',
  title: 'UI 框架硬门禁',
  summary:
    '级联层权（pages 先于 components）、禁止未分层/!important、页面层属性白名单、TSX DIY 结构、共享组件注册表一致性与组件准入（提案/独立评审/Lead 批准/冻结消费）。',
  status: 'ready',
  timeoutMs: 120_000,
  scopeSupport: false,
  resources: [],
  logFileName: 'ui-framework.log',
  commands: [
    'node scripts/ui-framework-check.mjs --selftest',
    'node scripts/ui-framework-check.mjs --baseline',
  ],
  prerequisites: ['scripts/ui-framework.baseline.json 由维护者显式更新（只降不升）'],
  notes: [
    '默认严格模式任何违规失败；适配器以 --baseline 冻结既有违规，新增违规即失败。',
    '注册表规则 REG-* 不参与基线冻结：未登记共享组件、未审批新增组件、自审、单消费视觉 canonical、冻结组件新消费、领域组合越界、文档未生成均直接失败（REG-01…13）。',
    '不修改源码、不自动更新基线；清空违规后删除基线文件即回到严格模式。',
  ],
  /**
   * 生成硬门禁步骤。
   *
   * @returns {import('../registry.mjs').AdapterPlan} 单个串行步骤。
   */
  buildPlan() {
    return {
      steps: [
        {
          label: '门禁规则自检（命中/放行夹具）',
          command: 'node',
          args: ['scripts/ui-framework-check.mjs', '--selftest'],
        },
        {
          label: 'UI 框架硬门禁（层权/页面 DIY/共享组件注册表）',
          command: 'node',
          args: ['scripts/ui-framework-check.mjs', '--baseline'],
        },
      ],
    };
  },
  /**
   * 从门禁输出解析通过/新增违规计数，写入报告指标。
   *
   * @param {string} logText 适配器日志文本。
   * @returns {Record<string, number>} 指标。
   */
  analyze(logText) {
    const metrics = {};
    const introduced = logText.match(/新增\s*(\d+)\s*条违规/u)?.[1];
    const known = logText.match(/既有\s*(\d+)\s*条/u)?.[1];
    if (introduced !== undefined) metrics.introducedViolations = Number(introduced);
    if (known !== undefined) metrics.knownViolations = Number(known);
    return metrics;
  },
};
