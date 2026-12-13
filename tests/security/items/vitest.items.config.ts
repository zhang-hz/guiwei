/**
 * 物品域与媒体上传真实链路测试配置。
 *
 * 真实 PostgreSQL + 真实 HTTP 监听（复用 apps/api/test/support/real-link-api-context）：
 * globalSetup 复用 task-51 数据库运行锁；单 fork 串行，避免与 `pnpm -w test:integration` 并发重置 schema。
 *
 * 运行（仓库根目录，确保 dev DB 隧道已建立且无其它集成测试在跑）：
 *   pnpm -w exec vitest run --config tests/security/items/vitest.items.config.ts
 */

import { fileURLToPath } from 'node:url';

import { defineConfig } from 'vitest/config';

/** 仓库根目录：本文件位于 `<repo>/tests/security/items/`。 */
const repoRoot = fileURLToPath(new URL('../../../', import.meta.url));

export default defineConfig({
  root: repoRoot,
  test: {
    include: ['tests/security/items/**/*.real.test.ts'],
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
