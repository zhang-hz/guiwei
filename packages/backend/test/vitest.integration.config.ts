/**
 * 后端包集成测试配置（PostgreSQL 迁移、UoW、锁与超时）。
 *
 * 并发与资源约束（实现计划 §7、AGENTS.md §7、devops 并发建议）：
 * - 串行执行：`fileParallelism=false` 且单 fork，避免多个测试文件同时重建数据库 schema；
 * - 连接数 ≤5：每个测试文件自建连接池上限 4；
 * - 用例超时放宽到 120s：空库全量迁移（60 张表、约 100 个外键）与条件迁移需要数秒；
 * - 数据库只允许本机回环 `guiwei_test`（经 SSH 隧道），由 `test/support/test-database.ts` 校验。
 *
 * 定位：根命令 `pnpm -w test:integration` 通过 `tests/vitest.integration.config.ts` 的 include
 * 覆盖 `packages/*\/test/integration/**`（后端包内迁移/UoW 测试）；本配置保留用于包内独立运行
 * （`pnpm --filter @guiwei/backend test:integration`），两处并发约束保持一致。
 */

import { fileURLToPath } from 'node:url';

import { defineConfig } from 'vitest/config';

/** 后端包根目录：本文件位于 `<backend>/test/`。 */
const packageRoot = fileURLToPath(new URL('..', import.meta.url));

export default defineConfig({
  root: packageRoot,
  test: {
    include: ['test/integration/**/*.test.ts'],
    globalSetup: ['./test/support/global-setup.ts'],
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
