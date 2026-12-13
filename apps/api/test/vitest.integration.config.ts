/**
 * API 集成测试配置。
 *
 * 覆盖范围：`apps/api/test/integration/` 下的集成用例——API 外壳（Problem+JSON、请求上下文、
 * 会话/权限、校验、幂等、ETag、分页、限流、体积限制）、任务路由与 SSE 流。
 *
 * 并发与资源约束：串行（fileParallelism=false、单 fork）；每个测试文件使用独占测试库 schema
 * （经 SSH 隧道的 `guiwei_test`，连接 ≤4），不依赖执行顺序。
 *
 * 定位：根命令暂未 include `apps/*\/test/integration/**`；本配置通过
 * `pnpm --filter @guiwei/api test:integration` 运行，后续由 qa 纳入根集成命令。
 */

import { fileURLToPath } from 'node:url';

import { defineConfig } from 'vitest/config';

/** 仓库根目录：本文件位于 `<repo>/apps/api/test/`。 */
const repoRoot = fileURLToPath(new URL('../../../', import.meta.url));

export default defineConfig({
  root: repoRoot,
  test: {
    include: ['apps/api/test/integration/**/*.test.ts'],
    globalSetup: ['./apps/api/test/support/global-setup.ts'],
    environment: 'node',
    pool: 'forks',
    maxWorkers: 1,
    fileParallelism: false,
    sequence: { concurrent: false },
    testTimeout: 120_000,
    hookTimeout: 60_000,
    teardownTimeout: 30_000,
    passWithNoTests: false,
  },
});
