/**
 * 家庭设置页纯逻辑：页签解析、草稿差异与保存载荷。
 *
 * 覆盖「什么时候出现保存条」「切换页签是否算改动」「哪些成员 AI 需要提交」等
 * 无法从组件行为直接断言的规则。
 */
import { describe, expect, it } from "vitest";
import { FamilyResponse, FamilySettings, type Member } from "@guiwei/shared";

import { familySettingsToDraft } from "./model";
import {
  aiSavedDraft,
  appearanceDraftPatch,
  appearanceSavedDraft,
  basicDraftPatch,
  changedAiMemberIds,
  isAiDraftDirty,
  isAiFamilyToggleDirty,
  isAppearanceDraftDirty,
  isBasicDraftDirty,
  resolveFamilySettingsTab,
} from "./settings-model";

function familyFixture(): FamilyResponse["family"] {
  return FamilyResponse.parse({
    family: {
      id: "fam-1",
      name: "林家",
      timezone: "Asia/Shanghai",
      version: 1,
      status: "active",
      deletionScheduledAt: null,
      settings: FamilySettings.parse({}),
      memberCount: 2,
      createdAt: "2026-11-24T00:00:00Z",
    },
  }).family;
}

function memberEntry(id: string, aiEnabled: boolean): Member {
  return {
    id,
    userId: `usr-${id}`,
    displayName: id,
    nickname: null,
    role: "editor",
    aiEnabled,
    isSelf: false,
    joinedAt: "2026-01-01T00:00:00Z",
    initial: id.slice(0, 1),
    color: "#bc6034",
  };
}

describe("设置页签解析", () => {
  it("五个栏目 id 固定，默认回到基本信息", () => {
    expect(resolveFamilySettingsTab(null)).toBe("basic");
    expect(resolveFamilySettingsTab("")).toBe("basic");
    expect(resolveFamilySettingsTab("unknown")).toBe("basic");
    expect(resolveFamilySettingsTab("basic")).toBe("basic");
    expect(resolveFamilySettingsTab("appearance")).toBe("appearance");
    expect(resolveFamilySettingsTab("ai")).toBe("ai");
    expect(resolveFamilySettingsTab("security")).toBe("security");
    expect(resolveFamilySettingsTab("data")).toBe("data");
  });
});

describe("基本信息草稿差异", () => {
  it("未改动（含名称首尾空格）不算脏", () => {
    const family = familyFixture();
    const saved = familySettingsToDraft(family.name, family.settings);
    expect(isBasicDraftDirty(saved, saved)).toBe(false);
    expect(isBasicDraftDirty({ ...saved, name: `  ${saved.name}  ` }, saved)).toBe(false);
  });

  it("名称/时区/容量/提醒任一改动都算脏", () => {
    const family = familyFixture();
    const saved = familySettingsToDraft(family.name, family.settings);
    expect(isBasicDraftDirty({ ...saved, name: "顾家" }, saved)).toBe(true);
    expect(isBasicDraftDirty({ ...saved, timezone: "Asia/Tokyo" }, saved)).toBe(true);
    expect(
      isBasicDraftDirty(
        { ...saved, capacityPoints: { ...saved.capacityPoints, shelf: 12 } },
        saved,
      ),
    ).toBe(true);
    expect(isBasicDraftDirty({ ...saved, lowStockEnabled: !saved.lowStockEnabled }, saved)).toBe(
      true,
    );
    expect(isBasicDraftDirty({ ...saved, expiringWarnDays: saved.expiringWarnDays + 1 }, saved)).toBe(
      true,
    );
  });

  it("保存载荷只含基本信息的可编辑字段", () => {
    const family = familyFixture();
    const saved = familySettingsToDraft(family.name, family.settings);
    const patch = basicDraftPatch({ ...saved, name: "顾家" });
    expect(patch.name).toBe("顾家");
    expect(patch.settings?.appearance).toBeUndefined();
    expect(patch.settings?.ai).toBeUndefined();
  });
});

describe("外观草稿差异", () => {
  it("视觉方向/玻璃/减少动态任一改动都算脏，载荷只含 appearance", () => {
    const family = familyFixture();
    const saved = appearanceSavedDraft(family);
    expect(isAppearanceDraftDirty(saved, saved)).toBe(false);
    expect(isAppearanceDraftDirty({ ...saved, mood: "dusk" }, saved)).toBe(true);
    expect(isAppearanceDraftDirty({ ...saved, reduceMotion: !saved.reduceMotion }, saved)).toBe(
      true,
    );
    expect(appearanceDraftPatch({ ...saved, glass: "reduced" })).toEqual({
      settings: { appearance: { mood: saved.mood, glass: "reduced", reduceMotion: saved.reduceMotion } },
    });
  });
});

describe("AI 草稿差异", () => {
  const family = familyFixture();
  const members = [memberEntry("m-a", true), memberEntry("m-b", false)];

  it("家庭开关与成员可用性改动都算脏", () => {
    const saved = aiSavedDraft(family, members);
    expect(isAiDraftDirty(saved, saved)).toBe(false);
    expect(isAiDraftDirty({ ...saved, enabled: false }, saved)).toBe(true);
    expect(
      isAiDraftDirty({ ...saved, memberAi: { ...saved.memberAi, "m-a": false } }, saved),
    ).toBe(true);
  });

  it("只提交真正变化的成员，且家庭开关单独判定", () => {
    const saved = aiSavedDraft(family, members);
    expect(changedAiMemberIds(saved, members)).toEqual([]);
    expect(isAiFamilyToggleDirty(saved, family)).toBe(false);

    const draft = { ...saved, memberAi: { "m-a": true, "m-b": true } };
    expect(changedAiMemberIds(draft, members)).toEqual(["m-b"]);
  });
});
