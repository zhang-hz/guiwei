import { describe, expect, it } from "vitest";
import type { FamilySettings, Member } from "@guiwei/shared";

import {
  availableRoleTargets,
  canManageFamily,
  canManageMember,
  canRemoveMember,
  draftToFamilyPatch,
  familySettingsToDraft,
  formatDateLabel,
  formatMonthDay,
  invitationStateLabel,
  inviteMetaLabel,
  isPendingInvitation,
  memberRemoveReason,
  memberRoleEditReason,
  validateFamilyName,
  validateFamilySettingsDraft,
  validateInvitationDraft,
  validateTimezone,
} from "./model";

function member(overrides: Partial<Member> & Pick<Member, "id" | "role">): Member {
  return {
    id: overrides.id,
    userId: `u-${overrides.id}`,
    displayName: overrides.displayName ?? overrides.id,
    nickname: null,
    role: overrides.role,
    aiEnabled: true,
    isSelf: overrides.isSelf ?? false,
    joinedAt: "2026-01-01T00:00:00Z",
    initial: "测",
    color: "#bc6034",
  };
}

const SETTINGS: FamilySettings = {
  timezone: "Asia/Shanghai",
  capacity: { defaultProfile: "shelf", points: { shelf: 12 } },
  ai: { enabled: true },
  catalog: { enabled: true },
  inventory: { lowRatio: 0.25, expiringWarnDays: 30, expiredLotPolicy: "warn", lotsEnabledByDefault: false },
  notifications: {
    lowStock: true,
    expiring: true,
    inbox: true,
    borrowDue: true,
    dismissQuietDays: 7,
    quietHours: null,
  },
  appearance: { mood: "porcelain", glass: "full", reduceMotion: false },
  model: { allowFamilyGeneration: true },
};

describe("角色变更矩阵", () => {
  it("owner 可授予 admin/editor/viewer，但不能改自己与 owner", () => {
    expect(availableRoleTargets("owner", member({ id: "m1", role: "editor" }))).toEqual([
      "admin",
      "viewer",
    ]);
    expect(availableRoleTargets("owner", member({ id: "self", role: "owner", isSelf: true }))).toEqual([]);
    expect(availableRoleTargets("owner", member({ id: "other-owner", role: "owner" }))).toEqual([]);
  });

  it("admin 只能调整 editor/viewer，不能授予 admin", () => {
    expect(availableRoleTargets("admin", member({ id: "m1", role: "editor" }))).toEqual(["viewer"]);
    expect(availableRoleTargets("admin", member({ id: "m2", role: "viewer" }))).toEqual(["editor"]);
    expect(availableRoleTargets("admin", member({ id: "m3", role: "admin" }))).toEqual([]);
    expect(availableRoleTargets("admin", member({ id: "m4", role: "owner" }))).toEqual([]);
  });

  it("editor/viewer 不能管理成员", () => {
    expect(availableRoleTargets("editor", member({ id: "m1", role: "viewer" }))).toEqual([]);
    expect(canManageFamily("editor")).toBe(false);
    expect(canManageFamily("admin")).toBe(true);
  });

  it("移除规则：owner 不可移除；admin 不能移除 admin/owner", () => {
    expect(canRemoveMember("owner", member({ id: "a", role: "admin" }))).toBe(true);
    expect(canRemoveMember("owner", member({ id: "o", role: "owner" }))).toBe(false);
    expect(canRemoveMember("admin", member({ id: "a2", role: "admin" }))).toBe(false);
    expect(canRemoveMember("admin", member({ id: "e", role: "editor" }))).toBe(true);
    expect(canRemoveMember("editor", member({ id: "e2", role: "viewer" }))).toBe(false);
  });

  it("canManageMember 与候选角色一致", () => {
    expect(canManageMember("owner", member({ id: "x", role: "viewer" }))).toBe(true);
    expect(canManageMember("viewer", member({ id: "x", role: "viewer" }))).toBe(false);
  });
});

describe("家庭设置校验与映射", () => {
  it("家庭名与 IANA 时区校验", () => {
    expect(validateFamilyName("")).toBeTruthy();
    expect(validateFamilyName("林家")).toBeNull();
    expect(validateTimezone("Asia/Shanghai")).toBeNull();
    expect(validateTimezone("Mars/Olympus")).toBeTruthy();
  });

  it("草稿映射为 PATCH 请求体（name/timezone 顶层，设置深合并）", () => {
    const draft = familySettingsToDraft("林家", SETTINGS);
    draft.name = "新家";
    draft.inboxEnabled = false;
    draft.expiringWarnDays = 45;
    draft.lowRatioPercent = 30;
    const patch = draftToFamilyPatch(draft);
    expect(patch.name).toBe("新家");
    expect(patch.timezone).toBe("Asia/Shanghai");
    expect(patch.settings?.notifications?.inbox).toBe(false);
    expect(patch.settings?.inventory?.expiringWarnDays).toBe(45);
    expect(patch.settings?.inventory?.lowRatio).toBeCloseTo(0.3);
    expect(patch.settings?.capacity?.points).toEqual({ shelf: 12 });
  });

  it("家庭时区缺省时回落到 Asia/Shanghai，而不是提交空串", () => {
    const draft = familySettingsToDraft("林家", { ...SETTINGS, timezone: "" });
    expect(draft.timezone).toBe("Asia/Shanghai");
  });

  it("设置草稿校验范围；临期窗口 0 合法（0 表示不启用）", () => {
    const draft = familySettingsToDraft("林家", SETTINGS);
    expect(validateFamilySettingsDraft(draft)).toEqual({});
    draft.expiringWarnDays = 0;
    expect(validateFamilySettingsDraft(draft).expiringWarnDays).toBeUndefined();
    draft.expiringWarnDays = -1;
    draft.lowRatioPercent = 120;
    const errors = validateFamilySettingsDraft(draft);
    expect(errors.expiringWarnDays).toBeTruthy();
    expect(errors.lowRatioPercent).toBeTruthy();
  });
});

describe("邀请校验与状态", () => {
  it("邀请参数整数范围", () => {
    expect(validateInvitationDraft({ role: "editor", ttlDays: 7, maxUses: 1 })).toEqual({ ok: true });
    expect(validateInvitationDraft({ role: "editor", ttlDays: 0, maxUses: 1 }).ok).toBe(false);
    expect(validateInvitationDraft({ role: "viewer", ttlDays: 7, maxUses: 21 }).ok).toBe(false);
    expect(validateInvitationDraft({ role: "viewer", ttlDays: 7.5, maxUses: 1 }).ok).toBe(false);
  });

  it("状态判定：撤销/用尽/过期/待使用", () => {
    const base = { usedCount: 0, maxUses: 1, expiresAt: "2099-01-01T00:00:00Z", revokedAt: null };
    expect(invitationStateLabel(base)).toBe("待使用");
    expect(invitationStateLabel({ ...base, usedCount: 1 })).toBe("已用尽");
    expect(invitationStateLabel({ ...base, revokedAt: "2026-01-01T00:00:00Z" })).toBe("已撤销");
    expect(invitationStateLabel({ ...base, expiresAt: "2000-01-01T00:00:00Z" })).toBe("已过期");
    expect(inviteMetaLabel({ ...base, role: "viewer" })).toContain("已用 0/1 次");
  });

  it("待处理判定与状态文案同口径：撤销/用尽/过期都不再待处理", () => {
    const base = { usedCount: 0, maxUses: 1, expiresAt: "2099-01-01T00:00:00Z", revokedAt: null };
    expect(isPendingInvitation(base)).toBe(true);
    expect(isPendingInvitation({ ...base, usedCount: 1 })).toBe(false);
    expect(isPendingInvitation({ ...base, revokedAt: "2026-01-01T00:00:00Z" })).toBe(false);
    expect(isPendingInvitation({ ...base, expiresAt: "2000-01-01T00:00:00Z" })).toBe(false);
    // now 可注入：同一有效期在不同时刻结论不同，不依赖真实时钟。
    expect(isPendingInvitation({ ...base, expiresAt: "2026-01-01T00:00:00Z", now: Date.UTC(2025, 0, 1) })).toBe(true);
  });
});

describe("成员管理原因（Sheet 内唯一解释）", () => {
  it("可管理时不返回原因；非管理员只给一句统一原因", () => {
    expect(memberRoleEditReason("owner", member({ id: "m1", role: "editor" }))).toBeNull();
    expect(memberRemoveReason("owner", member({ id: "m1", role: "editor" }))).toBeNull();
    expect(memberRoleEditReason("viewer", member({ id: "m1", role: "editor" }))).toContain(
      "只有家庭管理员",
    );
    expect(memberRemoveReason("editor", member({ id: "m1", role: "viewer" }))).toContain(
      "只有家庭管理员",
    );
  });

  it("owner 与自己的保护原因可读且不重复角色说明", () => {
    expect(memberRoleEditReason("owner", member({ id: "o", role: "owner" }))).toContain(
      "转移所有权",
    );
    expect(memberRemoveReason("owner", member({ id: "o", role: "owner" }))).toContain(
      "不能被移除",
    );
    expect(memberRoleEditReason("owner", member({ id: "me", role: "admin", isSelf: true }))).toContain(
      "自己的角色",
    );
    expect(memberRemoveReason("admin", member({ id: "a2", role: "admin" }))).toContain(
      "只有所有者",
    );
  });
});

describe("日期展示", () => {
  it("创建/加入时间统一为带年份的中文日期（不再用斜杠 MM/DD）", () => {
    expect(formatDateLabel("2026-11-24T00:00:00Z", "Asia/Shanghai")).toBe("2026年11月24日");
    expect(formatMonthDay("2026-01-01T00:00:00Z", "Asia/Shanghai")).toBe("2026年1月1日");
    expect(formatDateLabel("not-a-date")).toBe("时间未知");
  });
});
