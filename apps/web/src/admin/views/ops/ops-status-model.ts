/**
 * 管理台「运维中心」状态区块模型：缺失区块、备份权威、演练计数、部署摘要、
 * 证书口径、定时器人话名与旧版本清理候选。
 *
 * 职责：把契约字段翻译成口径明确的展示文本/色调；缺失与未知不伪造。
 * 边界：不按数值自造「异常」级别（严重度由服务端告警给出）；不渲染组件。
 * 依赖方向：`./ops-contract`、`./ops-format`、`./ops-action`、`./model`。
 */
import type { AdminOpsStatus } from "@guiwei/shared";

import { formatBytes } from "../../../features/admin/model";
import { type AdminTone, toneBadgeClass } from "./model";
import {
  opsCertificateStatusLabel,
  opsDeployResultLabel,
  opsDeployResultTone,
  opsResultStatusLabel,
} from "./ops-action";
import type {
  OpsBackupHistoryEntry,
  OpsBackupSection,
  OpsCertificateSection,
  OpsCdnStatus,
  OpsCiInfo,
  OpsDeployHistoryEntry,
  OpsDeployInfo,
  OpsDoctor,
  OpsLastBackup,
  OpsMaintenance,
  OpsServiceHealth,
  OpsSystemSection,
  OpsTimer,
} from "./ops-contract";
import { formatRelativeTime, formatScheduleTime, truncateOpsText } from "./ops-format";

/* ------------------------------ 区块缺失与页面态 ------------------------------ */

/** 缺失区块的可读名与对应详情面。 */
export interface OpsMissingSection {
  id: "backup" | "releases" | "certificate" | "system" | "actions";
  label: string;
}

/** 缺失区块清单（部分降级时逐块提示，不当成整页错误）。 */
export function opsMissingSections(status: AdminOpsStatus): OpsMissingSection[] {
  const missing: OpsMissingSection[] = [];
  if (status.backup === null) missing.push({ id: "backup", label: "数据恢复" });
  if (status.releases === null) missing.push({ id: "releases", label: "站点与发布" });
  if (status.certificate === null) missing.push({ id: "certificate", label: "证书" });
  if (status.system === null) missing.push({ id: "system", label: "主机与计划" });
  if (status.actions === null) missing.push({ id: "actions", label: "最近活动" });
  return missing;
}

/** 缺失区块的可读名列表（页脚/提示行用）。 */
export function opsMissingSectionLabels(status: AdminOpsStatus): string[] {
  return opsMissingSections(status).map((section) => section.label);
}

/** 全部业务段缺失（状态文件缺失/不可读的可读空态）。 */
export function isOpsStatusEmpty(status: AdminOpsStatus): boolean {
  return (
    status.backup === null &&
    status.releases === null &&
    status.certificate === null &&
    status.system === null &&
    status.actions === null
  );
}

/* ------------------------------ 备份口径 ------------------------------ */

/** 备份权威：OSS 远端 / 本地隔离归档 / 状态未提供。 */
export type OpsBackupAuthorityKind = "oss" | "local-archive" | "unknown";

/** 备份权威文案。 */
export interface OpsBackupAuthority {
  kind: OpsBackupAuthorityKind;
  /** 短标签（模块 headline 用）。 */
  label: string;
  /** 口径说明（模块脚注/详情用）。 */
  hint: string;
}

/**
 * 从现有契约推导备份权威：只有 `remoteDir` 以 `oss://` 开头才可断言 OSS；
 * 否则不伪造 OSS（开发环境通常是本地隔离归档，`backup-local.json` 的权威字段尚未投影）。
 */
export function opsBackupAuthority(last: OpsLastBackup | null): OpsBackupAuthority {
  if (!last) {
    return { kind: "unknown", label: "未记录", hint: "状态文件没有最近备份记录。" };
  }
  const remoteDir = last.remoteDir?.trim() ?? "";
  if (remoteDir.startsWith("oss://")) {
    return {
      kind: "oss",
      label: "OSS 远端备份",
      hint: "备份权威存储在 OSS；本地只保留备份过程中的临时目录。",
    };
  }
  if (last.verified) {
    return {
      kind: "unknown",
      label: "已校验（位置未提供）",
      hint: "状态文件没有远端目录：无法确认是 OSS 还是本地隔离归档；开发环境不使用 OSS，属开发口径。",
    };
  }
  return {
    kind: "unknown",
    label: "位置未知",
    hint: "状态文件没有远端目录，且未完成远端校验：请通过备份与恢复手册确认权威存储。",
  };
}

/** 备份是否已远端校验（区分权威口径，避免 dev 冒充 OSS）。 */
export function opsBackupVerifiedText(last: OpsLastBackup | null): string {
  if (!last) return "未记录";
  const authority = opsBackupAuthority(last);
  if (!last.verified) return "未完成远端校验";
  if (authority.kind === "oss") return "已远端校验";
  if (authority.kind === "local-archive") return "已校验（本地归档）";
  return "已校验（位置未提供）";
}

/** 备份模块色调：失败红、未校验黄、本地归档/未知灰。 */
export function opsBackupTone(backup: OpsBackupSection | null): AdminTone {
  if (!backup || !backup.lastBackup) return "muted";
  const last = backup.lastBackup;
  if (last.status === "failed") return "danger";
  if (!last.verified) return "warn";
  return opsBackupAuthority(last).kind === "oss" ? "ok" : "muted";
}

/** 备份保留期文案：`days<=0` 表示策略未知，绝不显示「保留 0 天」。 */
export function opsBackupRetentionText(retention: OpsBackupSection["retention"]): string {
  if (retention.days <= 0) return "保留策略未提供";
  return `保留 ${retention.days} 天`;
}

/** 备份体积摘要（DB 转储 + 媒体）。 */
export function opsBackupVolumeText(backup: OpsLastBackup): string {
  const parts: string[] = [];
  if (backup.dbBytes !== null) parts.push(`DB ${formatBytes(backup.dbBytes)}`);
  if (backup.mediaFiles !== null) {
    const size = backup.mediaBytes === null ? "" : `（${formatBytes(backup.mediaBytes)}）`;
    parts.push(`媒体 ${backup.mediaFiles} 个${size}`);
  }
  return parts.length > 0 ? parts.join(" · ") : "体积未提供";
}

/** 演练计数的业务名映射；未知键折叠为「其他」。 */
const DRILL_COUNT_LABELS: Readonly<Record<string, string>> = {
  catalog_entries: "商品目录条目",
  clay_models: "模型",
  families: "家庭",
  media_files: "媒体文件",
  schema_migrations: "数据库迁移",
};

/** 演练计数 → 业务名行（详情用；未知键折叠数量）。 */
export function opsDrillCountLines(counts: Record<string, number>): { label: string; value: string }[] {
  const lines: { label: string; value: string }[] = [];
  let unknown = 0;
  for (const [key, value] of Object.entries(counts)) {
    const label = DRILL_COUNT_LABELS[key];
    if (label) lines.push({ label, value: String(value) });
    else unknown += 1;
  }
  if (unknown > 0) lines.push({ label: "其他计数", value: `${unknown} 项` });
  return lines;
}

/* ------------------------------ 部署与证书 ------------------------------ */

/** 上次部署摘要；没有部署记录返回 null（不显示"上次部署成功"的假象）。 */
export function opsDeploySummary(ci: OpsCiInfo | null, nowMs = Date.now()): string | null {
  if (!ci) return null;
  const tag = ci.tag ? ` · ${truncateOpsText(ci.tag, 24)}` : "";
  const at = ci.at ? ` · ${formatRelativeTime(ci.at, nowMs)}` : "";
  return `${opsDeployResultLabel(ci.lastResult)}${tag}${at}`;
}

/** 证书色调：失败/≤7 天红，warning/≤30 天黄，未启用 CDN/未知灰。 */
export function opsCertificateTone(certificate: OpsCertificateSection | null): AdminTone {
  if (!certificate) return "muted";
  if (certificate.status === "not-enabled") return "muted";
  if (certificate.status === "failed") return "danger";
  if (certificate.daysLeft !== null && certificate.daysLeft <= 7) return "danger";
  if (certificate.status === "warning") return "warn";
  if (certificate.daysLeft !== null && certificate.daysLeft <= 30) return "warn";
  if (certificate.status === "ok") return "ok";
  return "muted";
}

/** 证书状态徽标类名。 */
export function opsCertificateBadgeClass(certificate: OpsCertificateSection | null): string {
  return toneBadgeClass(opsCertificateTone(certificate));
}

/** 证书一行摘要（状态 + 剩余天数）；未知时优先展示主机给出的原因。 */
export function opsCertificateSummary(certificate: OpsCertificateSection | null): string {
  if (!certificate) return "未采集";
  if (certificate.status === "not-enabled") return opsCertificateStatusLabel(certificate.status);
  if (certificate.status === "unknown") {
    const message = opsCertificateMessage(certificate);
    return message ? `未知（${truncateOpsText(message, 40)}）` : "未知（原因未提供）";
  }
  if (certificate.daysLeft === null) return opsCertificateStatusLabel(certificate.status);
  return `${opsCertificateStatusLabel(certificate.status)} · ${certificate.daysLeft} 天后到期`;
}

/** 证书未知时的解释（优先主机 message/mode，其次给默认排查口径）；非未知返回 null。 */
export function opsCertificateUnknownHint(certificate: OpsCertificateSection | null): string | null {
  if (!certificate || certificate.status !== "unknown") return null;
  const message = opsCertificateMessage(certificate);
  if (message) {
    // 主机消息已说明未启用 CDN 时不再追加重复口径。
    if (certificate.mode === "internal-ca" && !message.includes("未启用 CDN")) {
      return `${message}（该环境未启用 CDN）`;
    }
    return message;
  }
  if (certificate.mode === "internal-ca") {
    return "该环境未启用 CDN：入口证书由宿主 Caddy 承载，不在管理台检查；启用 CDN 后请检查 CDN 证书与主机 cert 状态文件。";
  }
  return "主机未提供证书状态原因：请检查 cert 状态文件，公网环境可用 ops cdn verify 诊断。";
}

/** 证书是否需要显示续期动作（临期/异常）；未知不自动建议。 */
export function opsCertRenewalNeeded(certificate: OpsCertificateSection | null): boolean {
  if (!certificate || certificate.status === "unknown") return false;
  if (certificate.status === "failed" || certificate.status === "warning") return true;
  return certificate.daysLeft !== null && certificate.daysLeft <= 30;
}

/* ------------------------------ 定时器 ------------------------------ */

/** 定时器业务类型。 */
export type OpsTimerKind = "backup" | "verify" | "status" | "doctor" | "other";

/** 定时器的人话名与业务类型；未知 unit 原样展示。 */
export function opsTimerKind(unit: string): OpsTimerKind {
  if (unit.endsWith("backup-verify.timer")) return "verify";
  if (unit.endsWith("backup.timer")) return "backup";
  if (unit.endsWith("ops-status.timer")) return "status";
  if (unit.endsWith("ops-doctor.timer")) return "doctor";
  return "other";
}

/** 定时器业务名（详情/主机带用）。 */
export function opsTimerLabel(unit: string): string {
  const kind = opsTimerKind(unit);
  if (kind === "backup") return "每日备份";
  if (kind === "verify") return "每周校验";
  if (kind === "status") return "状态刷新";
  if (kind === "doctor") return "每日自检";
  return unit;
}

/** 定时器展示行（人话名 + unit + 下次执行 + 状态）。 */
export interface OpsTimerRow {
  unit: string;
  label: string;
  kind: OpsTimerKind;
  nextRun: string | null;
  active: boolean;
}

/** 定时器行映射（保持服务端顺序）。 */
export function opsTimerRows(timers: readonly OpsTimer[]): OpsTimerRow[] {
  return timers.map((timer) => ({
    unit: timer.unit,
    label: opsTimerLabel(timer.unit),
    kind: opsTimerKind(timer.unit),
    nextRun: timer.nextRun,
    active: timer.active,
  }));
}

/** 按业务类型找定时器（第一个匹配）；没有返回 null。 */
export function opsFindTimer(timers: readonly OpsTimer[], kind: OpsTimerKind): OpsTimerRow | null {
  return opsTimerRows(timers).find((timer) => timer.kind === kind) ?? null;
}

/** 下次自动备份文案：来自备份定时器；取不到时明确「时间未知」。 */
export function opsNextBackupText(system: OpsSystemSection | null, nowMs = Date.now()): string {
  if (!system) return "时间未知";
  const timer = opsFindTimer(system.timers, "backup");
  if (!timer || timer.nextRun === null) return "时间未知";
  return formatScheduleTime(timer.nextRun, nowMs);
}

/** 下次校验文案。 */
export function opsNextVerifyText(system: OpsSystemSection | null, nowMs = Date.now()): string {
  if (!system) return "时间未知";
  const timer = opsFindTimer(system.timers, "verify");
  if (!timer || timer.nextRun === null) return "时间未知";
  return formatScheduleTime(timer.nextRun, nowMs);
}


/* ------------------------------ 契约扩展：备份可恢复结论 ------------------------------ */

/** 备份「恢复就绪」状态：任一环节失败/缺失都不得显示「可恢复」。 */
export type OpsBackupReadinessState =
  | "ready"
  | "unverified"
  | "verify-failed"
  | "drill-failed"
  | "backup-failed"
  | "no-backup"
  | "unknown";

/** 备份恢复就绪模型（M1 首屏与详情共用的唯一结论）。 */
export interface OpsBackupReadiness {
  state: OpsBackupReadinessState;
  tone: AdminTone;
  /** 徽标文案：可恢复 / 待校验 / 校验失败 / 演练失败 / 备份失败 / 无备份 / 状态未知。 */
  statusLabel: string;
  /** headline：最近备份时间 + 结果。 */
  headline: string;
  /** 为什么是这个结论（不可恢复时写清失败环节与原因）。 */
  reason: string;
  /** 下一步可执行/交接动作（人话，不含命令）。 */
  nextSteps: readonly string[];
}

/** 校验结果视为有效的最大年龄（天）：超过后「已校验」不足以证明当前备份可读。 */
export const OPS_VERIFY_MAX_AGE_DAYS = 8;
/** 演练结果视为有效的最大年龄（天）：超过后恢复流程未被近期验证。 */
export const OPS_DRILL_MAX_AGE_DAYS = 90;

/** 最近一次校验失败是否晚于最近一次成功校验（失败必须压过旧成功）。 */
export function opsVerifyFailureCurrent(backup: OpsBackupSection): boolean {
  const failure = backup.lastVerifyFailure;
  if (!failure) return false;
  const failureAt = failure.at ? Date.parse(failure.at) : Number.NaN;
  const verifyAt = backup.lastVerify?.at ? Date.parse(backup.lastVerify.at) : Number.NaN;
  if (!Number.isFinite(failureAt)) return true;
  if (!Number.isFinite(verifyAt)) return true;
  return failureAt >= verifyAt;
}

/** 年龄（天）；非法时间返回 null。 */
function ageDays(iso: string | null, nowMs: number): number | null {
  if (!iso) return null;
  const time = Date.parse(iso);
  if (!Number.isFinite(time)) return null;
  return Math.max(0, (nowMs - time) / 86_400_000);
}

/**
 * 备份恢复就绪结论（P0：可恢复必须同时满足备份成功、针对该备份的校验通过、近期演练成功）。
 *
 * @param backup 备份区块；缺失时返回 unknown。
 * @param nowMs 当前时间毫秒（阈值判断用）。
 * @returns 结论模型（色调/徽标/headline/原因/下一步）。
 */
export function opsBackupReadiness(backup: OpsBackupSection | null, nowMs = Date.now()): OpsBackupReadiness {
  if (backup === null) {
    return {
      state: "unknown",
      tone: "muted",
      statusLabel: "状态未知",
      headline: "无法读取备份状态",
      reason: "状态文件没有备份段：不能确认备份是否可恢复。",
      nextSteps: ["刷新页面", "在主机执行 ops status --json 检查状态文件与备份定时器"],
    };
  }
  const last = backup.lastBackup;
  if (!last) {
    return {
      state: "no-backup",
      tone: "muted",
      statusLabel: "无备份",
      headline: "尚无备份记录",
      reason: "没有备份点可用于恢复。",
      nextSteps: ["立即备份"],
    };
  }
  const relative = last.at ? formatRelativeTime(last.at, nowMs) : "时间未知";
  if (last.status === "failed") {
    const message = backup.lastFailure?.message ?? last.error ?? "主机未提供原因";
    return {
      state: "backup-failed",
      tone: "danger",
      statusLabel: "备份失败",
      headline: `最近备份 ${relative} · 失败`,
      reason: `最近一次备份失败：${truncateOpsText(message, 120)}`,
      nextSteps: ["重试备份", "在数据恢复详情查看失败记录与诊断"],
    };
  }
  if (last.status === "unknown") {
    return {
      state: "unknown",
      tone: "warn",
      statusLabel: "结果未知",
      headline: `最近备份 ${relative} · 结果未知`,
      reason: "最近一次备份没有明确结果：不能据此判断可恢复性。",
      nextSteps: ["重试备份", "在主机检查备份任务日志"],
    };
  }
  if (!last.verified) {
    return {
      state: "unverified",
      tone: "warn",
      statusLabel: "待校验",
      headline: `最近备份 ${relative} · 未完成远端校验`,
      reason: "备份已生成但尚未完成远端逐文件校验：可读性未证明。",
      nextSteps: ["校验备份"],
    };
  }
  if (opsVerifyFailureCurrent(backup)) {
    const failure = backup.lastVerifyFailure;
    return {
      state: "verify-failed",
      tone: "danger",
      statusLabel: "校验失败",
      headline: `最近备份 ${relative} · 最近一次校验失败`,
      reason: `最近一次校验失败：${truncateOpsText(failure?.message ?? "主机未提供原因", 120)}。旧的成功校验不能代表当前备份可读。`,
      nextSteps: ["重新校验备份", "在数据恢复详情查看失败历史"],
    };
  }
  const verify = backup.lastVerify;
  if (!verify) {
    return {
      state: "unverified",
      tone: "warn",
      statusLabel: "待校验",
      headline: `最近备份 ${relative} · 无校验记录`,
      reason: "尚无校验记录：备份完整性未证明。",
      nextSteps: ["校验备份"],
    };
  }
  if (verify.status === "failed") {
    return {
      state: "verify-failed",
      tone: "danger",
      statusLabel: "校验失败",
      headline: `最近备份 ${relative} · 最近一次校验失败`,
      reason: `最近一次校验失败：${truncateOpsText(verify.message ?? "主机未提供原因", 120)}。`,
      nextSteps: ["重新校验备份", "在数据恢复详情查看失败历史"],
    };
  }
  if (verify.status !== "ok") {
    return {
      state: "unverified",
      tone: "warn",
      statusLabel: "待校验",
      headline: `最近备份 ${relative} · 校验结果未知`,
      reason: `最近一次校验结果未知（${verify.message ?? "主机未提供原因"}）：完整性未证明。`,
      nextSteps: ["校验备份"],
    };
  }
  const verifyAge = ageDays(verify.at, nowMs);
  if (verifyAge !== null && verifyAge > OPS_VERIFY_MAX_AGE_DAYS) {
    return {
      state: "unverified",
      tone: "warn",
      statusLabel: "校验过期",
      headline: `最近备份 ${relative} · 校验结果为 ${Math.floor(verifyAge)} 天前`,
      reason: `最近一次成功校验已超过 ${OPS_VERIFY_MAX_AGE_DAYS} 天：不能证明当前备份仍可读。`,
      nextSteps: ["重新校验备份"],
    };
  }
  const drill = backup.lastDrill;
  if (!drill) {
    return {
      state: "unverified",
      tone: "warn",
      statusLabel: "未演练",
      headline: `最近备份 ${relative} · 已校验，未演练`,
      reason: "备份可读已证明，但恢复流程尚未演练：不能断言可恢复。",
      nextSteps: ["运行恢复演练", "按手册在主机执行 drill 交接命令"],
    };
  }
  if (drill.status !== "ok") {
    return {
      state: "drill-failed",
      tone: "danger",
      statusLabel: "演练失败",
      headline: `最近备份 ${relative} · 最近一次演练失败`,
      reason: `最近一次恢复演练失败：${truncateOpsText(drill.message ?? "主机未提供原因", 120)}。可恢复性不可信。`,
      nextSteps: ["查看失败历史", "重跑恢复演练"],
    };
  }
  const drillAge = ageDays(drill.at, nowMs);
  if (drillAge !== null && drillAge > OPS_DRILL_MAX_AGE_DAYS) {
    return {
      state: "drill-failed",
      tone: "warn",
      statusLabel: "演练过期",
      headline: `最近备份 ${relative} · 演练记录已 ${Math.floor(drillAge)} 天`,
      reason: `最近一次成功演练已超过 ${OPS_DRILL_MAX_AGE_DAYS} 天：恢复流程未近期验证。`,
      nextSteps: ["重跑恢复演练"],
    };
  }
  return {
    state: "ready",
    tone: "ok",
    statusLabel: "可恢复",
    headline: `最近备份 ${relative} · 已校验 · 已演练`,
    reason: "最近备份成功、已通过远端校验且近期演练成功。",
    nextSteps: [],
  };
}

/** 备份权威（契约显式字段优先；旧服务端回落到 remoteDir 推断）。 */
export function opsBackupAuthorityOf(backup: OpsBackupSection | null): OpsBackupAuthority {
  const explicit = backup?.authority;
  if (explicit === "oss") {
    return {
      kind: "oss",
      label: "OSS 远端备份",
      hint: "备份权威存储在 OSS；本地只保留备份过程中的临时目录。",
    };
  }
  if (explicit === "local-archive-deviation") {
    return {
      kind: "local-archive",
      label: "本地隔离归档（口径偏差）",
      hint: "该环境使用本地隔离归档而不是 OSS：可恢复性结论仅适用于本机，不得当作公网备份口径。",
    };
  }
  return opsBackupAuthority(backup?.lastBackup ?? null);
}

/** 备份历史行（最新在前；渲染层只取前 N 条，避免长表撑开详情）。 */
export interface OpsBackupHistoryRow {
  backupId: string;
  at: string | null;
  statusLabel: string;
  tone: AdminTone;
  verified: boolean;
  volume: string;
  remoteDir: string | null;
}

/** 备份历史 → 展示行。 */
export function opsBackupHistoryRows(
  backup: OpsBackupSection | null,
  limit = 10,
): OpsBackupHistoryRow[] {
  if (!backup?.history) return [];
  return backup.history.slice(0, limit).map((entry: OpsBackupHistoryEntry) => {
    const volumeParts: string[] = [];
    if (entry.dbBytes !== null) volumeParts.push(`DB ${formatBytes(entry.dbBytes)}`);
    if (entry.mediaFiles !== null) volumeParts.push(`媒体 ${entry.mediaFiles} 个`);
    return {
      backupId: entry.backupId ?? "未提供标识",
      at: entry.at,
      statusLabel: opsResultStatusLabel(entry.status),
      tone: entry.status === "ok" ? (entry.verified ? "ok" : "warn") : entry.status === "failed" ? "danger" : "muted",
      verified: entry.verified,
      volume: volumeParts.length > 0 ? volumeParts.join(" · ") : "体积未提供",
      remoteDir: entry.remoteDir,
    };
  });
}

/* ------------------------------ 契约扩展：发布 / 服务 / 维护 / 诊断 / CDN ------------------------------ */

/** 最近部署视图（deploy 投影优先，回落到旧 ci 摘要）。 */
export interface OpsDeployView {
  result: "success" | "failed" | "unknown";
  /** 发布 tag（首选）或提交 SHA 短名。 */
  version: string | null;
  at: string | null;
  failureReason: string | null;
  /** 数据来源：deploy 投影 / 旧 ci 字段。 */
  source: "deploy" | "ci";
}

/** 最近一次部署（无任何记录返回 null；未知不等于成功）。 */
export function opsLatestDeploy(system: OpsSystemSection | null): OpsDeployView | null {
  if (!system) return null;
  const deploy: OpsDeployInfo | null | undefined = system.deploy;
  if (deploy) {
    return {
      result: deploy.result,
      version: deploy.tag ?? deploy.sha?.slice(0, 12) ?? null,
      at: deploy.at,
      failureReason: deploy.failureReason,
      source: "deploy",
    };
  }
  const ci = system.ci;
  if (ci) {
    return {
      result: ci.lastResult,
      version: ci.tag ?? ci.lastSha?.slice(0, 12) ?? null,
      at: ci.at,
      failureReason: null,
      source: "ci",
    };
  }
  return null;
}

/** 部署历史行（最新在前；无历史返回空数组）。 */
export interface OpsDeployHistoryRow {
  version: string;
  result: string;
  resultLabel: string;
  tone: AdminTone;
  at: string | null;
  failureReason: string | null;
}

/** 部署历史 → 展示行；旧服务端只投最近一次时返回 1 条（来源 ci）。 */
export function opsDeployHistoryRows(system: OpsSystemSection | null, limit = 10): OpsDeployHistoryRow[] {
  if (!system) return [];
  const deployHistory: readonly OpsDeployHistoryEntry[] | undefined = system.deployHistory;
  if (deployHistory && deployHistory.length > 0) {
    return deployHistory.slice(0, limit).map((entry) => ({
      version: entry.tag ?? entry.sha?.slice(0, 12) ?? "未提供版本",
      result: entry.result,
      resultLabel: opsDeployResultLabel(entry.result),
      tone: opsDeployResultTone(entry.result),
      at: entry.at,
      failureReason: entry.failureReason,
    }));
  }
  const latest = opsLatestDeploy(system);
  return latest
    ? [
        {
          version: latest.version ?? "未提供版本",
          result: latest.result,
          resultLabel: opsDeployResultLabel(latest.result),
          tone: opsDeployResultTone(latest.result),
          at: latest.at,
          failureReason: latest.failureReason,
        },
      ]
    : [];
}

/** 服务/容器中文名（未知原样展示，便于排障）。 */
export const OPS_SERVICE_LABELS: Readonly<Record<string, string>> = {
  postgres: "数据库",
  api: "接口服务",
  worker: "后台任务",
  renderer: "渲染服务",
  redis: "缓存",
};

/** 服务健康行。 */
export interface OpsServiceRow {
  name: string;
  label: string;
  status: "ok" | "failed" | "unknown";
  statusLabel: string;
  tone: AdminTone;
  message: string | null;
  checkedAt: string | null;
}

/** 服务健康 → 展示行（unknown 不得当作正常）。 */
export function opsServiceRows(system: OpsSystemSection | null): OpsServiceRow[] {
  const services: readonly OpsServiceHealth[] | undefined = system?.services;
  if (!services) return [];
  return services.map((service) => ({
    name: service.name,
    label: OPS_SERVICE_LABELS[service.name] ?? service.name,
    status: service.status,
    statusLabel:
      service.status === "ok" ? "正常" : service.status === "failed" ? "异常" : "未知",
    tone: service.status === "ok" ? "ok" : service.status === "failed" ? "danger" : "muted",
    message: service.message,
    checkedAt: service.checkedAt,
  }));
}

/** 服务健康汇总（首屏主机带用）。 */
export function opsServiceSummary(system: OpsSystemSection | null): {
  available: boolean;
  text: string;
  tone: AdminTone;
  failed: number;
  unknown: number;
} {
  if (!system?.services) {
    return { available: false, text: "服务健康未采集", tone: "muted", failed: 0, unknown: 0 };
  }
  const rows = opsServiceRows(system);
  if (rows.length === 0) {
    return { available: true, text: "没有服务健康记录", tone: "muted", failed: 0, unknown: 0 };
  }
  const failed = rows.filter((row) => row.status === "failed").length;
  const unknown = rows.filter((row) => row.status === "unknown").length;
  const ok = rows.filter((row) => row.status === "ok").length;
  const text = `${String(ok)}/${String(rows.length)} 正常${failed > 0 ? ` · ${String(failed)} 异常` : ""}${unknown > 0 ? ` · ${String(unknown)} 未知` : ""}`;
  return {
    available: true,
    text,
    tone: failed > 0 ? "danger" : unknown > 0 ? "warn" : "ok",
    failed,
    unknown,
  };
}

/** 维护态（未采集返回 null；active=false 也返回对象以便展示“非维护态”）。 */
export function opsMaintenanceInfo(system: OpsSystemSection | null): OpsMaintenance | null {
  return system?.maintenance ?? null;
}

/** 诊断（doctor）摘要视图。 */
export interface OpsDoctorView {
  tone: AdminTone;
  label: string;
  text: string;
  checkedAt: string | null;
  failingChecks: number;
}

/** doctor 摘要；未采集返回 null。 */
export function opsDoctorView(system: OpsSystemSection | null): OpsDoctorView | null {
  const doctor: OpsDoctor | null | undefined = system?.doctor;
  if (!doctor) return null;
  const tone: AdminTone =
    doctor.status === "ok"
      ? "ok"
      : doctor.status === "warning"
        ? "warn"
        : doctor.status === "failed"
          ? "danger"
          : "muted";
  const label =
    doctor.status === "ok"
      ? "自检通过"
      : doctor.status === "warning"
        ? "自检有警告"
        : doctor.status === "failed"
          ? "自检失败"
          : "自检未知";
  const failing = doctor.failingChecks > 0 ? ` · ${String(doctor.failingChecks)} 项未通过` : "";
  return {
    tone,
    label,
    text: `${label}${failing}${doctor.message ? `：${truncateOpsText(doctor.message, 120)}` : ""}`,
    checkedAt: doctor.checkedAt,
    failingChecks: doctor.failingChecks,
  };
}

/** CDN 生效状态视图。 */
export interface OpsCdnView {
  enabled: boolean;
  tone: AdminTone;
  label: string;
  text: string;
  checkedAt: string | null;
}

/** CDN 状态；未采集返回 null。 */
export function opsCdnView(system: OpsSystemSection | null): OpsCdnView | null {
  const cdn: OpsCdnStatus | null | undefined = system?.cdn;
  if (!cdn) return null;
  const tone: AdminTone = cdn.status === "ok" ? "ok" : cdn.status === "failed" ? "danger" : "muted";
  const label = cdn.status === "ok" ? "CDN 生效正常" : cdn.status === "failed" ? "CDN 校验失败" : "CDN 状态未知";
  return {
    enabled: cdn.enabled,
    tone,
    label,
    text: `${cdn.enabled ? label : "未启用 CDN"}${cdn.message ? `：${truncateOpsText(cdn.message, 120)}` : ""}`,
    checkedAt: cdn.checkedAt,
  };
}

/** 证书模式文案（只描述 CDN 证书；未采集明确写未知，不推断内部 CA）。 */
export function opsCertificateModeLabel(certificate: OpsCertificateSection | null): string {
  if (certificate?.status === "not-enabled") return "未启用 CDN（入口证书由宿主 Caddy 承载）";
  const mode = certificate?.mode;
  if (mode === "acme") return "ACME 公网签发（CDN）";
  if (mode === "internal-ca") return "未启用 CDN（入口证书由宿主 Caddy 承载）";
  return "未采集";
}

/** 证书主机检查说明（unknown 时用于解释原因）。 */
export function opsCertificateMessage(certificate: OpsCertificateSection | null): string | null {
  const message = certificate?.message?.trim();
  return message && message.length > 0 ? message : null;
}
