import { describe, expect, it } from "vitest";

import manifestRaw from "../../../public/manifest.webmanifest?raw";

import {
  PAGE_ROUTES,
  countRoutesByImplementation,
  matchPageRoute,
  resolveEntryRedirect,
  routeFallbackPath,
} from "./route-table";

describe("路由表元数据", () => {
  it("邀请落地页是真实实现（非占位）", () => {
    expect(matchPageRoute("/join/invite-token")?.id).toBe("join");
    expect(matchPageRoute("/join/invite-token")?.implementation).toBe("screen");
  });

  it("实现状态计数与验收清单一致：28 屏幕 + 0 占位（含标签域 5 路由）", () => {
    expect(countRoutesByImplementation()).toEqual({ screen: 28, placeholder: 0 });
  });

  it("动态段匹配不吞空段与多余段", () => {
    expect(matchPageRoute("/cabinets/abc")?.id).toBe("cabinet");
    expect(matchPageRoute("/cabinets/")).toBeNull();
    expect(matchPageRoute("/cabinets/abc/extra")).toBeNull();
    expect(matchPageRoute("/unknown")).toBeNull();
  });

  it("/import 是 editor+ 的模型生成页，CSV 数据导入不占用该路由", () => {
    const route = matchPageRoute("/import");
    expect(route?.id).toBe("import");
    expect(route?.title).toBe("模型生成");
    expect(route?.permission).toBe("editor");
    expect(route?.implementation).toBe("screen");
  });

  it("标签域 5 条路由的路径/标题/壳层/权限与设计一致", () => {
    expect(matchPageRoute("/scan/code")).toMatchObject({
      id: "scan-code",
      title: "扫标签",
      kind: "push",
      implementation: "screen",
    });
    expect(matchPageRoute("/s/GW-0123-1000123-0")).toMatchObject({
      id: "scan-deeplink",
      title: "标签链接",
      kind: "auth",
      implementation: "screen",
    });
    expect(matchPageRoute("/labels")).toMatchObject({ id: "labels", title: "标签", kind: "push" });
    expect(matchPageRoute("/labels/templates/tpl-1")).toMatchObject({
      id: "label-editor",
      title: "标签模板",
      permission: "editor",
    });
    expect(matchPageRoute("/labels/batch")).toMatchObject({
      id: "label-batch",
      title: "批量打印",
      permission: "editor",
    });
    // `/scan` 与 `/scan/code` 段数不同，精确匹配互不吞路由。
    expect(matchPageRoute("/scan")?.id).toBe("scan");
    expect(matchPageRoute("/scan/code/extra")).toBeNull();
    expect(matchPageRoute("/s/")).toBeNull();
  });

  it("标签路由深链回退：编辑器/批量回标签中心，扫码回找物", () => {
    expect(routeFallbackPath("/labels/templates/tpl-1")).toBe("/labels?tab=templates");
    expect(routeFallbackPath("/labels/batch")).toBe("/labels?tab=templates");
    expect(routeFallbackPath("/scan/code")).toBe("/find");
    expect(routeFallbackPath("/labels")).toBe("/");
  });

  it("/new-cabinet 标题与柜子定义页面一致（editor+ 写页面）", () => {
    const route = matchPageRoute("/new-cabinet");
    expect(route?.title).toBe("柜子定义");
    expect(route?.permission).toBe("editor");
    expect(route?.implementation).toBe("screen");
  });
});

describe("路由访问角色与壳层类型", () => {
  it("写页面要求 editor+，viewer 由守卫渲染权限态（REQ-1270）", () => {
    for (const id of ["rooms", "add", "scan", "import", "new-cabinet"] as const) {
      const route = PAGE_ROUTES.find((entry) => entry.id === id);
      expect(route?.permission).toBe("editor");
      expect(route?.kind).toBe("push");
    }
  });

  it("回收站与管理台要求 admin+（REQ-1204 / REQ-0759）", () => {
    expect(matchPageRoute("/trash")?.permission).toBe("admin");
    expect(matchPageRoute("/trash")?.kind).toBe("push");
    expect(matchPageRoute("/admin")?.permission).toBe("admin");
    expect(matchPageRoute("/admin")?.kind).toBe("workspace");
    expect(matchPageRoute("/admin")?.title).toBe("管理台");
  });

  it("旧管理台路径 /manage 不是页面路由，只作为兼容入口重定向", () => {
    expect(matchPageRoute("/manage")).toBeNull();
    const pageRouteIds: readonly string[] = PAGE_ROUTES.map((route) => route.id);
    expect(pageRouteIds).not.toContain("manage");
  });

  it("/install 与 /inbox 对所有成员可读，壳层为推入页（REQ-0757 / REQ-0758）", () => {
    expect(matchPageRoute("/install")).toMatchObject({
      title: "安装到主屏",
      kind: "push",
      implementation: "screen",
    });
    expect(matchPageRoute("/install")?.permission).toBeUndefined();
    expect(matchPageRoute("/inbox")).toMatchObject({
      title: "待归位",
      kind: "push",
      implementation: "screen",
    });
    expect(matchPageRoute("/inbox")?.permission).toBeUndefined();
  });

  it("/add 支持 barcode/edit 查询串而不改变路由匹配（REQ-0976）", () => {
    // matchPageRoute 只接收 pathname；查询串由页面自行读取。
    expect(matchPageRoute("/add")?.id).toBe("add");
    expect(matchPageRoute("/add")?.implementation).toBe("screen");
  });

  it("认证页无角色权限要求且壳层类型为 auth（REQ-0964）", () => {
    expect(matchPageRoute("/onboarding")?.kind).toBe("auth");
    expect(matchPageRoute("/onboarding")?.permission).toBeUndefined();
    expect(matchPageRoute("/join/token-1")?.kind).toBe("auth");
  });
});

describe("安装清单（REQ-0757）", () => {
  it("manifest 可解析，含 standalone 启动与图标，服务端无需接口", () => {
    const manifest = JSON.parse(manifestRaw) as Record<string, unknown>;
    expect(manifest.name).toContain("归位");
    expect(manifest.short_name).toBe("归位");
    expect(manifest.start_url).toBe("/");
    expect(manifest.scope).toBe("/");
    expect(manifest.display).toBe("standalone");
    expect(manifest.lang).toBe("zh-CN");
    expect(Array.isArray(manifest.icons)).toBe(true);
    expect((manifest.icons as { src: string }[])[0]?.src).toBeTruthy();
  });
});

describe("端入口重定向", () => {
  it("手机/桌面入口固定对应设备档；/manage 兼容跳转到同一 SPA 内的 /admin", () => {
    expect(resolveEntryRedirect("/m")).toEqual({ device: "iphone", to: "/" });
    expect(resolveEntryRedirect("/pc")).toEqual({ device: "desktop", to: "/" });
    expect(resolveEntryRedirect("/manage")).toEqual({ device: "desktop", to: "/admin" });
  });

  it("/admin 是 SPA 内的管理台页面路由，不再是端入口重定向", () => {
    expect(resolveEntryRedirect("/admin")).toBeNull();
    expect(matchPageRoute("/admin")?.id).toBe("admin");
    expect(matchPageRoute("/admin/deep-link")).toBeNull();
  });

  it("平板入口在无窗口环境（SSR/测试）按竖屏兜底，不抛异常", () => {
    expect(resolveEntryRedirect("/pad")).toEqual({ device: "ipad-portrait", to: "/" });
  });

  it("普通页面不是端入口", () => {
    expect(resolveEntryRedirect("/")).toBeNull();
    expect(resolveEntryRedirect("/onboarding")).toBeNull();
  });
});
