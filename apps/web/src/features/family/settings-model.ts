/**
 * 家庭设置页纯逻辑：选项卡集合、URL 解析、各栏草稿差异与保存载荷。
 *
 * 职责：把「五个设置栏目」的标识、顺序、地址与差异判定收敛为纯函数，
 * 页面只负责编排查询与写命令，不在 JSX 里重复比较字段。
 *
 * 边界：不依赖 React/网络；写入仍走 `features/family/mutations`，字段范围与校验
 * 仍以 `features/family/model` 为唯一来源（本模块只组合调用）。
 *
 * 依赖方向：`@guiwei/shared` → `features/family/model` → 本模块 → 设置页/面板组件；
 * 禁止面板各自维护第二套字段比较。
 */

import type {
  FamilyResponse,
  FamilySettings,
  Member,
  PatchFamilyRequest,
} from "@guiwei/shared";

import {
  appearancePatch,
  draftToFamilyPatch,
  familySettingsToDraft,
  type FamilySettingsDraft,
} from "./model";

/** 家庭设置页的选项卡标识；顺序即页签顺序。 */
export type FamilySettingsTabId = "basic" | "appearance" | "ai" | "security" | "data";

/** 单个设置选项卡的展示元数据。 */
export interface FamilySettingsTab {
  id: FamilySettingsTabId;
  /** 页签文字；栏目文字保持短标签。 */
  label: string;
}

/** 五个设置栏目（按任务分类，不按页面堆叠）。 */
export const FAMILY_SETTINGS_TABS: readonly FamilySettingsTab[] = [
  { id: "basic", label: "基本信息" },
  { id: "appearance", label: "外观与材质" },
  { id: "ai", label: "AI 与隐私" },
  { id: "security", label: "账号与安全" },
  { id: "data", label: "数据与恢复" },
] as const;

/** 默认栏目：无 `?tab=` 或取值非法时回到基本信息。 */
export const DEFAULT_FAMILY_SETTINGS_TAB: FamilySettingsTabId = "basic";

/**
 * 解析 URL 中的 `?tab=` 值。
 *
 * @param raw `useSearchParams().get("tab")` 的原始值，可为 null。
 * @returns 合法栏目 id；缺省或非法值回落到基本信息。
 */
export function resolveFamilySettingsTab(raw: string | null | undefined): FamilySettingsTabId {
  const found = FAMILY_SETTINGS_TABS.find((tab) => tab.id === raw);
  return found?.id ?? DEFAULT_FAMILY_SETTINGS_TAB;
}

/**
 * 栏目深链。
 *
 * @param tab 栏目 id。
 * @returns 基本信息使用无查询串的短地址，其余栏目带 `?tab=`，便于分享与刷新恢复。
 */
export function familySettingsTabHref(tab: FamilySettingsTabId): string {
  return tab === DEFAULT_FAMILY_SETTINGS_TAB
    ? "/family/settings"
    : `/family/settings?tab=${tab}`;
}

/** 外观草稿（与家庭设置 `appearance` 子结构同形）。 */
export type AppearanceDraft = FamilySettings["appearance"];

/** 家庭当前保存值 → 基本信息草稿。 */
export function basicSavedDraft(family: FamilyResponse["family"]): FamilySettingsDraft {
  return familySettingsToDraft(family.name, family.settings);
}

/** 家庭当前保存值 → 外观草稿。 */
export function appearanceSavedDraft(family: FamilyResponse["family"]): AppearanceDraft {
  return { ...family.settings.appearance };
}

/** 归一化后比较基本信息草稿（容量点按固定键序输出，避免对象键序影响判定）。 */
function basicDraftSignature(draft: FamilySettingsDraft): string {
  return JSON.stringify({
    name: draft.name.trim(),
    timezone: draft.timezone.trim(),
    profile: draft.capacityDefaultProfile,
    points: Object.keys(draft.capacityPoints)
      .sort()
      .map((key) => [key, draft.capacityPoints[key] ?? 0]),
    lowStock: draft.lowStockEnabled,
    expiring: draft.expiringEnabled,
    inbox: draft.inboxEnabled,
    expiringWarnDays: draft.expiringWarnDays,
    lowRatio: draft.lowRatioPercent,
  });
}

/** 基本信息草稿是否与已保存值不同（决定保存条与未保存圆点）。 */
export function isBasicDraftDirty(
  draft: FamilySettingsDraft,
  saved: FamilySettingsDraft,
): boolean {
  return basicDraftSignature(draft) !== basicDraftSignature(saved);
}

/** 外观草稿是否与已保存值不同。 */
export function isAppearanceDraftDirty(draft: AppearanceDraft, saved: AppearanceDraft): boolean {
  return (
    draft.mood !== saved.mood ||
    draft.glass !== saved.glass ||
    draft.reduceMotion !== saved.reduceMotion
  );
}

/** 基本信息草稿 → PATCH 请求体（名称/时区/容量/提醒）。 */
export function basicDraftPatch(draft: FamilySettingsDraft): PatchFamilyRequest {
  return draftToFamilyPatch(draft);
}

/** 外观草稿 → PATCH 请求体。 */
export function appearanceDraftPatch(draft: AppearanceDraft): PatchFamilyRequest {
  return appearancePatch(draft.mood, draft.glass, draft.reduceMotion);
}

/** AI 与隐私草稿：家庭开关 + 每位成员的 AI 可用性。 */
export interface AiSettingsDraft {
  /** 家庭级 AI 开关。 */
  enabled: boolean;
  /** 成员 id → 该成员是否可使用 AI。 */
  memberAi: Record<string, boolean>;
}

/** 家庭与成员当前保存值 → AI 草稿。 */
export function aiSavedDraft(
  family: FamilyResponse["family"],
  members: readonly Member[],
): AiSettingsDraft {
  return {
    enabled: family.settings.ai.enabled,
    memberAi: Object.fromEntries(members.map((member) => [member.id, member.aiEnabled])),
  };
}

/** 家庭级 AI 开关是否被改动。 */
export function isAiFamilyToggleDirty(
  draft: AiSettingsDraft,
  family: FamilyResponse["family"],
): boolean {
  return draft.enabled !== family.settings.ai.enabled;
}

/** AI 草稿是否与已保存值不同（家庭开关或任一成员可用性）。 */
export function isAiDraftDirty(
  draft: AiSettingsDraft,
  saved: AiSettingsDraft,
): boolean {
  if (draft.enabled !== saved.enabled) return true;
  return Object.keys(saved.memberAi).some(
    (memberId) => draft.memberAi[memberId] !== saved.memberAi[memberId],
  );
}

/** 需要提交成员 AI 变更的成员 id（按成员列表顺序，未变化的成员不发请求）。 */
export function changedAiMemberIds(
  draft: AiSettingsDraft,
  members: readonly Member[],
): string[] {
  return members
    .filter((member) => draft.memberAi[member.id] !== member.aiEnabled)
    .map((member) => member.id);
}
