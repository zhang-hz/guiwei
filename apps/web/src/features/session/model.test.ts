import { describe, expect, it } from "vitest";

import { AppError } from "../../data/http/app-error";
import {
  can,
  hasFamilyContext,
  isUnauthorizedError,
  memberDisplayName,
  nextPathFromLocation,
  sanitizeNextPath,
  sessionRole,
} from "./model";

/** 构造最小会话夹具（只依赖需要的字段，避免测试与演示数据耦合）。 */
function sessionWithRole(role: "owner" | "admin" | "editor" | "viewer") {
  return {
    session: { id: "s", createdAt: "2026-01-01T00:00:00Z", expiresAt: "2026-12-31T00:00:00Z" },
    user: { id: "u", loginId: "u", displayName: "测试", timezone: "Asia/Shanghai" },
    family: { id: "f", name: "家", role, ownerUserId: "u" },
    features: { aiEnabled: true, aiAvailable: true, catalogEnabled: true, modelStudio: true },
  };
}

describe("回跳路径安全校验", () => {
  it("只接受站内绝对路径", () => {
    expect(sanitizeNextPath("/spaces?tab=1")).toBe("/spaces?tab=1");
    expect(sanitizeNextPath("//evil.example")).toBe("/");
    expect(sanitizeNextPath("https://evil.example")).toBe("/");
    expect(sanitizeNextPath("/\\evil")).toBe("/");
    expect(sanitizeNextPath(null)).toBe("/");
  });

  it("从当前位置构造 next 并拒绝外部地址", () => {
    expect(nextPathFromLocation("/items", "?id=1")).toBe("/items?id=1");
    expect(nextPathFromLocation("//evil", "")).toBe("/");
  });
});

describe("会话派生与权限判定", () => {
  it("读取角色与家庭上下文", () => {
    expect(sessionRole(sessionWithRole("owner"))).toBe("owner");
    expect(sessionRole(null)).toBeNull();
    expect(hasFamilyContext(sessionWithRole("viewer"))).toBe(true);
    expect(hasFamilyContext(null)).toBe(false);
  });

  it("按共享权限标签判定（owner/admin/editor/viewer 矩阵）", () => {
    for (const role of ["owner", "admin", "editor", "viewer"] as const) {
      expect(can(sessionWithRole(role), "member")).toBe(true);
      expect(can(sessionWithRole(role), "public")).toBe(true);
    }
    expect(can(sessionWithRole("editor"), "editor")).toBe(true);
    expect(can(sessionWithRole("viewer"), "editor")).toBe(false);
    expect(can(sessionWithRole("admin"), "admin")).toBe(true);
    expect(can(sessionWithRole("editor"), "admin")).toBe(false);
    expect(can(sessionWithRole("owner"), "owner")).toBe(true);
    // 会话未知不做拒绝：由会话门负责未认证跳转。
    expect(can(null, "admin")).toBe(true);
  });

  it("会话已就绪但角色未知（半注册/无家庭）：受限权限默认拒绝", () => {
    const halfRegistered = { ...sessionWithRole("viewer"), family: null };
    expect(can(halfRegistered, "member")).toBe(true);
    expect(can(halfRegistered, "editor")).toBe(false);
    expect(can(halfRegistered, "admin")).toBe(false);
    expect(can(halfRegistered, "owner")).toBe(false);
  });

  it("识别 401 类错误", () => {
    expect(isUnauthorizedError(new AppError({ code: "AUTH_REQUIRED", status: 401, title: "x" }))).toBe(true);
    expect(isUnauthorizedError(new AppError({ code: "FORBIDDEN", status: 403, title: "x" }))).toBe(false);
    expect(isUnauthorizedError(new Error("x"))).toBe(false);
  });

  it("成员展示名优先家庭称呼", () => {
    expect(memberDisplayName({ displayName: "林太", nickname: "妈妈" })).toBe("妈妈");
    expect(memberDisplayName({ displayName: "林太", nickname: "  " })).toBe("林太");
  });
});
