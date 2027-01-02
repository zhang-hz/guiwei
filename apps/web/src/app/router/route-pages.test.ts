/**
 * 首屏 eager 页面契约测试。
 *
 * 覆盖两类不变量：
 * 1. 路由 id 分类完整且互不重叠：设备壳页面全部 eager，唯一工作区页面是 admin；
 * 2. 路由装配与页面元素表不使用 `lazy()` / 动态 `import()` / 旧 chunk 加载器，
 *    保证构建产物不会因路由导航产生新的代码请求。
 *
 * 这里用 `?raw` 检查实现源码，避免为了断言而把全部页面组件（含 three/zxing-wasm）
 * 加载进 Node 单元测试；元素表键覆盖由 TypeScript 的 `Record<EagerPageRouteId, …>` 强制。
 */
import { describe, expect, it } from "vitest";

import routePagesSource from "./route-pages.tsx?raw";
import routesSource from "./routes.tsx?raw";
import { EAGER_PAGE_ROUTE_IDS, WORKSPACE_PAGE_ROUTE_IDS } from "./route-page-ids";
import { PAGE_ROUTES } from "./route-table";

describe("首屏 eager 页面清单", () => {
  it("设备壳页面与工作区页面无重叠地覆盖路由表", () => {
    const deviceIds = PAGE_ROUTES.filter((route) => route.kind !== "workspace").map(
      (route) => route.id,
    );
    const workspaceIds = PAGE_ROUTES.filter((route) => route.kind === "workspace").map(
      (route) => route.id,
    );

    expect([...EAGER_PAGE_ROUTE_IDS].sort()).toEqual([...deviceIds].sort());
    expect([...WORKSPACE_PAGE_ROUTE_IDS].sort()).toEqual([...workspaceIds].sort());

    const covered = new Set<string>([...EAGER_PAGE_ROUTE_IDS, ...WORKSPACE_PAGE_ROUTE_IDS]);
    expect(covered.size).toBe(EAGER_PAGE_ROUTE_IDS.length + WORKSPACE_PAGE_ROUTE_IDS.length);
    expect([...covered].sort()).toEqual(PAGE_ROUTES.map((route) => route.id).sort());
  });

  it("元素表为每个设备壳页面登记了静态元素", () => {
    for (const id of EAGER_PAGE_ROUTE_IDS) {
      // 带连字符的 id 在对象字面量里必须加引号（如 new-cabinet / scan-code / label-editor）。
      const key = id.includes("-") ? `"${id}"` : id;
      expect(routePagesSource, `缺少页面元素：${id}`).toContain(`${key}: <`);
    }
  });

  it("路由装配与页面元素表不使用 lazy/动态 import/旧 chunk 加载器", () => {
    const sources = [
      ["routes.tsx", routesSource],
      ["route-pages.tsx", routePagesSource],
    ] as const;

    for (const [name, source] of sources) {
      expect(source, `${name} 仍包含 React.lazy`).not.toMatch(/\blazy\s*\(/u);
      expect(source, `${name} 仍包含动态 import()`).not.toMatch(/\bimport\s*\(/u);
      expect(source, `${name} 仍引用 PAGE_CHUNK_LOADERS`).not.toContain("PAGE_CHUNK_LOADERS");
    }
  });
});
