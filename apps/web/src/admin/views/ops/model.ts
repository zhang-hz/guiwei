/**
 * 运维视图（任务 / 审计 / 存储）的纯逻辑。
 *
 * 职责：URL 参数与查询参数互转、状态/类型筛选项、已加载行的可见性过滤、
 * 详情行与水位告警的派生展示。
 *
 * 边界：
 * - 任务与审计的权威分页/筛选在服务端；审计契约只支持 `action` 与 `actorId`，
 *   因此“结果 / 时间范围”只过滤已加载记录，界面必须显式说明该能力边界；
 * - 所有计数、进度、字节数直接来自 DTO，这里不做二次聚合或客户端估算；
 * - 任务重试没有 HTTP 契约端点，只返回禁用原因，不伪造入口。
 */
import { JobType as JobTypeEnum } from "@guiwei/shared";
import type {
  AdminAuditEntry,
  AdminAuditQuery,
  AdminJobsQuery,
  Job,
  JobStatus,
  JobType,
  StorageStatsResponse,
} from "@guiwei/shared";

import {
  AUDIT_ACTION_LABELS,
  auditActionLabel,
  auditEntityLabel,
  auditFailureLabel,
  auditResultLabel,
  formatBytes,
  formatDateTime,
  formatRatio,
  JOB_STATUS_LABELS,
  jobStatusTone,
} from "../../../features/admin/model";

/** 状态色调（与共享徽标色阶一致）。 */
export type AdminTone = "ok" | "warn" | "danger" | "muted";

/** 色调 → 共享徽标类名（`.badge` 基础视觉来自共享 primitives，状态色由桌面层补齐）。 */
export function toneBadgeClass(tone: AdminTone): string {
  if (tone === "ok") return "badge badge--green";
  if (tone === "warn") return "badge badge--warn";
  if (tone === "danger") return "badge badge--danger";
  return "badge badge--muted";
}

/** 任务状态徽标类名（复用 `jobStatusTone` 的唯一口径）。 */
export function jobStatusBadgeClass(status: JobStatus): string {
  return toneBadgeClass(jobStatusTone(status));
}

/** 审计结果徽标类名。 */
export function auditResultBadgeClass(result: "success" | "failure"): string {
  return toneBadgeClass(result === "success" ? "ok" : "danger");
}

/** 进度百分比收窄到 0–100（进度条宽度用，避免异常 DTO 溢出布局）。 */
export function clampPercent(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(100, Math.max(0, Math.round(value)));
}

/* ------------------------------- 任务 ------------------------------- */

/** 任务状态筛选项：`""` 表示全部（不传 status）。 */
export const JOB_STATUS_FILTER_OPTIONS: readonly { value: "" | JobStatus; label: string }[] = [
  { value: "", label: "全部状态" },
  ...(Object.entries(JOB_STATUS_LABELS) as [JobStatus, string][]).map(([value, label]) => ({
    value,
    label,
  })),
];

/**
 * 任务类型筛选项：契约支持精确 `type` 与 `typePrefix`，这里统一编码成可放进 URL 的字符串。
 * `prefix:` 前缀表示服务端前缀筛选（如 `prefix:clay.` → `typePrefix=clay.`）。
 *
 * 约束：只能列出当前家庭任务视图真实可能出现的类型；系统任务（`ops.*`/`media.gc` 等）
 * `family_id=null` 不在家庭视图，列出来只会得到永远为空的筛选，故不提供。
 */
export const JOB_TYPE_FILTER_OPTIONS: readonly { value: string; label: string }[] = [
  { value: "", label: "全部类型" },
  { value: "prefix:clay.", label: "模型生成（clay.*）" },
  { value: "prefix:media.", label: "媒体处理（media.*）" },
  { value: "prefix:search.", label: "检索索引（search.*）" },
  { value: "prefix:ai.", label: "AI 任务（ai.*）" },
  { value: "prefix:export.", label: "导出（export.*）" },
  { value: "prefix:notify.", label: "通知（notify.*）" },
];

/** 系统任务说明（不在家庭任务视图；避免用户误以为筛选失效）。 */
export const JOB_SYSTEM_TASK_NOTE =
  "运维清理、媒体回收、全量索引重建等系统任务不属于家庭视图，因此不在本页类型筛选中；需要时在主机用 ops 命令或查看运维中心状态。";

/** 任务类型可读名（行与详情共用；未知类型原样展示便于排查）。 */
export const JOB_TYPE_LABELS: Readonly<Record<JobType, string>> = {
  "media.thumbnail": "缩略图生成",
  "media.gc": "媒体回收",
  "model.generate": "模型生成",
  "model.render": "模型渲染",
  "model.review": "模型审查",
  "model.publish": "模型发布",
  "model.continue": "模型续作",
  "model.batch": "模型批量",
  "clay.generate": "Clay 模型生成",
  "clay.render": "Clay 模型渲染",
  "clay.review": "Clay 模型审查",
  "clay.publish": "Clay 模型发布",
  "clay.continue": "Clay 模型续作",
  "clay.recompile": "Clay 模型重编译",
  "clay.batch": "Clay 模型批量",
  "search.index.item": "物品索引",
  "search.reindex.family": "家庭索引重建",
  "ai.storage_advice": "收纳建议",
  "ai.memory.aggregate": "家庭记忆聚合",
  "export.family": "家庭导出",
  "notify.reminder.scan": "提醒扫描",
  "ops.cleanup": "运维清理",
};

/** 任务类型展示名。 */
export function jobTypeLabel(type: string): string {
  return JOB_TYPE_LABELS[type as JobType] ?? type;
}

/** 任务筛选状态（来自 URL，非法值回落到“全部”）。 */
export interface JobsFilterState {
  status: "" | JobStatus;
  type: string;
}

/** 类型筛选值编码 → 查询参数。 */
export interface JobTypeFilterQuery {
  type?: JobType;
  typePrefix?: string;
}

/** 解析类型筛选值；非法/不完整（前缀未以 `.` 结尾）时视为“全部”。 */
export function parseJobTypeFilter(value: string): JobTypeFilterQuery {
  if (!value) return {};
  if (value.startsWith("prefix:")) {
    const prefix = value.slice("prefix:".length);
    return prefix.length > 1 && prefix.endsWith(".") ? { typePrefix: prefix } : {};
  }
  return (JobTypeEnum.options as readonly string[]).includes(value)
    ? { type: value as JobType }
    : {};
}

/** 类型筛选值编码 → URL 参数值；非法查询回落为空串（不制造无效 URL）。 */
export function jobTypeFilterValue(filter: JobTypeFilterQuery): string {
  if (filter.type) return filter.type;
  if (filter.typePrefix && filter.typePrefix.endsWith(".")) return `prefix:${filter.typePrefix}`;
  return "";
}

/** 从 URL 读取任务筛选；非法状态回落到“全部”。 */
export function parseJobsFilterState(params: URLSearchParams): JobsFilterState {
  const rawStatus = params.get("status") ?? "";
  const knownStatuses = Object.keys(JOB_STATUS_LABELS) as JobStatus[];
  const status = (knownStatuses as string[]).includes(rawStatus)
    ? (rawStatus as JobStatus)
    : "";
  const rawType = params.get("type") ?? "";
  return { status, type: jobTypeFilterValue(parseJobTypeFilter(rawType)) };
}

/** 任务筛选状态 → 服务端查询（limit 固定 50，与列表契约一致）。 */
export function buildJobsQuery(state: JobsFilterState, limit = 50): AdminJobsQuery {
  const typeFilter = parseJobTypeFilter(state.type);
  return {
    limit,
    ...(state.status ? { status: state.status } : {}),
    ...typeFilter,
  };
}

/**
 * 任务重试可用性：契约提供 `POST /admin/jobs/:id/retry`（仅 dead → queued）。
 *
 * 返回禁用原因供按钮 title 与页面脚注共用；非 dead 任务不可重试（服务端 409）。
 */
export interface JobActionAvailability {
  available: boolean;
  reason: string | null;
}

/** 重试可用性（仅 dead；有 run 或历史任务一致）。 */
export function jobRetryAvailability(job: Job): JobActionAvailability {
  if (job.status === "dead") return { available: true, reason: null };
  if (job.status === "queued" || job.status === "running") {
    return { available: false, reason: "任务仍在排队/执行中，不能重试。" };
  }
  return { available: false, reason: "只有死信（dead）任务可以重试；已完成任务无需重试。" };
}

/** 取消可用性（queued 立即取消，running 等待检查点；终态不可取消）。 */
export function jobCancelAvailability(job: Job): JobActionAvailability {
  if (job.status === "queued") return { available: true, reason: null };
  if (job.status === "running") {
    return { available: true, reason: "运行中：取消会在下一个检查点生效。" };
  }
  if (job.cancelRequestedAt) {
    return { available: false, reason: "已提交取消请求，等待任务结束。" };
  }
  return { available: false, reason: "任务已结束，无需取消。" };
}

/**
 * 任务重试的通用边界说明（页面 banner 用；与可用性函数互补）。
 */
export const JOB_RETRY_NOTE =
  "死信任务可在详情中重试（按原请求重新入队，保留原任务用于追溯）；非 dead 任务不可重试。";

/**
 * 任务阶段可读名（常见阶段；未知阶段原样展示便于排障）。
 */
export const JOB_STAGE_LABELS: Readonly<Record<string, string>> = {
  queued: "排队",
  preprocess: "预处理",
  generate: "生成",
  generation: "生成",
  render: "渲染",
  review: "审查",
  publish: "发布",
  thumbnail: "生成缩略图",
  upload: "上传",
  download: "下载",
  reindex: "重建索引",
  export: "导出",
  gc: "回收",
  cleanup: "清理",
  notify: "发送通知",
  complete: "收尾",
};

/** 阶段可读名。 */
export function jobStageLabel(stage: string | null): string {
  if (!stage) return "—";
  return JOB_STAGE_LABELS[stage] ?? stage;
}

/** 失败错误码 → 下一步建议（未知码给通用建议；不展示原始 detail）。 */
export const JOB_ERROR_HINTS: Readonly<Record<string, string>> = {
  INTERNAL: "服务内部错误：先重试；持续失败时查看 Worker 日志与依赖服务健康。",
  NOT_READY: "依赖服务未就绪（模型/渲染/存储）：检查服务健康后重试。",
  TIMEOUT: "执行超时：任务较大或依赖阻塞；确认资源后可重试。",
  RATE_LIMITED: "第三方限流：稍后重试，避免连续触发。",
  VALIDATION_FAILED: "请求参数不合法：请在来源视图修正后重新发起。",
  NOT_FOUND: "来源对象已不存在：任务无法继续，请确认来源后重新发起。",
};

/** 失败错误码建议。 */
export function jobErrorHint(code: string | null): string | null {
  if (!code) return null;
  return JOB_ERROR_HINTS[code] ?? "未知错误：可重试；持续失败时带任务 id 到主机查看 Worker 日志。";
}

/** 任务来源视图（可点）；无可靠深链时返回 null（不伪造来源入口）。 */
export function jobSourceHref(job: Job): { href: string; label: string } | null {
  if (job.type.startsWith("clay.")) return { href: "/admin/models", label: "模型工作室" };
  if (job.type.startsWith("export.")) return { href: "/admin/items", label: "物品管理（导出）" };
  return null;
}

/** 任务来源说明（没有深链时的人话说明）。 */
export function jobSourceNote(job: Job): string | null {
  const source = jobSourceHref(job);
  if (source) return null;
  if (job.type.startsWith("media.") || job.type.startsWith("search.")) {
    return "该任务由系统自动创建（媒体/索引），没有独立来源页；失败时优先重试或等待下一轮自动任务。";
  }
  if (job.type.startsWith("ai.") || job.type.startsWith("notify.")) {
    return "该任务由 AI/通知流程创建；失败可在来源功能重新发起，或在此重试死信任务。";
  }
  return null;
}

/** 任务耗时可读文案：创建 → 结束（进行中按当前时间）。 */
export function jobDurationText(job: Job, nowMs = Date.now()): string {
  const start = new Date(job.createdAt).getTime();
  if (Number.isNaN(start)) return "—";
  const endIso = job.finishedAt ?? (job.status === "queued" || job.status === "running" ? null : job.updatedAt);
  const end = endIso ? new Date(endIso).getTime() : nowMs;
  if (Number.isNaN(end)) return "—";
  const seconds = Math.max(0, Math.round((end - start) / 1000));
  if (seconds < 60) return `${seconds} 秒`;
  const minutes = Math.floor(seconds / 60);
  const restSeconds = seconds % 60;
  if (minutes < 60) return `${minutes} 分 ${restSeconds} 秒`;
  const hours = Math.floor(minutes / 60);
  if (hours >= 24) {
    const days = Math.floor(hours / 24);
    return `${days} 天 ${hours % 24} 小时`;
  }
  return `${hours} 小时 ${minutes % 60} 分`;
}

/** 任务错误摘要（列表行用；无错误返回 null）。 */
export function jobErrorSummary(job: Job): string | null {
  if (!job.error) return null;
  return `${job.error.code} · ${job.error.message}`;
}

/** 任务错误码（详情用；无错误返回“—”）。 */
export function jobErrorCode(job: Job): string {
  return job.error?.code ?? "—";
}

/** 详情行：标签 + 值，`mono` 标记等宽展示（id / 错误码）。 */
export interface DetailLine {
  label: string;
  value: string;
  mono?: boolean;
}

/** 任务详情行（任务视图的详情区共用）。 */
export function jobDetailLines(job: Job): DetailLine[] {
  const lines: DetailLine[] = [
    { label: "任务 id", value: job.id, mono: true },
    { label: "类型", value: `${jobTypeLabel(job.type)}（${job.type}）` },
    { label: "状态", value: JOB_STATUS_LABELS[job.status] },
    { label: "进度", value: `${clampPercent(job.progress)}%` },
    { label: "阶段", value: jobStageLabel(job.stage) },
    { label: "尝试次数", value: `${job.attempts} / ${job.maxAttempts}` },
    {
      label: "人工闸门",
      value: job.waitingHuman
        ? `等待人工${job.waitingReason ? `（${job.waitingReason}）` : ""}`
        : "无",
    },
    { label: "创建时间", value: formatDateTime(job.createdAt) },
    { label: "更新时间", value: formatDateTime(job.updatedAt) },
    { label: "结束时间", value: formatDateTime(job.finishedAt) },
  ];
  if (job.cancelRequestedAt) {
    lines.push({ label: "取消请求", value: formatDateTime(job.cancelRequestedAt) });
  }
  if (job.error) {
    lines.push({
      label: "错误",
      value: `${job.error.code} · ${job.error.message}${job.error.stage ? `（阶段 ${jobStageLabel(job.error.stage)}）` : ""}`,
      mono: true,
    });
    const hint = jobErrorHint(job.error.code);
    if (hint) lines.push({ label: "下一步", value: hint });
  }
  const source = jobSourceHref(job);
  if (source) lines.push({ label: "来源视图", value: `${source.label}（${source.href}）` });
  return lines;
}

/* ------------------------------- 审计 ------------------------------- */

/** 审计结果筛选项（服务端 `result` 参数）。 */
export const AUDIT_RESULT_FILTER_OPTIONS: readonly { value: "" | "success" | "failure"; label: string }[] =
  [
    { value: "", label: "全部结果" },
    { value: "success", label: "成功" },
    { value: "failure", label: "失败" },
  ];

/** 审计时间范围筛选项（服务端 `createdFrom`；`all` = 不筛选）。 */
export type AuditTimeRange = "all" | "1h" | "24h" | "7d" | "30d";

/**
 * 审计默认时间范围：最近 30 天。
 *
 * @remarks 审计行长期追加且默认永久保留历史；默认收窄到 30 天，「全部时间」仍是显式可选项。
 */
export const AUDIT_DEFAULT_TIME_RANGE: AuditTimeRange = "30d";

/** 审计时间范围筛选项。 */
export const AUDIT_TIME_RANGE_OPTIONS: readonly { value: AuditTimeRange; label: string }[] = [
  { value: "all", label: "全部时间" },
  { value: "1h", label: "最近 1 小时" },
  { value: "24h", label: "最近 24 小时" },
  { value: "7d", label: "最近 7 天" },
  { value: "30d", label: "最近 30 天" },
];

const AUDIT_RANGE_MS: Readonly<Record<Exclude<AuditTimeRange, "all">, number>> = {
  "1h": 60 * 60 * 1000,
  "24h": 24 * 60 * 60 * 1000,
  "7d": 7 * 24 * 60 * 60 * 1000,
  "30d": 30 * 24 * 60 * 60 * 1000,
};

/**
 * 解析 URL 审计时间范围。
 *
 * @param raw URL 中 `range` 参数（可能缺失）。
 * @returns 已知取值原样返回；缺失/非法值回落到 {@link AUDIT_DEFAULT_TIME_RANGE}（最近 30 天）。
 */
export function parseAuditTimeRange(raw: string | null | undefined): AuditTimeRange {
  const known = AUDIT_TIME_RANGE_OPTIONS.map((option) => option.value as string);
  if (raw === null || raw === undefined || raw === "") return AUDIT_DEFAULT_TIME_RANGE;
  return known.includes(raw) ? (raw as AuditTimeRange) : AUDIT_DEFAULT_TIME_RANGE;
}

/** 时间范围起点（毫秒）；“全部时间”/非法值返回 null。 */
export function auditRangeStart(range: string, nowMs: number): number | null {
  if (!range || range === "all") return null;
  const span = AUDIT_RANGE_MS[range as Exclude<AuditTimeRange, "all">];
  return span === undefined ? null : nowMs - span;
}

/** 审计筛选状态（全部为服务端参数：动作/动作前缀、操作者、实体、结果、时间范围）。 */
export interface AuditFilterState {
  /** 精确动作码（空串表示不筛）。 */
  action: string;
  /** 动作前缀（如 `admin.user.`；与 action 互斥，优先 action）。 */
  actionPrefix: string;
  actorId: string;
  entityType: string;
  /** 实体 id（成员详情深链带入；uuid）。 */
  entityId: string;
  result: "" | "success" | "failure";
  range: AuditTimeRange;
}

/** 空筛选（不做任何过滤；URL 无参数时视图用 `parseAuditTimeRange` 回落到默认 30 天）。 */
export const EMPTY_AUDIT_FILTERS: AuditFilterState = {
  action: "",
  actionPrefix: "",
  actorId: "",
  entityType: "",
  entityId: "",
  result: "",
  range: "all",
};

/**
 * 审计筛选 → 服务端查询。
 *
 * `range` 换算成 `createdFrom`（UTC ISO）；`entityId` 只在有实体类型时提交。
 */
export function buildAuditQuery(state: AuditFilterState, limit = 50, nowMs = Date.now()): AdminAuditQuery {
  const action = state.action.trim();
  const prefix = action ? "" : state.actionPrefix.trim();
  const actorId = state.actorId.trim();
  const entityType = state.entityType.trim();
  const entityId = state.entityId.trim();
  const start = auditRangeStart(state.range, nowMs);
  return {
    limit,
    ...(action ? { action } : {}),
    ...(prefix ? { actionPrefix: prefix } : {}),
    ...(actorId ? { actorId } : {}),
    ...(entityType ? { entityType } : {}),
    ...(entityId && entityType ? { entityId } : {}),
    ...(state.result ? { result: state.result } : {}),
    ...(start !== null ? { createdFrom: new Date(start).toISOString() } : {}),
  };
}

/** 已加载审计行的客户端兜底过滤（服务端筛选为主；这里只处理非法时间行的兜底）。 */
export function filterAuditRows(
  rows: readonly AdminAuditEntry[],
  state: Pick<AuditFilterState, "result" | "range">,
  nowMs = Date.now(),
): AdminAuditEntry[] {
  const start = auditRangeStart(state.range, nowMs);
  return rows.filter((row) => {
    if (state.result && row.result !== state.result) return false;
    if (start === null) return true;
    const createdAt = new Date(row.createdAt).getTime();
    return !Number.isNaN(createdAt) && createdAt >= start;
  });
}

/** 筛选说明：全部筛选由服务端执行，避免“只看已加载”的误导。 */
export const AUDIT_CLIENT_FILTER_BOUNDARY =
  "动作、实体、结果与时间范围均为服务端筛选（由游标分页查询带回匹配记录）。";

/** 摘要值序列化：文本原样、对象 JSON、超长截断，避免撑破详情面板。 */
function summaryValueText(value: unknown, maxLength = 80): string {
  if (value === null || value === undefined) return "—";
  if (typeof value === "string") return truncateText(value, maxLength);
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  try {
    return truncateText(JSON.stringify(value), maxLength);
  } catch {
    return "—";
  }
}

/** 文本截断（等宽详情区用）。 */
export function truncateText(text: string, maxLength = 80): string {
  return text.length > maxLength ? `${text.slice(0, maxLength - 1)}…` : text;
}

/** 审计摘要 → 逐行文本（键值对按 DTO 顺序，不做字段白名单）。 */
export function auditSummaryLines(summary: Record<string, unknown>): string[] {
  return Object.entries(summary).map(([key, value]) => `${key}: ${summaryValueText(value)}`);
}

/** 审计详情行（只读；不展示令牌、请求头或 IP；原始动作码/实体 id 只在详情出现）。 */
export function auditDetailLines(entry: AdminAuditEntry): DetailLine[] {
  const lines: DetailLine[] = [
    { label: "审计 id", value: entry.id, mono: true },
    { label: "动作", value: `${auditActionLabel(entry.action)}（${entry.action}）` },
    { label: "操作者", value: entry.actorName ?? "系统" },
    { label: "结果", value: auditResultLabel(entry.result) },
    {
      label: "实体",
      value: entry.entityType
        ? `${auditEntityLabel(entry.entityType)}${entry.entityId ? ` · ${entry.entityId}` : ""}`
        : "—",
      mono: Boolean(entry.entityId),
    },
    { label: "时间", value: formatDateTime(entry.createdAt) },
  ];
  if (entry.failureCode) {
    lines.push({ label: "错误码", value: `${auditFailureLabel(entry.failureCode)}（${entry.failureCode}）`, mono: true });
  }
  if (entry.requestId) {
    lines.push({ label: "请求 id", value: entry.requestId, mono: true });
  }
  return lines;
}

/** 审计动作筛选项（按分组：整组前缀 + 单个动作，值编码为 `prefix:` 或动作码）。 */
export interface AuditActionFilterOption {
  value: string;
  label: string;
}

/** 审计动作筛选项（选项值同时编码前缀与精确动作，URL 可读、可复制）。 */
export const AUDIT_ACTION_FILTER_OPTIONS: readonly AuditActionFilterOption[] = [
  { value: "", label: "全部动作" },
  { value: "prefix:admin.user.", label: "账号治理（全部）" },
  { value: "prefix:family.member.", label: "成员治理（全部）" },
  { value: "prefix:family.invitation.", label: "邀请（全部）" },
  { value: "prefix:ops.", label: "运维任务（全部）" },
  { value: "prefix:item.", label: "物品（全部）" },
  ...Object.entries(AUDIT_ACTION_LABELS).map(([value, label]) => ({ value, label })),
];

/** 解析动作筛选值 → action/actionPrefix。 */
export function parseAuditActionFilter(value: string): { action: string; actionPrefix: string } {
  if (!value) return { action: "", actionPrefix: "" };
  if (value.startsWith("prefix:")) {
    const prefix = value.slice("prefix:".length);
    return prefix.length > 1 ? { action: "", actionPrefix: prefix } : { action: "", actionPrefix: "" };
  }
  return { action: value, actionPrefix: "" };
}

/** 审计实体类型筛选项（与后端实体字典同源；成员详情深链用 user）。 */
export const AUDIT_ENTITY_FILTER_OPTIONS: readonly { value: string; label: string }[] = [
  { value: "", label: "全部实体" },
  { value: "user", label: "用户账号" },
  { value: "session", label: "登录会话" },
  { value: "passkey", label: "Passkey" },
  { value: "member", label: "家庭成员" },
  { value: "invitation", label: "邀请" },
  { value: "item", label: "物品" },
  { value: "job", label: "后台任务" },
  { value: "family", label: "家庭" },
  { value: "import_batch", label: "导入批次" },
];

/** 是否为已知审计实体类型。 */
export function isKnownAuditEntityType(value: string): boolean {
  return AUDIT_ENTITY_FILTER_OPTIONS.some((option) => option.value === value);
}

/** 动作筛选状态 → URL 值（用于回显筛选下拉）。 */
export function auditActionFilterValue(state: Pick<AuditFilterState, "action" | "actionPrefix">): string {
  if (state.action) return state.action;
  if (state.actionPrefix) return `prefix:${state.actionPrefix}`;
  return "";
}

/* ------------------------------- 存储 ------------------------------- */

/** 媒体配额告警阈值（占配额比例）：达到警告线提示清理/扩容，达到危险线提示可能写入失败。 */
export const STORAGE_QUOTA_WARN_RATIO = 0.8;
/** 媒体配额危险阈值。 */
export const STORAGE_QUOTA_DANGER_RATIO = 0.95;
/** 磁盘水位警告阈值（0–1）。 */
export const STORAGE_DISK_WARN_RATIO = 0.8;
/** 磁盘水位危险阈值（0–1）。 */
export const STORAGE_DISK_DANGER_RATIO = 0.9;

/** 存储告警条目。 */
export interface StorageAlert {
  id: "quota" | "disk";
  tone: "warn" | "danger";
  text: string;
}

/** 媒体配额比例（0–1）；配额为 0 时返回 0，避免除零。 */
export function storageQuotaRatio(stats: StorageStatsResponse): number {
  if (!Number.isFinite(stats.mediaQuotaBytes) || stats.mediaQuotaBytes <= 0) return 0;
  const ratio = stats.mediaBytes / stats.mediaQuotaBytes;
  if (!Number.isFinite(ratio)) return 0;
  return Math.min(1, Math.max(0, ratio));
}

/** 媒体配额剩余字节（不小于 0）。 */
export function storageQuotaRemaining(stats: StorageStatsResponse): number {
  return Math.max(0, stats.mediaQuotaBytes - stats.mediaBytes);
}

/** 水位告警（只提示，不提供清理入口）。 */
export function storageAlerts(stats: StorageStatsResponse): StorageAlert[] {
  const alerts: StorageAlert[] = [];
  const quotaRatio = storageQuotaRatio(stats);
  if (quotaRatio >= STORAGE_QUOTA_DANGER_RATIO) {
    alerts.push({
      id: "quota",
      tone: "danger",
      text: `家庭媒体配额已用 ${formatRatio(quotaRatio)}，超过 ${Math.round(
        STORAGE_QUOTA_DANGER_RATIO * 100,
      )}% 危险线：上传与导出可能失败，请清理媒体或扩容。`,
    });
  } else if (quotaRatio >= STORAGE_QUOTA_WARN_RATIO) {
    alerts.push({
      id: "quota",
      tone: "warn",
      text: `家庭媒体配额已用 ${formatRatio(quotaRatio)}，超过 ${Math.round(
        STORAGE_QUOTA_WARN_RATIO * 100,
      )}% 提醒线：建议清理不再需要的照片。`,
    });
  }
  const diskRatio = Number.isFinite(stats.diskUsedRatio)
    ? Math.min(1, Math.max(0, stats.diskUsedRatio))
    : 0;
  if (diskRatio >= STORAGE_DISK_DANGER_RATIO) {
    alerts.push({
      id: "disk",
      tone: "danger",
      text: `磁盘水位 ${formatRatio(diskRatio)}，超过 ${Math.round(
        STORAGE_DISK_DANGER_RATIO * 100,
      )}% 危险线：服务端写入可能失败，请联系运维。`,
    });
  } else if (diskRatio >= STORAGE_DISK_WARN_RATIO) {
    alerts.push({
      id: "disk",
      tone: "warn",
      text: `磁盘水位 ${formatRatio(diskRatio)}，超过 ${Math.round(
        STORAGE_DISK_WARN_RATIO * 100,
      )}% 提醒线：请关注磁盘容量。`,
    });
  }
  return alerts;
}

/** 存储只读边界说明（管理台不提供清理/删除/扩容入口，但给出可执行交接）。 */
export function storageAlertThresholdText(): string {
  return "能力边界：存储统计只读；清理只能经主机 ops gc（先 --dry-run 预演）与 ops doctor 诊断，媒体回收由服务端任务执行，管理台不提供删除/扩容入口。";
}

/** 存储页交接命令（复制到 .51 受控跳板终端执行；管理台不执行）。 */
export interface StorageHandoffCommand {
  id: "gc-dry-run" | "gc" | "doctor" | "status";
  label: string;
  command: string;
  purpose: string;
  risk: "read" | "change";
}

/** 存储排障与清理的交接命令（与 ops 命令面一致）。 */
export const STORAGE_HANDOFF_COMMANDS: readonly StorageHandoffCommand[] = [
  {
    id: "gc-dry-run",
    label: "清理预演",
    command: "ops --env production gc --dry-run",
    purpose: "列出可清理的旧站点版本与过程目录（不删除），确认后再执行清理",
    risk: "read",
  },
  {
    id: "gc",
    label: "执行清理",
    command: "ops --env production gc",
    purpose: "按保留策略删除旧版本；current/previous 永不清理",
    risk: "change",
  },
  {
    id: "doctor",
    label: "宿主自检",
    command: "ops --env production doctor --json",
    purpose: "检查磁盘水位与容器/单元/证书等主机事实",
    risk: "read",
  },
  {
    id: "status",
    label: "刷新聚合状态",
    command: "ops --env production status --json",
    purpose: "重新生成运维中心读取的状态快照，核对磁盘口径",
    risk: "read",
  },
];

/** 存储指标卡文本（只读；数值全部来自 DTO）。 */
export interface StorageMetric {
  id: "media" | "files" | "exports" | "quota" | "disk";
  label: string;
  value: string;
  hint: string;
}

/** 存储指标卡（视图直接渲染，避免在 JSX 里重复格式化）。 */
export function storageMetrics(stats: StorageStatsResponse): StorageMetric[] {
  const quotaRatio = storageQuotaRatio(stats);
  return [
    {
      id: "media",
      label: "媒体体积（家庭当前）",
      value: formatBytes(stats.mediaBytes),
      hint: `共 ${stats.fileCount} 个文件；这是家庭当前媒体口径，不含备份快照的媒体归档。`,
    },
    {
      id: "files",
      label: "文件数",
      value: String(stats.fileCount),
      hint: "照片与模型文件",
    },
    {
      id: "exports",
      label: "导出产物",
      value: formatBytes(stats.exportBytes),
      hint: "导出任务生成的文件",
    },
    {
      id: "quota",
      label: "家庭媒体配额",
      value: `${formatRatio(quotaRatio)} 已用`,
      hint: `剩余 ${formatBytes(storageQuotaRemaining(stats))} / ${formatBytes(stats.mediaQuotaBytes)}`,
    },
    {
      id: "disk",
      label: "磁盘水位（主机盘）",
      value: formatRatio(stats.diskUsedRatio),
      hint: "主机磁盘使用比例（只读）：与运维中心状态快照同一物理盘，但采集时间可能不同。",
    },
  ];
}
