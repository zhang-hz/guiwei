/**
 * 契约测试基座配置。
 *
 * 运行方式：`pnpm --filter @guiwei/shared test:contract`
 * （或 `pnpm --filter @guiwei/shared exec vitest run --config test/contract/vitest.config.ts`）。
 *
 * 约束：只读仓库内的 schema 注册表与生成的 OpenAPI 文档；不访问网络/数据库；并发保持 maxWorkers=2。
 */
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/contract/**/*.test.ts'],
    environment: 'node',
    maxWorkers: 2,
    passWithNoTests: false,
  },
});
