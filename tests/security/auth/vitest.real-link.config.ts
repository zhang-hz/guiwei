/**
 * 认证/家庭真实链路用例的独立 Vitest 配置。
 *
 * 为什么独立：真实链路用例需要真实 PostgreSQL（走本机 5432 SSH 隧道，连接串只来自仓库外
 * `secrets/db.env`，由后端 test-database 安全解析）与真实 HTTP 监听；与单元级 spec 隔离，
 * 避免误把需要数据库的用例塞进 `tests/unit` 默认门禁。
 *
 * 并发约束：单 fork、串行、同一文件内共享一个 API 实例；每个测试文件独占重建 public schema。
 * 运行方式（仓库根目录，先确保 dev DB 隧道已建立）：
 *   pnpm -w exec vitest run --config tests/security/auth/vitest.real-link.config.ts
 */

import { fileURLToPath } from 'node:url';

import { defineConfig } from 'vitest/config';

/** 仓库根目录：本文件位于 `<repo>/tests/security/auth/`。 */
const repoRoot = fileURLToPath(new URL('../../../', import.meta.url));

export default defineConfig({
  root: repoRoot,
  test: {
    include: ['tests/security/auth/**/*.real.test.ts'],
    environment: 'node',
    pool: 'forks',
    maxWorkers: 1,
    fileParallelism: false,
    sequence: { concurrent: false },
    globalSetup: ['tests/setup/global-setup.ts'],
    testTimeout: 60_000,
    hookTimeout: 120_000,
    teardownTimeout: 30_000,
    passWithNoTests: false,
  },
});
