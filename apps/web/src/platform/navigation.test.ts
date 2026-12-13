import { describe, expect, it } from "vitest";

import {
  PRIMARY_NAV,
  SHELL_ENTRIES,
  SIDEBAR_ACTION_ENTRIES,
  SIDEBAR_FOOTER_ENTRIES,
  TAB_PATHS,
  isNavVisible,
  isShellEntryVisible,
  navForRole,
  navForSurface,
} from "./navigation";

describe("PRIMARY_NAV 唯一导航声明", () => {
  it("五个导航入口按表面投影：底部/顶部四个，侧栏五个", () => {
    expect(PRIMARY_NAV.map((item) => item.id)).toEqual(["home", "spaces", "find", "models", "family"]);
    expect(PRIMARY_NAV.map((item) => item.label)).toEqual(["首页", "空间", "找物", "模型", "家庭"]);
    expect(PRIMARY_NAV.map((item) => item.to)).toEqual(["/", "/spaces", "/find", "/models", "/family"]);
    expect(TAB_PATHS).toEqual(["/", "/spaces", "/find", "/models", "/family"]);
    expect(navForSurface("tabbar").map((item) => item.id)).toEqual(["home", "spaces", "find", "family"]);
    expect(navForSurface("tablet-topbar").map((item) => item.id)).toEqual(["home", "spaces", "find", "family"]);
    expect(navForSurface("sidebar").map((item) => item.id)).toEqual(["home", "spaces", "find", "models", "family"]);
  });

  it("导航 id 与路由唯一，首页使用精确匹配", () => {
    expect(new Set(PRIMARY_NAV.map((item) => item.id)).size).toBe(PRIMARY_NAV.length);
    expect(new Set(PRIMARY_NAV.map((item) => item.to)).size).toBe(PRIMARY_NAV.length);
    expect(PRIMARY_NAV.find((item) => item.id === "home")?.end).toBe(true);
  });

  it("三个导航表面都从同一份声明投影，不复制路由", () => {
    for (const surface of ["tabbar", "tablet-topbar", "sidebar"] as const) {
      const items = navForSurface(surface);
      expect(items.length).toBeGreaterThan(0);
      for (const item of items) {
        expect(PRIMARY_NAV).toContain(item);
      }
    }
  });

  it("角色过滤由声明驱动：无 roles 声明的入口对角色未知也可见", () => {
    expect(navForRole(null)).toEqual(
      PRIMARY_NAV.filter((item) => (item.roles ?? []).length === 0),
    );
    expect(navForRole("viewer")).toEqual([...PRIMARY_NAV]);
    expect(
      PRIMARY_NAV.every((item) =>
        (item.roles ?? []).length === 0 || navForRole("viewer").includes(item),
      ),
    ).toBe(true);
  });

  it("isNavVisible 按 roles 缺省语义判定", () => {
    const restricted = PRIMARY_NAV[0];
    expect(isNavVisible(restricted, "viewer")).toBe(true);
    expect(isNavVisible({ ...restricted, roles: ["owner", "admin"] }, "viewer")).toBe(false);
    expect(isNavVisible({ ...restricted, roles: ["owner", "admin"] }, "admin")).toBe(true);
    expect(isNavVisible({ ...restricted, roles: ["owner", "admin"] }, null)).toBe(false);
  });
});

describe("壳层固定入口", () => {
  it("添加入口对 viewer 不可见，对 editor 及以上可见", () => {
    expect(isShellEntryVisible(SHELL_ENTRIES.add, "owner")).toBe(true);
    expect(isShellEntryVisible(SHELL_ENTRIES.add, "admin")).toBe(true);
    expect(isShellEntryVisible(SHELL_ENTRIES.add, "editor")).toBe(true);
    expect(isShellEntryVisible(SHELL_ENTRIES.add, "viewer")).toBe(false);
  });

  it("管理台入口只对 owner/admin 渲染（REQ-1204）", () => {
    expect(isShellEntryVisible(SHELL_ENTRIES.manage, "owner")).toBe(true);
    expect(isShellEntryVisible(SHELL_ENTRIES.manage, "admin")).toBe(true);
    expect(isShellEntryVisible(SHELL_ENTRIES.manage, "editor")).toBe(false);
    expect(isShellEntryVisible(SHELL_ENTRIES.manage, "viewer")).toBe(false);
    expect(SHELL_ENTRIES.manage.to).toBe("/admin");
  });

  it("搜索与安装入口对所有已登录成员可见", () => {
    for (const role of ["owner", "admin", "editor", "viewer"] as const) {
      expect(isShellEntryVisible(SHELL_ENTRIES.search, role)).toBe(true);
      expect(isShellEntryVisible(SHELL_ENTRIES.install, role)).toBe(true);
    }
    // 角色未知（半注册/会话未就绪）：受限入口不可见，避免露出写入口。
    expect(isShellEntryVisible(SHELL_ENTRIES.add, null)).toBe(false);
    expect(isShellEntryVisible(SHELL_ENTRIES.manage, null)).toBe(false);
  });

  it("侧栏操作与页脚入口按声明拆分：个人任务（提醒/账号）进页脚，管理台只在页脚", () => {
    expect(SIDEBAR_ACTION_ENTRIES.map((entry) => entry.id)).toEqual(["add", "search"]);
    expect(SIDEBAR_FOOTER_ENTRIES.map((entry) => entry.id)).toEqual([
      "notifications",
      "account",
      "manage",
      "install",
    ]);
    expect(SHELL_ENTRIES.notifications.to).toBe("/notifications");
    expect(SHELL_ENTRIES.account.to).toBe("/account");
  });
});
