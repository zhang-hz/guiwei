/**
 * 成员视图纯逻辑测试：角色可操作性/禁用原因、邀请展示与确认文案。
 *
 * 断言以 `features/family` 的既有角色矩阵为准（owner 不可降级/移除、admin 仅 owner 可授予、
 * 不能操作自己），确保视图只做解释、不另造规则。
 */
import { describe, expect, it } from "vitest";
import { AdminMemberSecurityResponse, type AdminUser, type ApiRole, type Invitation, type Member } from "@guiwei/shared";

import { AppError } from "../../../data/http/app-error";
import {
  accountLifecycleState,
  canInviteMembers,
  describeAdminUserError,
  generateTemporaryPassword,
  formatLastLogin,
  formatMemberTime,
  invitationViewState,
  inviteDraftError,
  inviteDraftFromInvitation,
  inviteRoleLabel,
  matchMemberRow,
  memberActionState,
  memberAuditHref,
  memberRoleDescription,
  memberSecurityDigest,
  removeMemberCopy,
  resumeUserCopy,
  roleChangeCopy,
  rowFromAdminUser,
  rowFromMember,
  suspendUserCopy,
  validateAddUserDraft,
  validateDisplayName,
  validateNewPassword,
  validatePasswordConfirm,
  validateUsername,
} from "./model";

/** 成员夹具。 */
function makeMember(overrides: Partial<Member> = {}): Member {
  return {
    id: "member-1",
    userId: "user-1",
    displayName: "林太",
    nickname: null,
    role: "editor",
    aiEnabled: true,
    isSelf: false,
    joinedAt: "2025-12-01T00:00:00Z",
    initial: "林",
    color: "#C9805C",
    ...overrides,
  };
}

/** 邀请夹具。 */
function makeInvitation(overrides: Partial<Invitation> = {}): Invitation {
  return {
    id: "inv-1",
    role: "editor",
    tokenPrefix: "abcd12",
    expiresAt: "2099-02-01T00:00:00Z",
    maxUses: 1,
    usedCount: 0,
    revokedAt: null,
    createdAt: "2026-01-01T00:00:00Z",
    ...overrides,
  };
}

describe("memberActionState", () => {
  it("owner 可调整非 owner 成员的角色，且不能是当前角色", () => {
    const state = memberActionState("owner", makeMember({ role: "editor" }));
    expect(state.roleOptions.map((option) => option.value)).toEqual(["admin", "viewer"]);
    expect(state.canChangeRole).toBe(true);
    expect(state.roleDisabledReason).toBeNull();
    expect(state.canRemove).toBe(true);
    expect(state.removeDisabledReason).toBeNull();
  });

  it("owner 不能降级 owner（需转移所有权）", () => {
    const state = memberActionState("owner", makeMember({ role: "owner" }));
    expect(state.roleOptions).toEqual([]);
    expect(state.canChangeRole).toBe(false);
    expect(state.roleDisabledReason).toContain("转移所有权");
    expect(state.canRemove).toBe(false);
    expect(state.removeDisabledReason).toContain("最后一位 owner");
  });

  it("admin 不能授予/撤销 admin 角色，也不能移除其他 admin", () => {
    const state = memberActionState("admin", makeMember({ role: "admin" }));
    expect(state.roleOptions).toEqual([]);
    expect(state.roleDisabledReason).toContain("仅 owner");
    expect(state.canRemove).toBe(false);
    expect(state.removeDisabledReason).toContain("其他管理员");
  });

  it("admin 可把 editor 改为 viewer 并移除", () => {
    const state = memberActionState("admin", makeMember({ role: "editor" }));
    expect(state.roleOptions.map((option) => option.value)).toEqual(["viewer"]);
    expect(state.canRemove).toBe(true);
  });

  it("不能操作自己（角色变更与移除都禁用）", () => {
    const state = memberActionState("owner", makeMember({ role: "admin", isSelf: true }));
    expect(state.canChangeRole).toBe(false);
    expect(state.roleDisabledReason).toContain("自己");
    expect(state.canRemove).toBe(false);
    expect(state.removeDisabledReason).toContain("不能移除自己");
  });

  it("editor/viewer 没有成员管理能力", () => {
    for (const actor of ["editor", "viewer"] as ApiRole[]) {
      const state = memberActionState(actor, makeMember());
      expect(state.canChangeRole).toBe(false);
      expect(state.roleDisabledReason).toContain("家庭管理员");
      expect(state.canRemove).toBe(false);
      expect(state.removeDisabledReason).toContain("家庭管理员");
    }
  });

  it("会话角色未就绪时统一说明", () => {
    const state = memberActionState(null, makeMember());
    expect(state.canChangeRole).toBe(false);
    expect(state.roleDisabledReason).toContain("会话");
    expect(state.removeDisabledReason).toContain("会话");
  });

  it("角色说明复用家庭域文案", () => {
    expect(memberRoleDescription("owner")).toContain("全部权限");
    expect(memberRoleDescription("viewer")).toContain("查看");
  });
});

describe("邀请展示与校验", () => {
  it("只有 owner/admin 可以邀请", () => {
    expect(canInviteMembers("owner")).toBe(true);
    expect(canInviteMembers("admin")).toBe(true);
    expect(canInviteMembers("editor")).toBe(false);
    expect(canInviteMembers(null)).toBe(false);
  });

  it("邀请角色文案复用角色表", () => {
    expect(inviteRoleLabel("editor")).toBe("可编辑");
    expect(inviteRoleLabel("viewer")).toBe("只读");
  });

  it("邀请参数校验只接受契约范围", () => {
    expect(inviteDraftError({ role: "editor", ttlDays: 7, maxUses: 1 })).toBeNull();
    expect(inviteDraftError({ role: "editor", ttlDays: 0, maxUses: 1 })).toContain("有效期");
    expect(inviteDraftError({ role: "editor", ttlDays: 7, maxUses: 21 })).toContain("使用次数");
    expect(inviteDraftError({ role: "editor", ttlDays: 7.5, maxUses: 1 })).toContain("有效期");
  });

  it("邀请行展示状态与可撤销性", () => {
    const waiting = invitationViewState(makeInvitation());
    expect(waiting.meta).toContain("可编辑");
    expect(waiting.meta).toContain("已用 0/1");
    expect(waiting.state).toBe("待使用");
    expect(waiting.revocable).toBe(true);

    const revoked = invitationViewState(
      makeInvitation({ revokedAt: "2026-01-02T00:00:00Z" }),
    );
    expect(revoked.state).toBe("已撤销");
    expect(revoked.revocable).toBe(false);

    // 过期/用尽同属终态：只读展示，不提供再次撤销（与家庭页 `isPendingInvitation` 同口径）。
    const expired = invitationViewState(
      makeInvitation({ expiresAt: "2000-01-01T00:00:00Z" }),
    );
    expect(expired.state).toBe("已过期");
    expect(expired.revocable).toBe(false);

    const exhausted = invitationViewState(
      makeInvitation({ maxUses: 1, usedCount: 1 }),
    );
    expect(exhausted.state).toBe("已用尽");
    expect(exhausted.revocable).toBe(false);
  });
});

describe("确认文案", () => {
  it("角色变更文案包含前后角色与生效说明", () => {
    const copy = roleChangeCopy(makeMember({ role: "editor" }), "viewer", "admin");
    expect(copy.title).toContain("只读");
    expect(copy.lines[0]).toBe("林太：可编辑 → 只读");
    expect(copy.subtitle).toContain("管理员");
  });

  it("授予 admin 时补充权限影响说明（仅 owner 可执行）", () => {
    const copy = roleChangeCopy(makeMember({ role: "editor" }), "admin", "owner");
    expect(copy.lines.some((line) => line.includes("仅 owner 可执行"))).toBe(true);
    expect(copy.subtitle).toContain("所有者");
  });

  it("移除文案说明数据保留与最后 owner 保护", () => {
    const copy = removeMemberCopy(makeMember());
    expect(copy.title).toContain("林太");
    expect(copy.lines.join(" ")).toContain("不级联删除");
    expect(copy.lines.join(" ")).toContain("LAST_OWNER_REQUIRED");
  });
});

/** 账号目录夹具。 */
function makeAdminUser(overrides: Partial<AdminUser> = {}): AdminUser {
  return {
    id: "user-1",
    memberId: "member-1",
    displayName: "林太",
    loginId: "lintai",
    role: "editor",
    status: "active",
    lastLoginAt: "2026-11-20T02:00:00Z",
    createdAt: "2025-12-01T00:00:00Z",
    joinedAt: "2025-12-01T00:00:00Z",
    isSelf: false,
    ...overrides,
  };
}

describe("人员表行模型", () => {
  it("账号目录行保留账号列，家庭成员行账号列为空", () => {
    const fromAccount = rowFromAdminUser(makeAdminUser());
    expect(fromAccount).toMatchObject({
      userId: "user-1",
      memberId: "member-1",
      loginId: "lintai",
      status: "active",
      lastLoginAt: "2026-11-20T02:00:00Z",
    });
    const fromMember = rowFromMember(makeMember());
    expect(fromMember).toMatchObject({
      userId: "user-1",
      memberId: "member-1",
      loginId: null,
      status: null,
      lastLoginAt: null,
      role: "editor",
    });
  });

  it("搜索按展示名或用户名匹配，忽略大小写与首尾空白", () => {
    const row = rowFromAdminUser(makeAdminUser());
    expect(matchMemberRow(row, "")).toBe(true);
    expect(matchMemberRow(row, "林")).toBe(true);
    expect(matchMemberRow(row, "LINTAI")).toBe(true);
    expect(matchMemberRow(row, "  lintai  ")).toBe(true);
    expect(matchMemberRow(row, "王五")).toBe(false);
  });
});

describe("最近登录相对时间", () => {
  const now = new Date(2026, 10, 24, 12, 0, 0);

  it("今天/昨天显示时刻，同年显示月日，跨年显示年月日", () => {
    expect(formatLastLogin(new Date(2026, 10, 24, 9, 5, 0).toISOString(), now)).toBe("今天 09:05");
    expect(formatLastLogin(new Date(2026, 10, 23, 21, 10, 0).toISOString(), now)).toBe("昨天 21:10");
    expect(formatLastLogin(new Date(2026, 10, 20, 8, 0, 0).toISOString(), now)).toBe("11月20日");
    expect(formatLastLogin(new Date(2025, 10, 20, 8, 0, 0).toISOString(), now)).toBe(
      "2025年11月20日",
    );
  });

  it("加入时间与最近登录共用同一短格式（今天/昨天/月日），空值显示占位", () => {
    const now = new Date(2026, 10, 25, 19, 30, 0);
    expect(formatMemberTime(new Date(2026, 10, 25, 9, 5, 0).toISOString(), now)).toBe("今天 09:05");
    expect(formatMemberTime(new Date(2026, 10, 24, 21, 10, 0).toISOString(), now)).toBe("昨天 21:10");
    expect(formatMemberTime(new Date(2026, 10, 20, 8, 0, 0).toISOString(), now)).toBe("11月20日");
    expect(formatMemberTime(null, now)).toBe("—");
  });

  it("从未登录与非法值给出确定性兜底", () => {
    expect(formatLastLogin(null, now)).toBe("还没有登录");
    expect(formatLastLogin("not-a-date", now)).toBe("—");
  });
});

describe("账号表单校验", () => {
  it("添加用户：合法草稿通过", () => {
    expect(
      validateAddUserDraft({
        displayName: "王五",
        loginId: "wangwu",
        password: "LongEnoughPass1",
        role: "editor",
      }).ok,
    ).toBe(true);
  });

  it("添加用户：显示名/用户名/密码分别定位字段", () => {
    const missingName = validateAddUserDraft({
      displayName: "   ",
      loginId: "wangwu",
      password: "LongEnoughPass1",
      role: "editor",
    });
    expect(missingName).toMatchObject({ ok: false, field: "displayName" });

    const badLoginId = validateAddUserDraft({
      displayName: "王五",
      loginId: "has space",
      password: "LongEnoughPass1",
      role: "editor",
    });
    expect(badLoginId).toMatchObject({ ok: false, field: "loginId" });

    const shortPassword = validateAddUserDraft({
      displayName: "王五",
      loginId: "wangwu",
      password: "short",
      role: "editor",
    });
    expect(shortPassword).toMatchObject({ ok: false, field: "password" });
  });

  it("用户名/密码边界与提示文案", () => {
    expect(validateUsername("ab")).toMatchObject({ field: "loginId" });
    expect(validateUsername("a".repeat(41))).toMatchObject({ field: "loginId" });
    expect(validateUsername("ok-name")).toBeNull();
    expect(validateNewPassword("12345678901")).toMatchObject({ field: "password" });
    expect(validateNewPassword("123456789012")).toBeNull();
  });
});

describe("账号写入错误文案", () => {
  it("唯一性冲突定位到用户名字段；无 hint 时要求换名或改用邀请", () => {
    const copy = describeAdminUserError(
      new AppError({ code: "CONFLICT", status: 409, title: "CONFLICT" }),
    );
    expect(copy).toEqual({
      field: "loginId",
      message: "这个用户名已被使用，请换一个或改用邀请。",
      hint: null,
    });
  });

  it("409 hint=invite_existing_account 引导改用邀请已有账号（可恢复分支）", () => {
    const copy = describeAdminUserError(
      new AppError({
        code: "CONFLICT",
        status: 409,
        title: "CONFLICT",
        hint: "invite_existing_account",
      }),
    );
    expect(copy.field).toBe("loginId");
    expect(copy.hint).toBe("invite_existing_account");
    expect(copy.message).toContain("邀请已有账号");
  });

  it("字段级 422 透传字段与原因", () => {
    const copy = describeAdminUserError(
      new AppError({
        code: "VALIDATION_FAILED",
        status: 422,
        title: "VALIDATION_FAILED",
        fieldErrors: [{ path: "password", message: "密码至少 12 位" }],
      }),
    );
    expect(copy).toEqual({ field: "password", message: "密码至少 12 位", hint: null });
  });

  it("权限/不存在/限流/网络/服务端错误给出整体原因", () => {
    expect(
      describeAdminUserError(new AppError({ code: "FORBIDDEN", status: 403, title: "FORBIDDEN" })).message,
    ).toContain("家庭所有者");
    expect(
      describeAdminUserError(new AppError({ code: "NOT_FOUND", status: 404, title: "NOT_FOUND" })).message,
    ).toContain("不在家庭里");
    expect(
      describeAdminUserError(new AppError({ code: "RATE_LIMITED", status: 429, title: "RATE_LIMITED" })).message,
    ).toContain("频繁");
    expect(
      describeAdminUserError(new AppError({ code: "NETWORK", status: 0, title: "NETWORK" })).message,
    ).toContain("网络");
    expect(
      describeAdminUserError(new AppError({ code: "INTERNAL", status: 500, title: "INTERNAL" })).message,
    ).toContain("服务");
    expect(describeAdminUserError(new Error("boom")).message).toBe("操作没有完成，请重试。");
  });
});

describe("密码交付防错", () => {
  it("确认密码不一致给字段错误；一致通过", () => {
    expect(validatePasswordConfirm("Aa1234567890", "Aa1234567890")).toBeNull();
    expect(validatePasswordConfirm("Aa1234567890", "Bb1234567890")).toMatchObject({
      field: "password",
    });
  });

  it("生成的一次性交付密码长度 16 且不含易混淆字符", () => {
    const password = generateTemporaryPassword();
    expect(password).toHaveLength(16);
    expect(password).toMatch(/^[a-zA-Z2-9]+$/);
    expect(password).not.toMatch(/[0O1lI]/);
  });
});

describe("账号生命周期与登录安全文案", () => {
  const suspendedRow = {
    displayName: "小满",
    role: "editor" as const,
    status: "suspended" as const,
    isSelf: false,
  };
  const activeRow = { ...suspendedRow, status: "active" as const };

  it("owner 可停用 active、恢复 suspended；本人与 owner 目标给原因", () => {
    const active = accountLifecycleState("owner", activeRow);
    expect(active.canSuspend).toBe(true);
    expect(active.canResume).toBe(false);
    const suspended = accountLifecycleState("owner", suspendedRow);
    expect(suspended.canResume).toBe(true);
    expect(suspended.canSuspend).toBe(false);
    const self = accountLifecycleState("owner", { ...activeRow, isSelf: true });
    expect(self.canSuspend).toBe(false);
    expect(self.suspendDisabledReason).toContain("不能停用自己");
    const admin = accountLifecycleState("admin", activeRow);
    expect(admin.canSuspend).toBe(false);
  });

  it("停用/恢复确认文案写清会话吊销与恢复路径", () => {
    const suspend = suspendUserCopy({ displayName: "小满" });
    expect(suspend.lines.join(" ")).toContain("退出所有设备");
    expect(suspend.lines.join(" ")).toContain("旧会话不会恢复");
    const resume = resumeUserCopy({ displayName: "小满" });
    expect(resume.lines.join(" ")).toContain("重新登录");
    expect(resume.lines.join(" ")).toContain("通知本人");
  });

  it("显示名校验复用 1–40 字符阈值", () => {
    expect(validateDisplayName("  ")).toMatchObject({ field: "displayName" });
    expect(validateDisplayName("小满")).toBeNull();
    expect(validateDisplayName("名".repeat(41))).toMatchObject({ field: "displayName" });
  });

  it("安全摘要：无密码/无 Passkey/无恢复码时标记登录风险", () => {
    const security = AdminMemberSecurityResponse.parse({
      user: {
        id: "user-editor",
        memberId: "member-editor",
        displayName: "小满",
        loginId: "xiaoman",
        role: "editor",
        status: "active",
        lastLoginAt: null,
        createdAt: "2026-01-01T00:00:00Z",
        joinedAt: "2026-01-01T00:00:00Z",
        isSelf: false,
      },
      statusMeta: { changedAt: null, changedByName: null, reason: null },
      sessions: [],
      passkeys: [],
      recovery: { availableCount: 0, format: "none", expiresAt: null },
      passwordSet: false,
    });
    const digest = memberSecurityDigest(security);
    expect(digest.loginRisk).toBe(true);
    expect(digest.text).toContain("无法登录");
  });

  it("重新创建邀请按历史参数推导并收窄到服务端范围", () => {
    const draft = inviteDraftFromInvitation(
      {
        id: "invite-1",
        role: "viewer",
        tokenPrefix: "abcd",
        expiresAt: new Date(Date.now() + 3 * 86_400_000).toISOString(),
        maxUses: 5,
        usedCount: 2,
        revokedAt: null,
        createdAt: new Date(Date.now() - 86_400_000).toISOString(),
      },
      Date.now(),
    );
    expect(draft.role).toBe("viewer");
    expect(draft.ttlDays).toBeGreaterThanOrEqual(1);
    expect(draft.ttlDays).toBeLessThanOrEqual(30);
    expect(draft.maxUses).toBe(3);
    const exhausted = inviteDraftFromInvitation(
      {
        id: "invite-2",
        role: "editor",
        tokenPrefix: "efgh",
        expiresAt: new Date(Date.now() - 86_400_000).toISOString(),
        maxUses: 1,
        usedCount: 1,
        revokedAt: null,
        createdAt: new Date(Date.now() - 2 * 86_400_000).toISOString(),
      },
      Date.now(),
    );
    expect(exhausted.maxUses).toBe(1);
    expect(exhausted.ttlDays).toBeGreaterThanOrEqual(1);
  });

  it("成员审计深链带实体类型与实体 id", () => {
    const href = memberAuditHref("11111111-1111-4111-8111-111111111111");
    expect(href).toContain("/admin/ops/audit?");
    expect(href).toContain("entityType=user");
    expect(href).toContain("entityId=11111111-1111-4111-8111-111111111111");
  });
});
