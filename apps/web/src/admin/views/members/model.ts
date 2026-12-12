/**
 * 成员视图的纯逻辑：人员表行模型、行内动作、账号操作校验与展示文案。
 *
 * 边界（禁止重写业务规则）：
 * - “能否改角色 / 能否移除”只调用 `features/family/model` 的 `availableRoleTargets` /
 *   `canRemoveMember` / `canManageFamily`；
 * - 这里只补充“为什么不能操作”的可读原因与展示文案，不新增任何角色矩阵；
 * - 邀请参数校验只调用 `validateInvitationDraft`，有效期/次数范围不在视图重复定义；
 * - 用户名/密码/显示名的长度阈值复用 `features/auth/model` 的常量，页面不另写一套数字；
 * - 账号错误按稳定错误码映射字段级文案，不解析服务端原始文案（除字段级 `errors`）。
 */
import type {
  AdminMemberPasskeySummary,
  AdminMemberSecurityResponse,
  AdminMemberSessionSummary,
  AdminUser,
  AdminUserStatus,
  ApiRole,
  Invitation,
  InviteRole,
  Member,
} from "@guiwei/shared";

import { isAppError } from "../../../data/http/app-error";
import {
  DISPLAY_NAME_MAX,
  LOGIN_ID_MAX,
  LOGIN_ID_MIN,
  normalizeText,
  PASSWORD_MAX,
  PASSWORD_MIN_SET,
} from "../../../features/auth/model";
import {
  availableRoleTargets,
  canManageFamily,
  canRemoveMember,
  invitationStateLabel,
  inviteMetaLabel,
  ROLE_DESCRIPTIONS,
  ROLE_LABELS,
  validateInvitationDraft,
  type GrantableRole,
  type InvitationDraft,
} from "../../../features/family/model";
import { formatDateTime } from "../../../features/admin/model";
import { formatRelativeTime } from "../../../lib/datetime";

/** 角色变更候选（只来自 `availableRoleTargets`，不在这里再判断一遍）。 */
export interface MemberRoleOption {
  value: GrantableRole;
  label: string;
}

/** 成员行动作状态：规则结果 + 禁用原因。 */
export interface MemberActionState {
  roleOptions: MemberRoleOption[];
  canChangeRole: boolean;
  /** 不可改角色的可读原因（可操作时为 null）。 */
  roleDisabledReason: string | null;
  canRemove: boolean;
  /** 不可移除的可读原因（可操作时为 null）。 */
  removeDisabledReason: string | null;
}

/** 不可改角色的原因（解释性文案；判定以 `availableRoleTargets` 为准）。 */
function roleDisabledReason(actor: ApiRole | null, member: MemberActionTarget): string | null {
  if (actor === null) return "会话角色尚未就绪，暂不能调整成员。";
  if (member.isSelf) return "不能修改自己的角色；所有权变更需要走独立的所有权转移流程。";
  if (member.role === "owner") return "所有者不可降级：需要先在客户端家庭页转移所有权。";
  if (actor === "admin" && member.role === "admin") return "admin 角色仅 owner 可授予或撤销。";
  if (!canManageFamily(actor)) return "只有家庭管理员可以调整成员角色。";
  return null;
}

/** 不可移除的原因（解释性文案；判定以 `canRemoveMember` 为准）。 */
function removeDisabledReason(actor: ApiRole | null, member: MemberActionTarget): string | null {
  if (actor === null) return "会话角色尚未就绪，暂不能移除成员。";
  if (member.isSelf) return "不能移除自己；退出家庭请在客户端家庭页操作。";
  if (member.role === "owner") return "所有者不可移除：需要先转移所有权（服务端保护最后一位 owner）。";
  if (actor === "admin" && member.role === "admin") return "admin 不能移除其他管理员。";
  if (!canManageFamily(actor)) return "只有家庭管理员可以移除成员。";
  return null;
}

/** 角色治理判定所需的最小子集（家庭成员与账号目录行共用同一套规则）。 */
export type MemberActionTarget = Pick<Member, "role" | "isSelf" | "displayName">;

/** 计算成员行动作：角色候选 + 移除能力 + 禁用原因。 */
export function memberActionState(actor: ApiRole | null, member: MemberActionTarget): MemberActionState {
  const roleOptions = availableRoleTargets(actor, member).map((role) => ({
    value: role,
    label: ROLE_LABELS[role],
  }));
  const canChangeRole = roleOptions.length > 0;
  const canRemove = canRemoveMember(actor, member);
  return {
    roleOptions,
    canChangeRole,
    roleDisabledReason: canChangeRole ? null : roleDisabledReason(actor, member),
    canRemove,
    removeDisabledReason: canRemove ? null : removeDisabledReason(actor, member),
  };
}

/** 成员角色说明（行副文案，复用家庭域角色描述）。 */
export function memberRoleDescription(role: ApiRole): string {
  return ROLE_DESCRIPTIONS[role];
}

/** 邀请成员入口是否可用（复用家庭域既有判定）。 */
export function canInviteMembers(actor: ApiRole | null): boolean {
  return canManageFamily(actor);
}

/** 邀请角色展示名（邀请只授予 editor/viewer）。 */
export function inviteRoleLabel(role: InviteRole): string {
  return ROLE_LABELS[role];
}

/** 校验邀请草稿；通过返回 null，失败返回可读原因。 */
export function inviteDraftError(draft: InvitationDraft): string | null {
  const validation = validateInvitationDraft(draft);
  return validation.ok ? null : validation.message;
}

/**
 * 从历史邀请推导「重新创建」的预填草稿（角色/有效期/次数）。
 *
 * 历史 token 明文不可再取，因此重发等于按原参数创建新邀请；到期时间已过时回落到 7 天，
 * 次数用尽时回落到 1 次，避免预填出服务端会拒绝的值。
 */
export function inviteDraftFromInvitation(
  invitation: Invitation,
  nowMs = Date.now(),
): { role: InviteRole; ttlDays: number; maxUses: number } {
  const expiresAt = Date.parse(invitation.expiresAt);
  const daysLeft = Number.isFinite(expiresAt)
    ? Math.ceil((expiresAt - nowMs) / 86_400_000)
    : Number.NaN;
  const ttlDays = Number.isFinite(daysLeft) ? Math.min(30, Math.max(1, daysLeft)) : 7;
  const remainingUses = invitation.maxUses - invitation.usedCount;
  const maxUses = remainingUses >= 1 ? Math.min(20, remainingUses) : 1;
  return { role: invitation.role, ttlDays, maxUses };
}

/** 邀请行展示状态。 */
export interface InvitationViewState {
  /** 角色 · 次数 · 到期 · 状态。 */
  meta: string;
  /** 撤销/用尽/过期/待使用。 */
  state: string;
  /** 是否可撤销（仅待使用可撤销；终态不可撤销）。 */
  revocable: boolean;
}

/**
 * 邀请行展示状态：元信息、状态文案与是否仍可撤销。
 *
 * @remarks 终态（已撤销/已用尽/已过期）不可撤销，只展示状态；`revocable` 与家庭页
 * `isPendingInvitation` 同口径（待使用才可撤销）。
 */
export function invitationViewState(invitation: Invitation): InvitationViewState {
  return {
    meta: inviteMetaLabel(invitation),
    state: invitationStateLabel(invitation),
    revocable: invitationStateLabel(invitation) === "待使用",
  };
}

/** 角色变更确认文案：标题 + 说明行。 */
export interface RoleChangeCopy {
  title: string;
  subtitle: string;
  lines: string[];
}

/** 生成角色变更确认文案（确认前展示结果与权限影响）。 */
export function roleChangeCopy(
  member: Pick<Member, "displayName" | "role">,
  target: GrantableRole,
  actor: ApiRole | null,
): RoleChangeCopy {
  const lines = [
    `${member.displayName}：${ROLE_LABELS[member.role]} → ${ROLE_LABELS[target]}`,
    "角色变更立即生效；服务端会同时吊销对方全部会话，对方需要重新登录。",
  ];
  if (target === "admin") {
    lines.push("admin 角色可管理成员与数据；该授予仅 owner 可执行。");
  }
  return {
    title: `将「${member.displayName}」改为${ROLE_LABELS[target]}？`,
    subtitle:
      actor === "owner"
        ? "你是家庭所有者，可以授予或撤销管理员角色。"
        : "管理员只能把成员设为可编辑或只读。",
    lines,
  };
}

/** 移除成员确认文案。 */
export function removeMemberCopy(member: Pick<Member, "displayName">): {
  title: string;
  lines: string[];
} {
  return {
    title: `移除成员「${member.displayName}」？`,
    lines: [
      "移除后该成员无法再访问家庭数据；其创建的物品与操作记录保留，不级联删除。",
      "服务端会吊销该成员的全部登录会话（立即退出登录），账号本身保留。",
      "如果这是最后一位所有者，服务端会以 409 拒绝（LAST_OWNER_REQUIRED）。",
    ],
  };
}

/* ----------------------------- 人员表行模型 ----------------------------- */

/**
 * 人员表统一行模型。
 *
 * owner 视图来自 `GET /admin/users`（含账号列）；非 owner 只有家庭成员读模型，
 * 账号列为 null 并由页面给出「仅所有者可见」说明，避免为两类角色维护两套表格组件。
 */
export interface MemberTableRow {
  /** 用户 id（改用户名/改密码的目标）；非 owner 视图也有值但不可操作。 */
  userId: string;
  /** 家庭成员关系 id（角色变更/移除的目标）。 */
  memberId: string;
  displayName: string;
  /** 登录用户名（仅 owner 可见，其余为 null）。 */
  loginId: string | null;
  role: ApiRole;
  /** 账号状态（仅 owner 可见）；非 owner 为 null。 */
  status: AdminUserStatus | null;
  /** 最近登录时间（仅 owner 可见）；从未登录为 null。 */
  lastLoginAt: string | null;
  /** 加入家庭时间（UTC）。 */
  joinedAt: string;
  isSelf: boolean;
}

/**
 * 账号目录行 → 人员表行。
 *
 * @param user 管理端用户目录条目。
 * @returns 人员表行。
 */
export function rowFromAdminUser(user: AdminUser): MemberTableRow {
  return {
    userId: user.id,
    memberId: user.memberId,
    displayName: user.displayName,
    loginId: user.loginId,
    role: user.role,
    status: user.status,
    lastLoginAt: user.lastLoginAt,
    joinedAt: user.joinedAt,
    isSelf: user.isSelf,
  };
}

/**
 * 家庭成员行 → 人员表行（非 owner 视图；账号列为 null）。
 *
 * @param member 家庭成员 DTO。
 * @returns 人员表行。
 */
export function rowFromMember(member: Member): MemberTableRow {
  return {
    userId: member.userId,
    memberId: member.id,
    displayName: member.displayName,
    loginId: null,
    role: member.role,
    status: null,
    lastLoginAt: null,
    joinedAt: member.joinedAt,
    isSelf: member.isSelf,
  };
}

/** 账号状态展示文案。 */
export const ACCOUNT_STATUS_LABELS: Readonly<Record<AdminUserStatus, string>> = {
  active: "正常",
  suspended: "已停用",
};

/**
 * 账号状态徽标样式类。
 *
 * @param status 账号状态。
 * @returns 共享 badge 类名。
 */
export function accountStatusClass(status: AdminUserStatus): string {
  return status === "active" ? "badge badge--green" : "badge badge--muted";
}

/**
 * 人员表行是否匹配搜索词（展示名或用户名，大小写不敏感）。
 *
 * @param row 人员表行。
 * @param query 搜索词（首尾空白忽略；空串匹配全部）。
 * @returns 是否命中。
 */
export function matchMemberRow(row: MemberTableRow, query: string): boolean {
  const keyword = query.trim().toLowerCase();
  if (keyword.length === 0) return true;
  return (
    row.displayName.toLowerCase().includes(keyword) ||
    (row.loginId?.toLowerCase().includes(keyword) ?? false)
  );
}

/**
 * 成员列表时间列的短格式：`今天 19:25 / 昨天 19:25 / 11月24日 / 2025年11月24日`。
 *
 * 「最近登录」与「加入时间」共用同一格式（§13.4）；完整时间只在详情抽屉展示。
 *
 * @param iso ISO-8601 时间；null 显示占位「—」。
 * @param now 参考时间（测试注入；默认当前时间）。
 * @returns 可读短时间。
 */
export function formatMemberTime(iso: string | null, now: Date = new Date()): string {
  if (iso === null) return "—";
  const text = formatRelativeTime(iso, { now: now.getTime() });
  return text === "时间未知" ? "—" : text;
}

/**
 * 最近登录文案：与列表其他时间同一短格式；从未登录给明确事实。
 *
 * @param iso 最近登录时间（ISO-8601）；null 表示从未登录。
 * @param now 参考时间（测试注入；默认当前时间）。
 * @returns 可读文案。
 */
export function formatLastLogin(iso: string | null, now: Date = new Date()): string {
  if (iso === null) return "还没有登录";
  return formatMemberTime(iso, now);
}

/* ----------------------------- 账号操作表单校验 ----------------------------- */

/** 添加用户对话框草稿。 */
export interface AddUserDraft {
  displayName: string;
  loginId: string;
  password: string;
  role: GrantableRole;
}

/** 字段校验结果。 */
export type DraftValidation =
  | { readonly ok: true }
  | { readonly ok: false; readonly field: "displayName" | "loginId" | "password"; readonly message: string };

/**
 * 校验用户名输入（3–40 字符且不含空白；与共享契约同源）。
 *
 * @param value 原始输入。
 * @returns 字段错误；合法返回 null。
 */
export function validateUsername(value: string): { field: "loginId"; message: string } | null {
  const loginId = normalizeText(value);
  if (loginId.length < LOGIN_ID_MIN) return { field: "loginId", message: `用户名至少 ${LOGIN_ID_MIN} 个字符` };
  if (loginId.length > LOGIN_ID_MAX) return { field: "loginId", message: `用户名最多 ${LOGIN_ID_MAX} 个字符` };
  if (/\s/u.test(loginId)) return { field: "loginId", message: "用户名不能包含空格" };
  return null;
}

/**
 * 校验新密码长度（服务端还会拒绝常见弱密码/重复字符/连续序列）。
 *
 * @param value 原始输入。
 * @returns 字段错误；合法返回 null。
 */
export function validateNewPassword(value: string): { field: "password"; message: string } | null {
  if (value.length < PASSWORD_MIN_SET) {
    return { field: "password", message: `密码至少 ${PASSWORD_MIN_SET} 位` };
  }
  if (value.length > PASSWORD_MAX) return { field: "password", message: "密码太长" };
  return null;
}

/**
 * 校验添加用户草稿（显示名/用户名/密码；角色由枚举约束）。
 *
 * @param draft 草稿。
 * @returns 合法或首个字段错误。
 */
export function validateAddUserDraft(draft: AddUserDraft): DraftValidation {
  const displayName = normalizeText(draft.displayName);
  if (displayName.length === 0) return { ok: false, field: "displayName", message: "请填写显示名" };
  if (displayName.length > DISPLAY_NAME_MAX) {
    return { ok: false, field: "displayName", message: `显示名最多 ${DISPLAY_NAME_MAX} 个字符` };
  }
  const usernameError = validateUsername(draft.loginId);
  if (usernameError) return { ok: false, ...usernameError };
  const passwordError = validateNewPassword(draft.password);
  if (passwordError) return { ok: false, ...passwordError };
  return { ok: true };
}

/**
 * 校验确认密码（两次输入一致）；不一致返回字段错误。
 *
 * @param password 首次输入的密码。
 * @param confirm 确认输入。
 * @returns 字段错误；一致返回 null。
 */
export function validatePasswordConfirm(password: string, confirm: string): { field: "password"; message: string } | null {
  if (password !== confirm) return { field: "password", message: "两次输入的密码不一致" };
  return null;
}

/**
 * 生成一次性交付密码（16 位，去掉易混淆字符 0/O/1/l/I）。
 *
 * 约束：仅用于「owner 创建账号后人工交付」的降低输错率；不落库、不展示历史，
 * 密码强度仍由服务端校验。生成失败（无 crypto）时回退 Math.random 组合。
 */
export function generateTemporaryPassword(): string {
  const alphabet = "abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const length = 16;
  const values = new Uint32Array(length);
  if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") {
    crypto.getRandomValues(values);
  } else {
    for (let index = 0; index < length; index += 1) values[index] = Math.floor(Math.random() * 2 ** 32);
  }
  let password = "";
  for (const value of values) password += alphabet[value % alphabet.length];
  return password;
}

/** 新成员可授予角色选项（owner 不能在此创建；所有权只能转移）。 */
export const ADD_USER_ROLE_OPTIONS: readonly { value: GrantableRole; label: string }[] = [
  { value: "editor", label: ROLE_LABELS.editor },
  { value: "admin", label: ROLE_LABELS.admin },
  { value: "viewer", label: ROLE_LABELS.viewer },
];

/* ----------------------------- 账号写入错误文案 ----------------------------- */

/** 账号写入失败的可读结果：字段级原因或整体原因。 */
export interface AdminUserErrorCopy {
  /** 定位到具体输入框；整体错误为 null。 */
  field: "displayName" | "loginId" | "password" | null;
  message: string;
  /** 可恢复提示：登录名已存在时应改用「邀请已有账号」。 */
  hint: "invite_existing_account" | null;
}

/**
 * 把账号写入失败映射为可读文案（不渲染服务端原始 detail/错误码）。
 *
 * @param error DataSource 抛出的 `AppError` 或未知异常。
 * @returns 字段与文案。
 */
export function describeAdminUserError(error: unknown): AdminUserErrorCopy {
  if (!isAppError(error)) {
    return { field: null, message: "操作没有完成，请重试。", hint: null };
  }
  if (error.code === "CONFLICT") {
    const invitable = error.hint === "invite_existing_account";
    return {
      field: "loginId",
      message: invitable
        ? "这个用户名已被注册：对方可能尚未加入本家庭。请改用「邀请已有账号」，不要重复创建。"
        : "这个用户名已被使用，请换一个或改用邀请。",
      hint: invitable ? "invite_existing_account" : null,
    };
  }
  if (error.status === 403) {
    return { field: null, message: "只有家庭所有者可以管理账号。", hint: null };
  }
  if (error.status === 404) {
    return { field: null, message: "这个人已不在家庭里，刷新后再试。", hint: null };
  }
  if (error.status === 429) {
    return { field: null, message: "操作太频繁，请稍后再试。", hint: null };
  }
  if (error.status === 422) {
    const issue = error.fieldErrors?.[0];
    if (issue) {
      const path = issue.path === "displayName" ? "displayName" : issue.path === "loginId" ? "loginId" : "password";
      return { field: path, message: issue.message, hint: null };
    }
    return { field: null, message: "填写的内容需要修改。", hint: null };
  }
  if (error.isNetworkError) {
    return { field: null, message: "网络连接失败，请检查后重试。", hint: null };
  }
  if (error.status >= 500) {
    return { field: null, message: "服务暂时不可用，请稍后重试。", hint: null };
  }
  return { field: null, message: "操作没有完成，请重试。", hint: null };
}


/* ----------------------------- 账号生命周期（停用/恢复） ----------------------------- */

/** 停用/恢复动作状态：能力 + 禁用原因。 */
export interface AccountLifecycleState {
  canSuspend: boolean;
  suspendDisabledReason: string | null;
  canResume: boolean;
  resumeDisabledReason: string | null;
}

/**
 * 停用/恢复能力判定（owner-only；不能停用自己）。
 *
 * 停用会吊销目标全部会话并阻止登录；恢复只解除登录拦截，不恢复旧会话。
 * 判定不重复角色矩阵：这里只做「owner + 非本人 + 目标状态」的产品边界说明。
 */
export function accountLifecycleState(
  actor: ApiRole | null,
  row: Pick<MemberTableRow, "status" | "isSelf" | "displayName">,
): AccountLifecycleState {
  if (actor !== "owner") {
    const reason = "只有家庭所有者可以停用或恢复成员账号。";
    return { canSuspend: false, suspendDisabledReason: reason, canResume: false, resumeDisabledReason: reason };
  }
  if (row.isSelf) {
    const reason = "不能停用自己的账号；请由其他所有者操作或先转移所有权。";
    return { canSuspend: false, suspendDisabledReason: reason, canResume: false, resumeDisabledReason: reason };
  }
  if (row.status === null) {
    const reason = "非所有者视图不展示账号状态，无法停用/恢复。";
    return { canSuspend: false, suspendDisabledReason: reason, canResume: false, resumeDisabledReason: reason };
  }
  if (row.status === "suspended") {
    return {
      canSuspend: false,
      suspendDisabledReason: "账号已停用。",
      canResume: true,
      resumeDisabledReason: null,
    };
  }
  return { canSuspend: true, suspendDisabledReason: null, canResume: false, resumeDisabledReason: null };
}

/** 停用账号确认文案（后果：全部会话吊销 + 禁止登录 + 通知本人）。 */
export function suspendUserCopy(row: Pick<MemberTableRow, "displayName">): {
  title: string;
  lines: string[];
} {
  return {
    title: `停用「${row.displayName}」的账号？`,
    lines: [
      "停用后该账号无法登录（密码/Passkey/恢复码全部被拒绝），并立即退出所有设备。",
      "账号与家庭数据保留；停用原因会写入审计，系统会通知本人。",
      "需要恢复时在同一位置使用「恢复账号」，对方需重新登录（旧会话不会恢复）。",
    ],
  };
}

/** 恢复账号确认文案。 */
export function resumeUserCopy(row: Pick<MemberTableRow, "displayName">): {
  title: string;
  lines: string[];
} {
  return {
    title: `恢复「${row.displayName}」的账号？`,
    lines: [
      "恢复后该账号可以重新登录，登录方式（密码/Passkey/恢复码）保持停用前不变。",
      "旧会话不会被恢复：对方需要重新登录。",
      "系统会通知本人账号已恢复。",
    ],
  };
}

/* ----------------------------- 显示名编辑 ----------------------------- */

/** 校验显示名（1–40 字符；与共享契约同源）。 */
export function validateDisplayName(value: string): { field: "displayName"; message: string } | null {
  const displayName = normalizeText(value);
  if (displayName.length === 0) return { field: "displayName", message: "请填写显示名" };
  if (displayName.length > DISPLAY_NAME_MAX) {
    return { field: "displayName", message: `显示名最多 ${DISPLAY_NAME_MAX} 个字符` };
  }
  return null;
}

/* ----------------------------- 成员安全总览文案 ----------------------------- */

/** 登录方式可读名；未知原样展示。 */
export function authMethodLabel(method: string | null): string {
  if (!method) return "未记录";
  if (method === "passkey") return "Passkey";
  if (method === "password") return "密码";
  if (method === "recovery") return "恢复码";
  if (method === "pair") return "扫码配对";
  return method;
}

/** 设备类型可读名。 */
export function deviceKindLabel(kind: AdminMemberSessionSummary["deviceKind"]): string {
  if (kind === "phone") return "手机";
  if (kind === "tablet") return "平板";
  if (kind === "desktop") return "电脑";
  return "未知设备";
}

/** 会话摘要（设备名 · 登录方式 · 最近活跃）。 */
export function sessionSummaryText(session: AdminMemberSessionSummary, now = new Date()): string {
  const method = authMethodLabel(session.authMethod);
  const lastSeen = formatRelativeTime(session.lastSeenAt, { now: now.getTime() });
  return `${deviceKindLabel(session.deviceKind)} · ${method} · ${lastSeen === "时间未知" ? "活跃时间未知" : lastSeen}`;
}

/** Passkey 摘要（设备名 · 最近使用）。 */
export function passkeySummaryText(passkey: AdminMemberPasskeySummary, now = new Date()): string {
  const lastUsed =
    passkey.lastUsedAt === null
      ? "从未使用"
      : formatRelativeTime(passkey.lastUsedAt, { now: now.getTime() });
  const transports = passkey.transports.length > 0 ? ` · ${passkey.transports.join("/")}` : "";
  return `${lastUsed}${transports}`;
}

/** 恢复码可用性说明（只给数量与格式，不展示码）。 */
export function recoverySummaryText(recovery: AdminMemberSecurityResponse["recovery"]): string {
  if (recovery.availableCount <= 0) return "没有可用恢复码";
  const format =
    recovery.format === "legacy"
      ? "旧格式"
      : recovery.format === "modern"
        ? "新格式"
        : recovery.format === "mixed"
          ? "新旧混合"
          : "";
  const suffix = format ? `（${format}）` : "";
  const expiry = recovery.expiresAt ? ` · 最早到期 ${formatDateTime(recovery.expiresAt)}` : "";
  return `可用 ${recovery.availableCount} 个${suffix}${expiry}`;
}

/** 账号安全总览的可行动摘要（成员详情抽屉顶部用）。 */
export interface MemberSecurityDigest {
  sessionCount: number;
  passkeyCount: number;
  /** 是否没有可用登录方式（密码/Passkey/恢复码都不可用 → 高风险）。 */
  loginRisk: boolean;
  /** 一句话摘要。 */
  text: string;
}

/** 安全总览摘要。 */
export function memberSecurityDigest(security: AdminMemberSecurityResponse): MemberSecurityDigest {
  const sessionCount = security.sessions.length;
  const passkeyCount = security.passkeys.length;
  const recoveryCount = security.recovery.availableCount;
  const loginRisk = !security.passwordSet && passkeyCount === 0 && recoveryCount === 0;
  const text = loginRisk
    ? "没有可用登录方式（未设密码、无 Passkey、无恢复码）：该成员目前无法登录。"
    : `${String(sessionCount)} 个活跃会话 · ${String(passkeyCount)} 个 Passkey · ${security.passwordSet ? "已设密码" : "未设密码"} · ${recoverySummaryText(security.recovery)}`;
  return { sessionCount, passkeyCount, loginRisk, text };
}

/* ----------------------------- 成员审计深链 ----------------------------- */

/** 成员审计深链（审计页按实体类型 + 实体 id 过滤）。 */
export function memberAuditHref(userId: string): string {
  const params = new URLSearchParams({ entityType: "user", entityId: userId });
  return `/admin/ops/audit?${params.toString()}`;
}
