/**
 * API 行为测试基座的独立 Vitest 配置。
 *
 * 为什么不并入根 vitest.config.ts：根单元测试只收集各包 src 下的 *.test.ts，
 * 把 tests/unit 纳入根配置属于工程门禁补齐范围；这里先提供可独立运行的入口，
 * 用于验证 api-client / sse-test 辅助本身（本地 mock server，不依赖后端业务路由与数据库）。
 *
 * 运行：pnpm -w exec vitest run --config tests/vitest.api-baseline.config.ts
 */

import { fileURLToPath } from 'node:url';

import { defineConfig } from 'vitest/config';

/** 仓库根目录：本文件位于 `<repo>/tests/`。 */
const repoRoot = fileURLToPath(new URL('..', import.meta.url));

export default defineConfig({
  root: repoRoot,
  test: {
    include: ['tests/unit/**/*.test.ts'],
    environment: 'node',
    maxWorkers: 1,
    fileParallelism: false,
    testTimeout: 15_000,
    hookTimeout: 15_000,
    passWithNoTests: false,
  },
});
