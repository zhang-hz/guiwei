import { describe, expect, it } from "vitest";

import appProvidersSource from "./AppProviders.tsx?raw";
import sessionSourceSource from "./session-source.ts?raw";

/**
 * 生产数据源边界（REQ-0781）。
 *
 * 生产构建只允许注入 HttpDataSource；演示/内存数据源必须位于 `import.meta.env.DEV`
 * 静态分支，页面与壳层不得直接导入 `data/mock` 夹具。
 */
const pageSources = import.meta.glob(
  [
    "../../screens/**/*.{ts,tsx}",
    "../../features/**/*.{ts,tsx}",
    "../../components/**/*.{ts,tsx}",
    "../../app/**/*.{ts,tsx}",
    "../../platform/**/*.{ts,tsx}",
  ],
  { query: "?raw", import: "default", eager: true },
) as Record<string, string>;

describe("生产装配只使用 HTTP 数据源", () => {
  it("AppProviders 创建 HttpDataSource，预览数据源仅在 DEV 分支引入", () => {
    expect(appProvidersSource).toContain("createHttpDataSource");
    expect(appProvidersSource).toContain("import.meta.env.DEV");
    expect(appProvidersSource).toContain('import("../../data/datasource/dev-preview")');
    expect(appProvidersSource).not.toMatch(/from ["'][^"']*data\/mock["']/);
  });

  it("开发预览会话也在 DEV 静态分支内，生产构建不生成假会话 chunk", () => {
    expect(sessionSourceSource).toContain("import.meta.env.DEV");
    expect(sessionSourceSource).toContain('import("../../data/datasource/memory-datasource")');
    // 动态导入只允许出现在 DEV 判定之后，避免生产包意外包含夹具。
    expect(sessionSourceSource.indexOf("import.meta.env.DEV")).toBeLessThan(
      sessionSourceSource.indexOf('import("../../data/datasource/memory-datasource")'),
    );
  });

  it("页面/功能/壳层源码没有直接导入演示夹具", () => {
    const offenders = Object.entries(pageSources)
      .filter(([path]) => !/\.test\./.test(path))
      .filter(([, source]) => /from\s+["'][^"']*data\/mock["']/.test(source))
      .map(([path]) => path);
    expect(offenders).toEqual([]);
  });
});
