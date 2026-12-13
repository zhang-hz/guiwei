/**
 * 后端包单元测试配置。
 *
 * 覆盖范围：`src/**\/*.test.ts`（与源码同目录的工程不变量测试）与 `test/unit/**`（纯函数/配置校验）。
 * 并发约束：默认 `maxWorkers=2`（实现计划 §6 P0、AGENTS.md 自动化测试安全）；不加载数据库与浏览器。
 * 定位：根 `pnpm -w test:unit` 使用仓库级配置；本配置用于后端包内独立运行单元测试。
 */

import { fileURLToPath } from 'node:url';

import { defineConfig } from 'vitest/config';

/** 后端包根目录：本文件位于 `<backend>/test/`。 */
const packageRoot = fileURLToPath(new URL('..', import.meta.url));

export default defineConfig({
  root: packageRoot,
  test: {
    include: ['src/**/*.test.ts', 'test/unit/**/*.test.ts'],
    exclude: ['**/node_modules/**', '**/dist/**', 'test/integration/**'],
    environment: 'node',
    maxWorkers: 2,
    passWithNoTests: false,
  },
});
