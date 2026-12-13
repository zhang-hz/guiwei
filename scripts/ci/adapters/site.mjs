#!/usr/bin/env node
/**
 * `site` 适配器：包装 Web 站点生产构建并执行字体产物门禁。
 *
 * 职责：执行 `pnpm --filter web build`（`tsc -b && vite build`），验证站点可构建并
 * 产出静态资源；构建插件已注入首屏字体 preload 并在 closeBundle 调用字体门禁，
 * 这里再以独立步骤重放 `tools/fonts/verify-fonts.mjs`，保证「门禁可单独复现」且
 * 不依赖 Vite 插件内部实现。构建输出写入适配器日志。
 *
 * 边界：不启动预览服务器、不部署、不上传 CDN、不修改构建配置；不把 chunk 体积提示
 * 当作失败（沿用现有构建的退出码）；不负责单元测试与浏览器旅程。
 *
 * 依赖方向：只声明命令与元数据，不导入 Web 源码或 Vite 配置。
 *
 * 关键不变量：使用与本地/CI 相同的 `build` 脚本；不提供跳过类型检查、压缩产物或
 * 字体门禁的快捷路径；字体门禁失败即站点构建失败。
 */

/**
 * site 适配器定义。
 *
 * 用途：为 `ci` profile 提供 Web 站点生产构建与字体产物门禁，验证类型检查、Vite 打包
 * 与字体预算/首屏 preload/文案覆盖约束全部成立。
 *
 * @remarks
 * - `buildPlan()` 不接收上下文，返回「生产构建 → 字体门禁」两个步骤；
 * - 任一步骤启动失败或非 0 退出时适配器失败；chunk 体积提示不改变结论；
 * - 字体门禁只读 dist 与仓库内生成物，不生成字体、不联网；
 * - 无 `analyze`：站点构建只有退出码结论。
 *
 * @type {import('../registry.mjs').AdapterDefinition}
 */
export default {
  id: 'site',
  title: '站点构建',
  summary: 'Web 应用生产构建（tsc -b + vite build）与字体产物门禁。',
  status: 'ready',
  timeoutMs: 600_000,
  scopeSupport: false,
  resources: [],
  logFileName: 'site.log',
  commands: ['pnpm --filter web build', 'node tools/fonts/verify-fonts.mjs'],
  prerequisites: [],
  notes: ['构建只产出本地站点资源，不启动服务、不部署、不刷新 CDN。'],
  /**
   * 生成站点构建步骤。
   *
   * @returns {import('../registry.mjs').AdapterPlan} Web 生产构建与字体门禁步骤。
   */
  buildPlan() {
    return {
      steps: [
        {
          label: 'Web 站点生产构建',
          command: 'pnpm',
          args: ['--filter', 'web', 'build'],
        },
        {
          label: '字体产物门禁（预算/preload/文案覆盖）',
          command: 'node',
          args: ['tools/fonts/verify-fonts.mjs'],
        },
      ],
    };
  },
};
