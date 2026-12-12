/**
 * 管理台领域视图模型：指标格式、任务/审计/目录文案与错误原因。
 *
 * 权威依据：`docs/architecture/implementation/admin-console.md` 与 `docs/design/06-admin-console.md`；
 * 管理台视图/导航/命令面板的唯一来源是 `src/admin/app/route-model.ts`，本文件只保留端无关的
 * 展示派生与错误文案映射，不持有视图清单、不新增业务路径。
 * 约束：所有统计/分页/逐行结果都来自服务端，客户端不做二次聚合或重算库存。
 */
import type { CatalogEntryStatus, CatalogProductScope, Job, JobStatus } from "@guiwei/shared";

import { isAppError } from "../../data/http/app-error";
import { formatRecordDateTime } from "../../lib/datetime";

/** 字节数格式化（管理台只读展示）。 */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = bytes;
  let index = 0;
  while (value >= 1024 && index < units.length - 1) {
    value /= 1024;
    index += 1;
  }
  return `${value >= 10 || index === 0 ? Math.round(value) : value.toFixed(1)} ${units[index]}`;
}

/** 0–1 比例转百分比文案。 */
export function formatRatio(value: number): string {
  if (!Number.isFinite(value)) return "—";
  return `${Math.round(value * 100)}%`;
}

/** 任务状态中文名。 */
export const JOB_STATUS_LABELS: Readonly<Record<JobStatus, string>> = {
  queued: "排队中",
  running: "进行中",
  done: "已完成",
  dead: "失败",
  canceled: "已取消",
};

/** 任务状态色调。 */
export function jobStatusTone(status: JobStatus): "ok" | "warn" | "danger" | "muted" {
  if (status === "done") return "ok";
  if (status === "running" || status === "queued") return "warn";
  if (status === "dead") return "danger";
  return "muted";
}

/** 任务是否可取消（终态不可取消，取消接口返回 409）。 */
export function canCancelJob(job: Job): boolean {
  return job.status === "queued" || job.status === "running";
}

/** 任务是否已结束（轮询在终态停止）。 */
export function isTerminalJob(job: Job | undefined): boolean {
  return job ? job.status === "done" || job.status === "dead" || job.status === "canceled" : false;
}

/** 商品目录作用域文案。 */
export const CATALOG_SCOPE_LABELS: Readonly<Record<CatalogProductScope, string>> = {
  system: "系统目录",
  family: "家庭目录",
  third_party_cache: "第三方来源",
};

/** 商品状态文案。 */
export const CATALOG_STATUS_LABELS: Readonly<Record<string, string>> = {
  active: "可用",
  deprecated: "已停用",
  merged: "已合并",
};

/** 商品状态色调。 */
export function catalogStatusTone(status: string): "ok" | "warn" | "muted" {
  if (status === "active") return "ok";
  if (status === "deprecated") return "warn";
  return "muted";
}

/** 模型条目状态文案。 */
export const MODEL_STATUS_LABELS: Readonly<Record<CatalogEntryStatus, string>> = {
  draft: "草稿",
  validated: "已校验",
  in_review: "审查中",
  approved: "已批准",
  published: "已发布",
  deprecated: "已弃用",
  archived: "已归档",
  rejected: "已拒绝",
};

/** 模型状态色调。 */
export function modelStatusTone(status: CatalogEntryStatus): "ok" | "warn" | "danger" | "muted" {
  if (status === "published" || status === "approved") return "ok";
  if (status === "in_review" || status === "validated" || status === "draft") return "warn";
  if (status === "rejected") return "danger";
  return "muted";
}

/** 审计动作可读名；未知动作原样展示，便于排查。 */
export function auditActionLabel(action: string): string {
  return AUDIT_ACTION_LABELS[action] ?? action;
}

/**
 * 审计动作字典（动作码 → 中文名）。
 *
 * 覆盖账号/成员治理、家庭治理与运维动作；未知动作由 {@link auditActionLabel} 原样回显，
 * 便于发现新增动作。字典同时用作审计页的动作筛选项来源（按前缀分组）。
 */
export const AUDIT_ACTION_LABELS: Readonly<Record<string, string>> = {
  "item.create": "创建物品",
  "item.update": "修改物品",
  "item.move": "移动物品",
  "item.bulk.move": "批量移动",
  "family.settings.update": "修改家庭设置",
  "family.member.role_changed": "调整成员角色",
  "family.member.remove": "移除成员",
  "family.member.leave": "成员退出家庭",
  "family.member.nickname_changed": "修改成员称呼",
  "family.member.ai_access_changed": "修改成员 AI 可用性",
  "family.invitation.create": "创建邀请",
  "family.invitation.revoke": "撤销邀请",
  "family.invitation.accept": "接受邀请",
  "family.owner_transfer": "转移所有权",
  "member.update": "修改成员",
  "export.create": "创建导出",
  "admin.user.create": "添加用户",
  "admin.user.username.changed": "改用户名",
  "admin.user.password_reset": "重置成员密码",
  "admin.user.display_name.changed": "改显示名",
  "admin.user.suspend": "停用成员账号",
  "admin.user.resume": "恢复成员账号",
  "admin.user.session.revoked": "吊销成员会话",
  "admin.user.sessions.revoked": "吊销成员全部会话",
  "admin.user.passkey.revoked": "吊销成员 Passkey",
  "admin.user.recovery_codes.revoked": "吊销成员恢复码",
  "auth.account.profile_updated": "本人改显示名",
  "auth.account.username.changed": "本人改用户名",
  "auth.account.ops_recovery.issued": "签发账号恢复凭据",
  "auth.account.ops_recovery.consumed": "使用账号恢复凭据",
  "admin.ops.action": "运维操作（备份/校验/清理/安全连接）",
  "ops.jobs_retry": "重试失败任务",
  "ops.jobs_cancel": "取消任务",
};

/** 审计动作分组（筛选项按主题聚合，避免让用户输入内部动作码）。 */
export interface AuditActionGroup {
  id: "account" | "member" | "ops" | "item" | "family";
  label: string;
  actions: readonly { value: string; label: string }[];
}

/** 审计动作分组清单（审计页筛选项；未知动作不在列表中，仍可用自由文本筛选）。 */
export const AUDIT_ACTION_GROUPS: readonly AuditActionGroup[] = [
  {
    id: "account",
    label: "账号与安全",
    actions: Object.entries(AUDIT_ACTION_LABELS)
      .filter(([action]) => action.startsWith("admin.user.") || action.startsWith("auth.account."))
      .map(([value, label]) => ({ value, label })),
  },
  {
    id: "member",
    label: "成员与邀请",
    actions: Object.entries(AUDIT_ACTION_LABELS)
      .filter(([action]) => action.startsWith("family.member.") || action.startsWith("family.invitation.") || action === "family.owner_transfer")
      .map(([value, label]) => ({ value, label })),
  },
  {
    id: "ops",
    label: "运维",
    actions: Object.entries(AUDIT_ACTION_LABELS)
      .filter(([action]) => action.startsWith("ops.") || action === "admin.ops.action")
      .map(([value, label]) => ({ value, label })),
  },
  {
    id: "family",
    label: "家庭与物品",
    actions: Object.entries(AUDIT_ACTION_LABELS)
      .filter(([action]) => action.startsWith("item.") || action.startsWith("family."))
      .filter(
        ([action]) =>
          !action.startsWith("family.member.") &&
          !action.startsWith("family.invitation.") &&
          action !== "family.owner_transfer",
      )
      .map(([value, label]) => ({ value, label })),
  },
];

/** 审计实体类型可读名；未知类型原样展示。 */
export const AUDIT_ENTITY_LABELS: Readonly<Record<string, string>> = {
  user: "用户账号",
  member: "家庭成员",
  session: "登录会话",
  passkey: "Passkey",
  invitation: "邀请",
  item: "物品",
  job: "后台任务",
  family: "家庭",
  import_batch: "导入批次",
};

/** 审计实体可读名。 */
export function auditEntityLabel(entityType: string | null): string {
  if (!entityType) return "—";
  return AUDIT_ENTITY_LABELS[entityType] ?? entityType;
}

/** 409 `hint` 是否为「登录名已存在，应改用邀请」的可恢复提示。 */
export function isInviteExistingAccountError(error: unknown): boolean {
  return isAppError(error) && error.status === 409 && error.hint === "invite_existing_account";
}

/** 账号安全类操作的失败原因（区分 409 目标状态冲突与 403 权限）。 */
export function describeAccountAdminError(error: unknown): string {
  if (isAppError(error)) {
    if (error.status === 403) return "只有家庭所有者（owner）可以治理成员账号。";
    if (error.status === 404) return "目标成员已不在家庭中，刷新后重试。";
    if (error.status === 409) return error.title || "目标账号状态已变化，请刷新后重试。";
    if (error.status === 422) return error.title || "填写内容不合法，请检查后再试。";
    return describeAdminError(error);
  }
  return describeAdminError(error);
}

/** 审计结果文案。 */
export function auditResultLabel(result: "success" | "failure"): string {
  return result === "success" ? "成功" : "失败";
}

/** 审计失败码可读名（未知码原样回显，便于排障）。 */
export function auditFailureLabel(code: string): string {
  const labels: Readonly<Record<string, string>> = {
    INVALID_CREDENTIALS: "登录信息无效",
    AUTH_REQUIRED: "需要登录",
    AUTH_CHALLENGE_INVALID: "认证挑战无效",
    FORBIDDEN: "没有权限",
    NOT_FOUND: "目标不存在",
    CONFLICT: "状态冲突",
    VALIDATION_FAILED: "校验失败",
    RATE_LIMITED: "请求过于频繁",
    QUOTA_EXCEEDED: "配额不足",
    LAST_OWNER_REQUIRED: "需要保留所有者",
    INVITE_INVALID: "邀请不可用",
    NOT_READY: "服务未就绪",
    INTERNAL: "服务内部错误",
  };
  return labels[code] ?? code;
}

/** 记录型时间：`2026-01-04 08:00`（审计/任务/会话表格对齐扫描，不显示秒）。 */
export function formatDateTime(iso: string | null, timeZone?: string): string {
  if (!iso) return "—";
  const text = formatRecordDateTime(iso, timeZone);
  return text === "时间未知" ? iso : text;
}

/** 管理台写/读失败的可读原因。 */
export function describeAdminError(error: unknown): string {
  if (isAppError(error)) {
    if (error.status === 403) return "需要 owner 或 admin 角色才能执行该操作。";
    if (error.status === 404) return "目标资源已经不存在，刷新后重试。";
    if (error.status === 409) return "目标已被其他成员修改或已进入终态，请刷新后重试。";
    if (error.status === 412) return "数据版本已变化，请重新打开后再保存。";
    if (error.status === 422) return error.title || "填写内容不合法，请检查后再试。";
    if (error.status === 428) return "缺少版本信息，请重新打开后再保存。";
    if (error.status === 429) return "请求太频繁，请稍后再试。";
    if (error.status >= 500) return "服务暂时不可用，请稍后重试。";
    return error.title || "操作失败，请稍后重试。";
  }
  if (error instanceof Error && error.message) return error.message;
  return "操作失败，请稍后重试。";
}
