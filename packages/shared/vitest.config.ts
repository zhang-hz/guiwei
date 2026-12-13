import { defineConfig } from 'vitest/config';

/**
 * 共享契约包的局部单元测试与覆盖率配置。
 *
 * 用途：根 `pnpm -w test:unit` 使用仓库级配置跑全部包的单元测试；
 * 本配置只在包内度量 `packages/shared` 的覆盖率（纯函数与契约的 L1 门禁），
 * 通过 `pnpm --filter @guiwei/shared exec vitest run --coverage` 调用。
 *
 * 约束：测试为 node 环境、不访问网络/数据库/浏览器；并发保持 `maxWorkers=2`，
 * 与其他成员的重型任务（集成测试、浏览器回归）互不争抢资源。
 */
export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    environment: 'node',
    maxWorkers: 2,
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      exclude: [
        'src/**/*.test.ts',
        'src/**/__fixtures__/**',
        'src/index.ts',
        'src/openapi/**',
      ],
      reporter: ['text', 'json-summary'],
      thresholds: {
        lines: 90,
        statements: 90,
        functions: 90,
        branches: 85,
      },
    },
  },
});
