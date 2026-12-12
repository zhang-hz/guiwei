import { defineConfig } from 'vitest/config';

/**
 * 单元测试工程配置。
 *
 * 覆盖范围：
 * - 各包/应用 `src/` 内与被测代码同目录的 `*.test.ts`（纯函数、领域派生与工程不变量）；
 * - `apps/web` 的 `*.test.tsx` 组件/交互测试：需要 DOM 的文件在首行声明
 *   `// @vitest-environment jsdom`，其余仍按 Node 环境运行；与 `.test.ts` 同属 unit 门禁；
 * - 跨包测试基建的单元用例 `tests/unit/**`（当前为空集合，配置生效以便后续测试直接落入）。
 * 并发约束：默认 `maxWorkers=2`，避免与本机其他重型任务（隔离浏览器回归、数据库集成测试）争抢 CPU 与内存；
 * 需要更高吞吐时由命令行显式覆盖，不修改本默认值。
 * 隔离约束：默认 `node` 环境，禁止在单元测试中启动浏览器、WebGL 或真实数据库；
 * 浏览器旅程走 `tests/e2e/run.mjs` 统一入口，数据库与契约测试使用独立命令与配置。
 */
export default defineConfig({
  test: {
    include: [
      'packages/*/src/**/*.test.ts',
      'apps/*/src/**/*.test.ts',
      'apps/*/src/**/*.test.tsx',
      'tests/unit/**/*.test.ts',
    ],
    exclude: ['**/node_modules/**', '**/dist/**'],
    environment: 'node',
    maxWorkers: 2,
    passWithNoTests: false,
  },
});
