/**
 * 检索真实链路测试配置（真实 PostgreSQL + 真实 HTTP；globalSetup 复用数据库运行锁）。
 *
 * 运行：
 *   pnpm -w exec vitest run --config tests/security/search/vitest.search.config.ts
 */

import { fileURLToPath } from 'node:url';

import { defineConfig } from 'vitest/config';

/** 仓库根目录：本文件位于 `<repo>/tests/security/search/`。 */
const repoRoot = fileURLToPath(new URL('../../../', import.meta.url));

export default defineConfig({
  root: repoRoot,
  test: {
    include: ['tests/security/search/**/*.real.test.ts'],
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
