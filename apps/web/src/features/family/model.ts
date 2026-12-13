/**
 * 家庭领域纯逻辑：角色规则、设置校验与展示映射。
 *
 * 权威依据：`05-system-flows.md` §4（成员与角色、权限态文案）、§3.6（邀请）、
 * `data-and-api.md` §6.6/§7.2；权限矩阵来自 `@guiwei/shared/permissions`。
 *
 * 约束：
 * - 角色变更规则（admin 仅 owner 可授予、不能降级/移除 owner）只在模型层实现，
 *   页面与按钮禁用统一调用这些函数；
 * - 设置默认值与阈值校验与共享 `FamilySettings` 对齐，不复制第二套范围；
 * - 不依赖 React/网络，便于单元测试。
 */
import type {
  ApiRole,
  FamilySettings,
  InviteRole,
  Member,
  PatchFamilyRequest,
  PermissionTag,
} from "@guiwei/shared";
import { roleSatisfiesPermission } from "@guiwei/shared/permissions";

import {
  formatAbsoluteDate,
  formatCompactDateTime,
  formatDate,
  formatDateTime as formatDateTimeText,
} from "../../lib/datetime";

/** 角色展示文案。 */
export const ROLE_LABELS: Readonly<Record<ApiRole, string>> = {
  owner: "所有者",
  admin: "管理员",
  editor: "可编辑",
  viewer: "只读",
};

/**
 * 角色说明（成员行副文案）。
 *
 * 一行可读：与角色名合起来是「管理员 · 可管理成员与设置」，
 * 超出列表行宽时由省略号收尾，不换行挤掉徽标。
 */
export const ROLE_DESCRIPTIONS: Readonly<Record<ApiRole, string>> = {
  owner: "拥有全部权限",
  admin: "可管理成员与设置",
  editor: "可编辑物品与空间",
  viewer: "可以查看和找物",
};

/** 角色徽标样式类。 */
export function roleBadgeClass(role: ApiRole): string {
  return `role-badge role-badge--${role}`;
}

/** 当前角色是否具备管理家庭的能力（owner/admin）。 */
export function canManageFamily(role: ApiRole | null): boolean {
  return role !== null && roleSatisfiesPermission(role, "admin");
}

/** 当前角色是否可以执行某权限标签（与共享矩阵一致）。 */
export function canDo(role: ApiRole | null, permission: PermissionTag): boolean {
  return role !== null && roleSatisfiesPermission(role, permission);
}

/** 权限态统一文案（05 §4.4/§4.6）。 */
export const PERMISSION_COPY = {
  genericWrite: "你是只读成员，不能修改。可以让家庭管理员在「家庭 → 成员」里调整权限。",
  invite: "只有家庭管理员可以邀请成员。",
  manageMembers: "只有家庭管理员可以管理成员。",
  settings: "只有家庭管理员可以修改家庭设置。",
  trash: "只有家庭管理员可以彻底删除。",
  manageOnly: "仅限家庭管理员使用。",
  /** 成员 Sheet 内角色不可改时的一句原因（按角色/对象细分，见 `memberRoleEditReason`）。 */
  memberRole: "只有家庭管理员可以修改成员角色。",
  /** 成员 Sheet 内不可移除时的一句原因（按角色/对象细分，见 `memberRemoveReason`）。 */
  memberRemove: "只有家庭管理员可以移除成员。",
} as const;

/** 外观视觉方向展示名（与团队共享设置同源）。 */
export const APPEARANCE_MOOD_LABELS: Readonly<Record<FamilySettings["appearance"]["mood"], string>> = {
  porcelain: "暖瓷",
  studio: "冷光",
  dusk: "暮色",
};

/** 玻璃强度展示名。 */
export const APPEARANCE_GLASS_LABELS: Readonly<Record<FamilySettings["appearance"]["glass"], string>> = {
  full: "完整",
  reduced: "降低",
  opaque: "关闭",
};

/** 外观折叠摘要。 */
export function appearanceSummary(settings: FamilySettings): string {
  const { mood, glass, reduceMotion } = settings.appearance;
  return `${APPEARANCE_MOOD_LABELS[mood]} · ${APPEARANCE_GLASS_LABELS[glass]}玻璃 · ${
    reduceMotion ? "减少动态" : "动态标准"
  }`;
}

/** 可授予的角色（owner 只能通过转移所有权变更，不在此列）。 */
export type GrantableRole = Exclude<ApiRole, "owner">;

/**
 * 可授予某成员的角色目标集合。
 *
 * 规则（05 §4.2）：
 * - 不能修改自己（转移所有权走独立动作）；
 * - owner 不可被降级或移除；
 * - owner 可授予 admin/editor/viewer；admin 只能把 editor/viewer 设为 editor/viewer（不能创建/提升 admin、
 *   不能调整其他 admin 或 owner）；
 * - 角色不变时不出现在候选里（避免无意义写请求）。
 */
export function availableRoleTargets(
  actor: ApiRole | null,
  target: Pick<Member, "role" | "isSelf">,
): GrantableRole[] {
  if (actor === null) return [];
  if (target.isSelf || target.role === "owner") return [];
  // admin 之间不能互相调整：admin 角色仅 owner 可授予与撤销。
  if (actor === "admin" && target.role === "admin") return [];
  const options: GrantableRole[] =
    actor === "owner" ? ["admin", "editor", "viewer"] : actor === "admin" ? ["editor", "viewer"] : [];
  return options.filter((role) => role !== target.role);
}

/** 当前角色是否可管理成员（owner/admin 且不是自己、不是 owner）。 */
export function canManageMember(actor: ApiRole | null, target: Pick<Member, "role" | "isSelf">): boolean {
  return availableRoleTargets(actor, target).length > 0;
}

/** 当前角色是否可移除某成员（owner 不可移除；admin 不可移除 admin/owner）。 */
export function canRemoveMember(actor: ApiRole | null, target: Pick<Member, "role" | "isSelf">): boolean {
  if (actor === null || target.isSelf || target.role === "owner") return false;
  if (actor === "owner") return true;
  if (actor === "admin") return target.role === "editor" || target.role === "viewer";
  return false;
}

/**
 * 当前成员是否可以退出家庭（05 §4.2「退出家庭」）。
 *
 * owner 必须先转移所有权：服务端会返回 409 `LAST_OWNER_REQUIRED`，前端入口禁用并说明原因。
 */
export function canLeaveFamily(role: ApiRole | null): boolean {
  return role !== null && role !== "owner";
}

/** 是否可把所有权转移给该成员：仅 owner、非自己、非现任 owner。 */
export function canTransferOwnership(
  actor: ApiRole | null,
  target: Pick<Member, "role" | "isSelf">,
): boolean {
  return actor === "owner" && !target.isSelf && target.role !== "owner";
}

/** 可接收所有权的成员（成员列表顺序）。 */
export function ownershipTransferCandidates(
  actor: ApiRole | null,
  members: readonly Member[],
): Member[] {
  return actor === "owner" ? members.filter((member) => canTransferOwnership(actor, member)) : [];
}

/**
 * 成员 Sheet 内「角色不可修改」的一句原因。
 *
 * 返回 null 表示可改（或由 `availableRoleTargets` 决定候选）；文案只解释原因，
 * 不承担权限判定——判定仍由 `canManageMember` 唯一实现。
 */
export function memberRoleEditReason(
  actor: ApiRole | null,
  target: Pick<Member, "role" | "isSelf">,
): string | null {
  if (canManageMember(actor, target)) return null;
  if (actor !== "owner" && actor !== "admin") return PERMISSION_COPY.memberRole;
  if (target.isSelf) return "不能修改自己的角色。";
  if (target.role === "owner") return "所有者角色不能在这里修改；转移所有权在「家庭设置」中完成。";
  return "只有所有者可以调整管理员角色。";
}

/**
 * 成员 Sheet 内「不可移除」的一句原因。
 *
 * 返回 null 表示可移除；owner 与自己的原因分别说明，避免与角色原因重复。
 */
export function memberRemoveReason(
  actor: ApiRole | null,
  target: Pick<Member, "role" | "isSelf">,
): string | null {
  if (canRemoveMember(actor, target)) return null;
  if (actor !== "owner" && actor !== "admin") return PERMISSION_COPY.memberRemove;
  if (target.isSelf) return "不能移除自己；退出家庭在「家庭设置」中操作。";
  if (target.role === "owner") return "所有者不能被移除。";
  return "只有所有者可以移除管理员。";
}

/** 邀请角色选项（邀请只能授予 editor/viewer）。 */
export const INVITE_ROLE_OPTIONS: readonly { value: InviteRole; label: string }[] = [
  { value: "editor", label: "可编辑" },
  { value: "viewer", label: "只读" },
];

/** 邀请有效期/次数上限（data-and-api §7.2：ttl 1–30 天，次数 1–20）。 */
export const INVITE_TTL_MIN = 1;
export const INVITE_TTL_MAX = 30;
export const INVITE_MAX_USES_MIN = 1;
export const INVITE_MAX_USES_MAX = 20;

/** 邀请创建表单与校验。 */
export interface InvitationDraft {
  role: InviteRole;
  ttlDays: number;
  maxUses: number;
}

export type InvitationValidation = { ok: true } | { ok: false; message: string };

/** 校验邀请参数：整数且在契约范围内。 */
export function validateInvitationDraft(draft: InvitationDraft): InvitationValidation {
  if (!Number.isInteger(draft.ttlDays) || draft.ttlDays < INVITE_TTL_MIN || draft.ttlDays > INVITE_TTL_MAX) {
    return { ok: false, message: `有效期需为 ${INVITE_TTL_MIN}–${INVITE_TTL_MAX} 天` };
  }
  if (
    !Number.isInteger(draft.maxUses) ||
    draft.maxUses < INVITE_MAX_USES_MIN ||
    draft.maxUses > INVITE_MAX_USES_MAX
  ) {
    return { ok: false, message: `使用次数需为 ${INVITE_MAX_USES_MIN}–${INVITE_MAX_USES_MAX} 次` };
  }
  return { ok: true };
}

/** 校验家庭名（1–40 字符）。 */
export function validateFamilyName(name: string): string | null {
  const value = name.trim();
  if (value.length === 0) return "家庭名不能为空";
  if (value.length > 40) return "家庭名最多 40 个字符";
  return null;
}

/** 家庭时区默认值（与共享 `FamilySettings` schema 的 prefault 一致）。 */
export const TIMEZONE_DEFAULT = "Asia/Shanghai";

/** 校验 IANA 时区名；用于家庭时区输入。 */
export function validateTimezone(timezone: string): string | null {
  const value = timezone.trim();
  if (value.length === 0) return "请选择家庭时区";
  try {
    new Intl.DateTimeFormat("zh-CN", { timeZone: value });
    return null;
  } catch {
    return "请选择有效的时区";
  }
}

/** 家庭容量默认档位（与共享 CapacityProfile 枚举一致）。 */
export const CAPACITY_PROFILES: readonly { value: string; label: string }[] = [
  { value: "shelf", label: "层板" },
  { value: "drawer", label: "抽屉" },
  { value: "hanging", label: "挂衣" },
  { value: "box", label: "收纳盒" },
  { value: "basket", label: "篮子" },
  { value: "divider", label: "分隔盒" },
  { value: "stack", label: "叠放" },
];

/** 家庭设置编辑器的本地草稿（只包含页面可编辑字段）。 */
export interface FamilySettingsDraft {
  name: string;
  timezone: string;
  capacityDefaultProfile: string;
  capacityPoints: Record<string, number>;
  lowStockEnabled: boolean;
  expiringEnabled: boolean;
  inboxEnabled: boolean;
  expiringWarnDays: number;
  lowRatioPercent: number;
  mood: FamilySettings["appearance"]["mood"];
  glass: FamilySettings["appearance"]["glass"];
  reduceMotion: boolean;
}

/** 家庭设置 → 草稿。 */
export function familySettingsToDraft(
  name: string,
  settings: FamilySettings,
): FamilySettingsDraft {
  return {
    name,
    timezone: settings.timezone.trim().length > 0 ? settings.timezone : TIMEZONE_DEFAULT,
    capacityDefaultProfile: settings.capacity.defaultProfile,
    capacityPoints: { ...settings.capacity.points },
    lowStockEnabled: settings.notifications.lowStock,
    expiringEnabled: settings.notifications.expiring,
    inboxEnabled: settings.notifications.inbox,
    expiringWarnDays: settings.inventory.expiringWarnDays,
    lowRatioPercent: Math.round(settings.inventory.lowRatio * 100),
    mood: settings.appearance.mood,
    glass: settings.appearance.glass,
    reduceMotion: settings.appearance.reduceMotion,
  };
}

/** 设置草稿校验：返回字段错误映射（空对象表示通过）。 */
export function validateFamilySettingsDraft(draft: FamilySettingsDraft): Record<string, string> {
  const errors: Record<string, string> = {};
  const nameError = validateFamilyName(draft.name);
  if (nameError) errors.name = nameError;
  const timezoneError = validateTimezone(draft.timezone);
  if (timezoneError) errors.timezone = timezoneError;
  for (const [key, value] of Object.entries(draft.capacityPoints)) {
    if (!Number.isFinite(value) || value < 0 || value > 999) {
      errors[`capacity.${key}`] = "件位需为 0–999 的数字";
    }
  }
  if (
    !Number.isInteger(draft.expiringWarnDays) ||
    draft.expiringWarnDays < 0 ||
    draft.expiringWarnDays > 180
  ) {
    errors.expiringWarnDays = "临期窗口需为 0–180 天（0 表示不启用）";
  }
  if (draft.lowRatioPercent < 0 || draft.lowRatioPercent > 100) {
    errors.lowRatioPercent = "低库存比例需为 0–100%";
  }
  return errors;
}

/**
 * 草稿 → PATCH 请求体（深合并：只提交允许编辑的字段）。
 *
 * 注意 `name`/`timezone` 属于 `PatchFamilyRequest` 顶层快捷字段，
 * 其余设置位于 `settings`（FamilySettingsPartial）；外观字段单列避免误提交。
 */
export function draftToFamilyPatch(draft: FamilySettingsDraft): PatchFamilyRequest {
  return {
    name: draft.name.trim(),
    timezone: draft.timezone.trim(),
    settings: {
      capacity: {
        defaultProfile: draft.capacityDefaultProfile as FamilySettings["capacity"]["defaultProfile"],
        points: Object.fromEntries(
          Object.entries(draft.capacityPoints).map(([key, value]) => [key, Number(value) || 0]),
        ),
      },
      notifications: {
        lowStock: draft.lowStockEnabled,
        expiring: draft.expiringEnabled,
        inbox: draft.inboxEnabled,
      },
      inventory: {
        expiringWarnDays: draft.expiringWarnDays,
        lowRatio: draft.lowRatioPercent / 100,
      },
    },
  };
}

/** 外观草稿 → PATCH 请求体（顶层快捷字段 + settings.appearance）。 */
export function appearancePatch(
  mood: FamilySettings["appearance"]["mood"],
  glass: FamilySettings["appearance"]["glass"],
  reduceMotion: boolean,
): PatchFamilyRequest {
  return { settings: { appearance: { mood, glass, reduceMotion } } };
}

/** 导出任务状态文案（§15）。 */
export const EXPORT_STATUS_LABELS: Readonly<Record<string, string>> = {
  queued: "排队中",
  processing: "正在导出",
  ready: "可下载",
  failed: "导出失败",
  expired: "已过期",
};

/** 会话设备摘要（渲染层兜底）。 */
export function sessionDeviceLabel(userAgent: string | null): string {
  if (!userAgent) return "未知设备";
  if (/iphone/iu.test(userAgent)) return "iPhone";
  if (/ipad/iu.test(userAgent)) return "iPad";
  if (/mac os x/iu.test(userAgent)) return "Mac";
  if (/windows/iu.test(userAgent)) return "Windows";
  if (/android/iu.test(userAgent)) return "Android";
  return "其他设备";
}

/** 邀请状态文案：撤销/用尽/过期/待使用。 */
export function invitationStateLabel(invitation: {
  revokedAt: string | null;
  usedCount: number;
  maxUses: number;
  expiresAt: string;
  now?: number;
}): string {
  if (invitation.revokedAt) return "已撤销";
  if (invitation.usedCount >= invitation.maxUses) return "已用尽";
  const now = invitation.now ?? Date.now();
  if (new Date(invitation.expiresAt).getTime() < now) return "已过期";
  return "待使用";
}

/**
 * 待处理邀请判定：未撤销、未用尽、未过期（与 {@link invitationStateLabel} 同一口径）。
 *
 * @param invitation 邀请条目（含状态与有效期）；`now` 可注入用于测试确定性。
 * @returns 仍可被接受时返回 true；撤销/用尽/过期都视为历史记录。
 */
export function isPendingInvitation(invitation: {
  revokedAt: string | null;
  usedCount: number;
  maxUses: number;
  expiresAt: string;
  now?: number;
}): boolean {
  return invitationStateLabel(invitation) === "待使用";
}

/** 邀请行副文案：角色 · 次数 · 到期。 */
export function inviteMetaLabel(invitation: {
  role: "editor" | "viewer";
  usedCount: number;
  maxUses: number;
  expiresAt: string;
  revokedAt: string | null;
}): string {
  const roleLabel = invitation.role === "editor" ? "可编辑" : "只读";
  const expires = new Date(invitation.expiresAt);
  const expiresText = Number.isNaN(expires.getTime())
    ? "有效期未知"
    : formatDate(expires);
  return `${roleLabel} · 已用 ${invitation.usedCount}/${invitation.maxUses} 次 · ${expiresText} 到期 · ${invitationStateLabel(invitation)}`;
}

/** 家庭设置名称与成员数摘要文案。 */
export function familyMetaText(memberCount: number, cabinetCount?: number): string {
  if (typeof cabinetCount === "number") {
    return `${memberCount} 位成员 · ${cabinetCount} 个柜子`;
  }
  return `${memberCount} 位成员`;
}

/** 完整日期时间：唯一实现转发到 `lib/datetime`（家庭时区、不显示秒）。 */
export function formatDateTime(iso: string, timeZone?: string): string {
  return formatDateTimeText(iso, timeZone);
}

/** 紧凑日期时间：列表行创建/加入时间，同年省略年份。 */
export function formatMemberTime(iso: string, timeZone?: string): string {
  return formatCompactDateTime(iso, { timeZone });
}

/** 完整日期：`2026年1月1日`（始终带年，避免跨年歧义）；用于家庭创建时间等稳定元信息。 */
export function formatDateLabel(iso: string, timeZone?: string): string {
  return formatAbsoluteDate(iso, timeZone);
}

/** 加入时间等行内元信息：与家庭创建时间同格式（始终带年），不再使用 `MM/DD`。 */
export function formatMonthDay(iso: string, timeZone?: string): string {
  return formatAbsoluteDate(iso, timeZone);
}
