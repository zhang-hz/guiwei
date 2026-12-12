#!/usr/bin/env node
/**
 * `typecheck` 适配器：包装根 TypeScript 检查命令。
 *
 * 职责：执行 `pnpm -w typecheck`（`tsc -b tsconfig.json` 全仓项目引用 +
 * `tsc -p tsconfig.test.json --noEmit` 测试配置），把退出码与输出交给编排器。
 *
 * 边界：不按包拆散类型检查（项目引用需要依赖顺序），不修改 tsconfig，不把 `tsc -b`
 * 改成等价的外部检查器；不负责 lint、单测与构建产物。
 *
 * 依赖方向：只声明命令与元数据，不导入仓库源码或第三方模块；实际执行由
 * `scripts/ci/ops-test.mjs` 统一负责。
 *
 * 关键不变量：fast 与 ci 使用同一命令与同一严格配置，不提供快速跳过或警告降级路径。
 */

/**
 * typecheck 适配器定义。
 *
 * 用途：为 `fast`/`ci` profile 提供全仓 TypeScript 检查，登记后由注册表校验并由运行控制层执行。
 *
 * @remarks
 * - `buildPlan()` 不接收上下文，返回单个根 typecheck 步骤；命令与 `--explain` 展示一致；
 * - 步骤启动失败（命令不存在）或退出码非 0 时，适配器失败并记录日志与失败摘录；
 * - 无 `analyze`：类型检查只有退出码结论，不推断计数。
 *
 * @type {import('../registry.mjs').AdapterDefinition}
 */
export default {
  id: 'typecheck',
  title: '类型检查',
  summary: '全仓 TypeScript 项目引用构建与测试配置类型检查（tsc -b + noEmit）。',
  status: 'ready',
  timeoutMs: 300_000,
  scopeSupport: false,
  resources: [],
  logFileName: 'typecheck.log',
  commands: ['pnpm -w typecheck'],
  prerequisites: [],
  notes: ['类型检查按项目引用顺序覆盖 packages/* 与 apps/{api,worker,cli,renderer}；apps/web 由站点构建单独检查。'],
  /**
   * 生成类型检查步骤。
   *
   * @returns {import('../registry.mjs').AdapterPlan} 单个根 typecheck 步骤。
   */
  buildPlan() {
    return {
      steps: [
        {
          label: '根 typecheck（tsc -b + 测试配置 noEmit）',
          command: 'pnpm',
          args: ['-w', 'typecheck'],
        },
      ],
    };
  },
};
