/**
 * 媒体域集成测试配置（真实 PostgreSQL + 本地临时 MediaStore + 真实 sharp）。
 *
 * 并发与资源约束：串行执行（`fileParallelism=false`、单 fork）；每文件连接池 ≤4（满足「连接数 ≤5」）；
 * 测试库只允许本机回环 `guiwei_test`（经 SSH 隧道，见 `test/support/test-database.ts`）。
 *
 * 定位：本配置放在 `test/media/` 下，避免把媒体集成测试混入迁移/UoW 的既有包级配置；
 * 运行：`pnpm --filter @guiwei/backend exec vitest run --config test/media/vitest.config.ts`。
 */
import { fileURLToPath } from 'node:url';

import { defineConfig } from 'vitest/config';

/** 包根目录（test/media/ 的上两级）。 */
const packageRoot = fileURLToPath(new URL('../..', import.meta.url));

export default defineConfig({
  root: packageRoot,
  test: {
    include: ['test/media/**/*.test.ts'],
    globalSetup: ['test/media/global-setup.ts'],
    environment: 'node',
    pool: 'forks',
    maxWorkers: 1,
    fileParallelism: false,
    sequence: { concurrent: false },
    testTimeout: 60_000,
    hookTimeout: 60_000,
    teardownTimeout: 30_000,
    passWithNoTests: false,
  },
});
