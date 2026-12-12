/**
 * 管理台路由模型契约：16 视图顺序/路径/G 序列唯一性/分组与路径匹配。
 *
 * 这些是侧栏、命令面板、快捷键与 E2E 锚点的共同来源，改错一处会同时破坏四处，
 * 因此用单测固定“唯一来源”的语义。
 */
import { describe, expect, it } from "vitest";

import {
  ADMIN_NAV_GROUPS,
  ADMIN_SEQUENCE,
  ADMIN_VIEWS,
  ADMIN_VIEWS_BY_ID,
  adminViewPath,
  matchAdminView,
  matchAdminViewPath,
  resolveAdminSequence,
  viewsInGroup,
  type AdminViewId,
} from "./route-model";

describe("管理台路由模型", () => {
  it("16 个视图按侧栏顺序排列且 id 唯一", () => {
    expect(ADMIN_VIEWS).toHaveLength(16);
    expect(ADMIN_VIEWS.map((view) => view.id)).toEqual([
      "overview",
      "items",
      "low-stock",
      "cabinets",
      "containers",
      "taxonomy",
      "borrows",
      "catalog",
      "models",
      "exchange",
      "members",
      "ops-center",
      "jobs",
      "audit",
      "storage",
      "settings",
    ]);
    expect(new Set(ADMIN_VIEWS.map((view) => view.id)).size).toBe(16);
  });

  it("路径唯一且总览是 index（空路径）", () => {
    const paths = ADMIN_VIEWS.map((view) => view.path);
    expect(new Set(paths).size).toBe(paths.length);
    expect(ADMIN_VIEWS_BY_ID.overview.path).toBe("");
    expect(ADMIN_VIEWS_BY_ID.jobs.path).toBe("ops/jobs");
    expect(ADMIN_VIEWS_BY_ID["ops-center"].path).toBe("ops/center");
    expect(ADMIN_VIEWS.some((view) => view.path === "library")).toBe(false);
  });

  it("发行链入口拆除后，下载图标与 G 序列键只属于导入导出", () => {
    const downloadViews = ADMIN_VIEWS.filter((view) => view.icon === "download").map((view) => view.id);
    expect(downloadViews).toEqual(["exchange"]);
    // 旧「发行链与运行时」的 G 序列键不再保留，避免隐藏快捷键指向已删除视图。
    expect(ADMIN_SEQUENCE["k"]).toBeUndefined();
  });

  it("G 序列第二键唯一，且与视图一一对应", () => {
    const sequences = ADMIN_VIEWS.map((view) => view.sequence);
    expect(new Set(sequences).size).toBe(sequences.length);
    for (const view of ADMIN_VIEWS) {
      expect(view.sequence).not.toBe("");
      expect(resolveAdminSequence(view.sequence.toUpperCase())).toBe(view.id);
    }
    // 设置使用逗号作为序列键，不做字母假设。
    expect(ADMIN_SEQUENCE[","]).toBe("settings");
    expect(resolveAdminSequence("z")).toBeNull();
  });

  it("四个分组顺序固定且覆盖全部视图", () => {
    expect(ADMIN_NAV_GROUPS.map((group) => group.id)).toEqual([
      "workspace",
      "inventory",
      "data",
      "ops",
    ]);
    const grouped = ADMIN_NAV_GROUPS.flatMap((group) =>
      viewsInGroup(group.id).map((view) => view.id),
    );
    expect(grouped).toHaveLength(16);
    expect(new Set(grouped).size).toBe(16);
  });

  it("浏览器完整路径 → 视图：/admin、/admin/、/admin/items 都正确", () => {
    expect(matchAdminViewPath("/admin")?.id).toBe("overview");
    expect(matchAdminViewPath("/admin/")?.id).toBe("overview");
    expect(matchAdminViewPath("/admin/items")?.id).toBe("items");
    // 旧「发行链与运行时」不再是视图：入口拆入导入导出（系统集）与运维中心。
    expect(matchAdminViewPath("/admin/library")).toBeNull();
    expect(matchAdminViewPath("/admin/ops/jobs")?.id).toBe("jobs");
    expect(matchAdminViewPath("/admin/unknown")).toBeNull();
    expect(matchAdminViewPath("/items")).toBeNull();
  });

  it("视图完整路径带 /admin 前缀（同一 SPA 内的绝对路径）", () => {
    expect(adminViewPath(ADMIN_VIEWS_BY_ID.overview)).toBe("/admin");
    expect(adminViewPath(ADMIN_VIEWS_BY_ID.items)).toBe("/admin/items");
    expect(adminViewPath(ADMIN_VIEWS_BY_ID.storage)).toBe("/admin/ops/storage");
    expect(adminViewPath(ADMIN_VIEWS_BY_ID.exchange)).toBe("/admin/exchange");
    expect(adminViewPath(ADMIN_VIEWS_BY_ID["ops-center"])).toBe("/admin/ops/center");
    const fullPaths = ADMIN_VIEWS.map((view) => adminViewPath(view) as string);
    expect(new Set(fullPaths).size).toBe(16);
    expect(fullPaths).not.toContain("/admin/library");
  });

  it("视图内部相对路径匹配保持兼容（matchAdminView 接受带前导斜杠的相对路径）", () => {
    expect(matchAdminView("")?.id).toBe("overview");
    expect(matchAdminView("/")?.id).toBe("overview");
    expect(matchAdminView("/items")?.id).toBe("items");
    expect(matchAdminView("/items/")?.id).toBe("items");
    expect(matchAdminView("/admin/items")).toBeNull();
  });

  it("G 序列键 → 视图 id 覆盖全部视图；未知键返回 null", () => {
    for (const view of ADMIN_VIEWS) {
      const id: AdminViewId = resolveAdminSequence(view.sequence) as AdminViewId;
      expect(id).toBe(view.id);
    }
  });
});
