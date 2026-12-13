/**
 * Web 单元测试配置。
 *
 * 定位：包内开发命令（`pnpm --filter web test`）使用；与根 `vitest.config.ts` 相同，
 * 覆盖数据层纯 TypeScript 与带 `// @vitest-environment jsdom` 的组件/交互测试。
 * 公开测试门禁只经 `ops test` 的 unit profile（根配置），本文件不作为独立入口。
 */
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["src/**/*.test.{ts,tsx}"],
    reporters: "default",
    // 数据层测试无共享可变状态；单进程串行避免与重型 E2E 抢资源。
    fileParallelism: false,
  },
});
