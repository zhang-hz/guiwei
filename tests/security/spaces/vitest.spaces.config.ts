/**
 * 空间域真实链路测试配置。
 *
 * 为什么独立：真实链路用例需要真实 PostgreSQL（本机 5432 SSH 隧道，仓库外 secrets）与真实 HTTP 监听；
 * 与单元级 spec 隔离，不进默认单元门禁。集成测试同一时刻只允许一个进程，因此复用根集成测试的
 * globalSetup 运行锁（advisory lock），避免与 `pnpm -w test:integration` 并发重置 schema。
 *
 * 运行（仓库根目录，确保 dev DB 隧道已建立且无其它集成测试在跑）：
 *   pnpm -w exec vitest run --config tests/security/spaces/vitest.spaces.config.ts
 */

import { fileURLToPath } from 'node:url';

import { defineConfig } from 'vitest/config';

/** 仓库根目录：本文件位于 `<repo>/tests/security/spaces/`。 */
const repoRoot = fileURLToPath(new URL('../../../', import.meta.url));

export default defineConfig({
  root: repoRoot,
  test: {
    include: ['tests/security/spaces/**/*.real.test.ts'],
    environment: 'node',
    pool: 'forks',
    maxWorkers: 1,
    fileParallelism: false,
    sequence: { concurrent: false },
    globalSetup: ['tests/setup/global-setup.ts'],
    testTimeout: 120_000,
    hookTimeout: 180_000,
    teardownTimeout: 30_000,
    passWithNoTests: false,
  },
});
