/**
 * 集成测试 Vitest 配置。
 *
 * 并发与资源约束（来自实现计划 §7 与 AGENTS.md 自动化测试安全）：
 * - 集成测试串行：`fileParallelism=false` 会把并行度压到 1，用 fork 池隔离进程环境；
 * - 数据库连接数由 tests/helpers/test-database.ts 限制在 ≤5；
 * - globalSetup 在跑用例前确认本机测试库可用并回收过期遗留 schema；
 * - 不启用浏览器/网络型全局环境，避免集成测试意外启动重型资源。
 *
 * 收集范围（三种测试组织方式并存，均串行执行）：
 * - `tests/integration/**`：跨包测试基建自检（独立 schema 隔离，见 tests/helpers/test-database.ts）；
 * - `packages/<pkg>/test/integration/**`：包内模块集成测试（迁移/UoW/仓储等，由包自带 test/support
 *   管理数据库连接与 schema 重置）；
 * - `packages/backend/test/media/**`：媒体上传/派生/GC/历史 WebP 迁移集成测试（真实 sharp、
 *   临时 MediaStore 与迁移后的测试库；由本配置与 db profile 统一收集）；
 * - `apps/<app>/test/integration/**`：应用外壳集成测试（API 插件/路由/SSE 等；apps/api 用例自建 fixture，
 *   并注明依赖 `@guiwei/backend` 等 workspace 包的构建产物，跑前需 `pnpm -w build`）。
 * 三类测试连接同一本机测试库、各自隔离，不得互相依赖执行顺序。
 *
 * 定位：本配置文件放在 tests/ 下，根命令 `pnpm -w test:integration` 通过 `--config` 指向它，
 * 与单元测试配置（根 vitest.config.ts）互不影响。
 */

import { fileURLToPath } from 'node:url';

import { defineConfig } from 'vitest/config';

/** 仓库根目录：本文件位于 `<repo>/tests/`。 */
const repoRoot = fileURLToPath(new URL('..', import.meta.url));

export default defineConfig({
  root: repoRoot,
  test: {
    include: [
      'tests/integration/**/*.test.ts',
      'packages/*/test/integration/**/*.test.ts',
      'packages/backend/test/media/**/*.test.ts',
      'apps/*/test/integration/**/*.test.ts',
    ],
    environment: 'node',
    pool: 'forks',
    maxWorkers: 1,
    fileParallelism: false,
    globalSetup: ['tests/setup/global-setup.ts'],
    testTimeout: 30_000,
    hookTimeout: 30_000,
    teardownTimeout: 10_000,
    passWithNoTests: false,
  },
});
