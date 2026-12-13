/**
 * 管理台「运维中心」值班台展示模型：运行结论（M0）、数据恢复（M1）、
 * 站点与发布（M2）、主机与计划（M3）四块的视图模型。
 *
 * 职责：把契约聚合状态推导成「标题/徽标/headline/指标/脚注/可用动作」，
 * 让组件只负责排版；所有阈值与降级规则集中在这里，可独立测试。
 *
 * 边界：
 * - 运行结论的严重度只来自服务端 `warnings`、缺失区块与快照新鲜度；现有契约没有
 *   结构化 `health/issues` 时按设计降级为「有 N 条主机提示」，不根据数值自造红/黄警告；
 * - 模块徽标只按契约显式状态（failed/ok/unknown、证书剩余天数）着色；
 * - 缺失字段显示「未采集/未知 + 原因 + 下一步」，不显示 0 或绿色；
 * - 本文件不渲染组件、不发起请求、不判断当前角色（动作可用性只表达"该模块有没有动作"）。
 */
import type { AdminOpsStatus } from "@guiwei/shared";

import { formatBytes, formatDateTime } from "../../../features/admin/model";
import { type AdminTone } from "./model";
import {
  formatPercentValue,
  formatRpoHours,
  formatRelativeTime,
  formatSeconds,
  isOpsStatusEmpty,
  opsBackupAuthorityOf,
  opsBackupHistoryRows,
  opsBackupReadiness,
  opsBackupRetentionText,
  opsBackupVolumeText,
  opsCdnView,
  opsCertificateMessage,
  opsCertificateModeLabel,
  opsCertificateStatusLabel,
  opsCertificateSummary,
  opsCertificateTone,
  opsCertificateUnknownHint,
  opsCertRenewalNeeded,
  opsDeployHistoryRows,
  opsDeployResultLabel,
  opsDeployResultTone,
  opsDoctorView,
  opsGcCandidates,
  opsLatestDeploy,
  opsMaintenanceInfo,
  opsMissingSectionLabels,
  opsMissingSections,
  opsNextBackupText,
  opsNextVerifyText,
  opsResultStatusLabel,
  opsServiceRows,
  opsServiceSummary,
  opsSnapshotFreshness,
  opsVerifyFailureCurrent,
  opsTimerRows,
  truncateOpsText,
  type OpsActionsSection,
  type OpsBackupSection,
  type OpsCertificateSection,
  type OpsGcCandidate,
  type OpsReleasesSection,
  type OpsSnapshotFreshness,
  type OpsSystemSection,
} from "./ops-model";

/* ------------------------------ M0 运行结论 ------------------------------ */

/** 一条关注项/主机提示：服务端 warnings、缺失区块与契约字段派生的未知/失败事实。 */
export interface OpsHealthIssue {
  id: string;
  /** 展示用来源标签（主机提示 / 缺失区块 / 数据恢复 / 证书 / 发布 / 服务 …）。 */
  source: string;
  message: string;
  /** 下一步/解释；没有为 null。 */
  hint: string | null;
  /** 该关注项自己的色阶（避免整条结论的颜色覆盖单项严重度）。 */
  tone: AdminTone;
}

/** 运行结论模型。 */
export interface OpsHealthSummary {
  tone: AdminTone;
  /** 一句话结论：系统运行正常 / 有 N 条主机提示 / 状态可能已过期 … */
  title: string;
  /** 支撑摘要：最近备份 2 小时前 · 证书 88 天后到期 · 磁盘 63.4%。 */
  supporting: string;
  /** 关注项（最多 `OPS_ISSUE_LIMIT` 条；超出计数由 hiddenIssueCount 表达）。 */
  issues: OpsHealthIssue[];
  /** 未展示的关注项数量。 */
  hiddenIssueCount: number;
  freshness: OpsSnapshotFreshness;
  /** 没有任何可用状态段（整页降级）。 */
  empty: boolean;
}

/** 关注项在结论条里最多展示的条数。 */
export const OPS_ISSUE_LIMIT = 3;

/** 只读角色说明（非 owner 一行，不再渲染整排禁用按钮）。 */
export const OPS_READONLY_NOTE = "只读查看 · 仅所有者可执行维护动作";

/**
 * 支撑摘要：只取能改变判断的三组事实（最近备份/证书剩余/磁盘水位），
 * 缺失的段跳过而不是显示 0。
 */
export function opsSupportingFacts(status: AdminOpsStatus, nowMs = Date.now()): string {
  const parts: string[] = [];
  const last = status.backup?.lastBackup ?? null;
  if (last?.at) parts.push(`最近备份 ${formatRelativeTime(last.at, nowMs)}`);
  else if (status.backup === null) parts.push("备份状态缺失");
  else parts.push("尚无备份记录");
  const certificate = status.certificate;
  if (certificate?.status === "not-enabled") parts.push("CDN 证书未启用");
  else if (certificate && certificate.daysLeft !== null) parts.push(`证书 ${certificate.daysLeft} 天后到期`);
  else if (certificate) parts.push("证书状态未知");
  else parts.push("证书未采集");
  const system = status.system;
  if (system) parts.push(`磁盘 ${formatPercentValue(system.diskUsedPercent)}`);
  else parts.push("磁盘未采集");
  return parts.join(" · ");
}

/**
 * 运行结论（M0）：未知/失败不等于正常。
 *
 * 结论来源按可信度排序：缺失区块 > 关键事实失败（备份不可恢复/证书失败/部署失败/服务异常/
 * 维护态/诊断失败）> 关键事实未知（证书/部署/服务未采集）> 服务端 warnings > 快照年龄。
 * 只有全部关键事实明确正常时才允许绿色「系统运行正常」。
 */
export function opsHealthSummary(status: AdminOpsStatus, nowMs = Date.now()): OpsHealthSummary {
  const freshness = opsSnapshotFreshness(status.generatedAt, nowMs);
  const empty = isOpsStatusEmpty(status);
  const missing = opsMissingSections(status);
  const issues: OpsHealthIssue[] = [];
  const push = (issue: OpsHealthIssue) => issues.push(issue);

  for (const [index, warning] of status.warnings.entries()) {
    push({ id: `warning-${String(index)}`, source: "主机提示", message: warning, hint: null, tone: "warn" });
  }
  for (const section of missing) {
    push({
      id: `missing-${section.id}`,
      source: "缺失区块",
      message: `${section.label}状态缺失，无法确认该部分`,
      hint: "刷新页面；持续缺失时在主机执行 ops status --json 检查状态文件与定时任务",
      tone: "warn",
    });
  }

  // 关键事实 1：数据恢复就绪（备份/校验/演练三者缺一不可）。
  if (status.backup !== null) {
    const readiness = opsBackupReadiness(status.backup, nowMs);
    if (readiness.tone === "danger") {
      push({
        id: "backup-readiness",
        source: "数据恢复",
        message: `${readiness.statusLabel}：${readiness.reason}`,
        hint: readiness.nextSteps[0] ?? null,
        tone: "danger",
      });
    } else if (readiness.state === "unverified") {
      push({
        id: "backup-readiness",
        source: "数据恢复",
        message: `可恢复性未证明：${readiness.reason}`,
        hint: readiness.nextSteps[0] ?? null,
        tone: "warn",
      });
    }
  }

  // 关键事实 2：证书（unknown 必须有原因与下一步）。
  const certificate = status.certificate;
  if (certificate !== null) {
    if (certificate.status === "failed") {
      push({
        id: "certificate",
        source: "证书",
        message: `证书异常${opsCertificateMessage(certificate) ? `：${opsCertificateMessage(certificate)}` : ""}`,
        hint: "检查 CDN 证书并复制证书续期命令（管理台不执行）",
        tone: "danger",
      });
    } else if (certificate.status === "unknown") {
      push({
        id: "certificate",
        source: "证书",
        message: "证书状态未知：无法确认站点证书是否有效",
        hint: opsCertificateUnknownHint(certificate),
        tone: "warn",
      });
    } else if (certificate.daysLeft !== null && certificate.daysLeft <= 14) {
      push({
        id: "certificate-expiring",
        source: "证书",
        message: `证书 ${String(certificate.daysLeft)} 天后到期`,
        hint: "临期时可使用「证书续期」（仅 CDN 证书）",
        tone: certificate.daysLeft <= 7 ? "danger" : "warn",
      });
    }
  }

  // 关键事实 3：发布/部署（未知不得当作成功）。
  const deploy = opsLatestDeploy(status.system);
  if (status.system !== null) {
    if (deploy === null) {
      push({
        id: "deploy-missing",
        source: "发布",
        message: "部署结果未采集：无法确认上次发布是否成功",
        hint: "在主机执行 ops status --json 检查 deploy.json 与部署历史",
        tone: "warn",
      });
    } else if (deploy.result === "failed") {
      push({
        id: "deploy-failed",
        source: "发布",
        message: `上次部署失败${deploy.failureReason ? `：${deploy.failureReason}` : ""}`,
        hint: "在站点与发布详情查看部署历史与回滚命令",
        tone: "danger",
      });
    } else if (deploy.result === "unknown") {
      push({
        id: "deploy-unknown",
        source: "发布",
        message: "上次部署结果未知",
        hint: "在主机检查部署记录；未知不等于成功",
        tone: "warn",
      });
    }
  }

  // 关键事实 4：服务/容器/数据库健康（unknown 不得当作正常）。
  if (status.system !== null) {
    const services = opsServiceRows(status.system);
    const failedServices = services.filter((row) => row.status === "failed");
    const unknownServices = services.filter((row) => row.status === "unknown");
    if (failedServices.length > 0) {
      push({
        id: "services-failed",
        source: "服务",
        message: `${failedServices.map((row) => row.label).join("、")}异常：${failedServices
          .map((row) => row.message ?? "主机未提供原因")
          .join("；")}`,
        hint: "复制 ops doctor 命令到主机自检，并查看主机与计划详情",
        tone: "danger",
      });
    } else if (unknownServices.length > 0) {
      push({
        id: "services-unknown",
        source: "服务",
        message: `${unknownServices.map((row) => row.label).join("、")}健康状态未知`,
        hint: "等待状态刷新；持续未知时复制 ops doctor 命令自检",
        tone: "warn",
      });
    }
  }

  // 关键事实 5：维护态（维护中不应给“正常”结论）。
  const maintenance = opsMaintenanceInfo(status.system);
  if (maintenance?.active) {
    push({
      id: "maintenance",
      source: "维护态",
      message: `系统处于维护态${maintenance.reason ? `：${maintenance.reason}` : ""}`,
      hint: "维护期间不要提交备份/发布动作；确认完成后在主机执行 maintenance resume",
      tone: "warn",
    });
  }

  // 关键事实 6：自检与 CDN 生效校验。
  const doctor = opsDoctorView(status.system);
  if (doctor && (doctor.tone === "danger" || doctor.tone === "warn")) {
    push({
      id: "doctor",
      source: "自检",
      message: doctor.text,
      hint: "复制 ops doctor 命令到主机查看失败项",
      tone: doctor.tone,
    });
  }
  const cdn = opsCdnView(status.system);
  if (cdn && cdn.tone === "danger") {
    push({ id: "cdn", source: "CDN", message: cdn.text, hint: "复制 ops cdn verify 命令到主机诊断", tone: "danger" });
  } else if (cdn && cdn.tone === "muted") {
    push({ id: "cdn", source: "CDN", message: cdn.text, hint: "复制 ops cdn status 命令确认 CDN 状态", tone: "warn" });
  }

  // 关键事实 7：磁盘水位（告警必须给可执行路径）。
  if (status.system !== null && status.system.diskUsedPercent >= 85) {
    push({
      id: "disk",
      source: "磁盘",
      message: `磁盘已用 ${formatPercentValue(status.system.diskUsedPercent)}，${
        status.system.diskUsedPercent >= 90 ? "可能阻断备份与部署" : "接近告警线"
      }`,
      hint: "查看存储页的作用域说明并复制清理/诊断命令；管理台不提供删除入口",
      tone: status.system.diskUsedPercent >= 90 ? "danger" : "warn",
    });
  }

  const hasDanger = issues.some((issue) => issue.tone === "danger");
  const hasWarn = issues.some((issue) => issue.tone === "warn");
  const factUnknown =
    (certificate !== null && certificate.status === "unknown") ||
    (status.system !== null && deploy === null) ||
    (status.system !== null && deploy?.result === "unknown") ||
    (status.backup !== null && opsBackupReadiness(status.backup, nowMs).state === "unknown");
  let tone: AdminTone;
  let title: string;
  if (empty) {
    tone = "muted";
    title = "无法确认系统状态";
  } else if (freshness.state === "expired") {
    tone = "danger";
    title = "状态已过期";
  } else if (freshness.state === "clock-skew") {
    tone = "warn";
    title = "本机时间异常";
  } else if (freshness.state === "stale") {
    tone = "warn";
    title = "状态可能已过期";
  } else if (hasDanger) {
    tone = "danger";
    title = `有 ${String(issues.filter((issue) => issue.tone === "danger").length)} 项需要立即处理`;
  } else if (factUnknown) {
    tone = "warn";
    title = "部分关键状态未知";
  } else if (missing.length > 0) {
    tone = "warn";
    title = "部分状态不可用";
  } else if (hasWarn) {
    tone = "warn";
    title = `有 ${String(issues.filter((issue) => issue.tone === "warn").length)} 项需要关注`;
  } else {
    tone = "ok";
    title = "系统运行正常";
  }
  const effectiveFreshness: OpsSnapshotFreshness = empty
    ? {
        state: "unknown",
        minutes: null,
        label: "没有可读的状态快照",
        detail: null,
      }
    : freshness;
  return {
    tone,
    title,
    supporting: opsSupportingFacts(status, nowMs),
    issues: issues.slice(0, OPS_ISSUE_LIMIT),
    hiddenIssueCount: Math.max(0, issues.length - OPS_ISSUE_LIMIT),
    freshness: effectiveFreshness,
    empty,
  };
}

/* ------------------------------ 域状态卡（M1/M2 共用） ------------------------------ */

/** 域状态卡指标。 */
export interface OpsCardMetric {
  label: string;
  value: string;
  /** 绝对时间/完整值，放在 title 里供悬停查看。 */
  title?: string;
  /** 兼容锚点（如旧版 certificate 区块的 E2E testid）。 */
  testId?: string;
}

/** 域状态卡视图模型（M1 数据恢复 / M2 站点与发布）。 */
export interface OpsDomainCardModel {
  id: "backup" | "site";
  title: string;
  tone: AdminTone;
  statusLabel: string;
  /** 模块 headline：最重要的一个事实。 */
  headline: string;
  /** headline 的绝对时间/补充说明。 */
  headlineTitle?: string;
  metrics: OpsCardMetric[];
  /** 脚注：口径/下次/说明。 */
  footnote: string | null;
  /** 该模块可提供的动作（是否渲染还取决于 owner/忙碌/候选）。 */
  actions: readonly ("backup" | "verify" | "gc" | "cert-renew")[];
  /** 数据缺失时的不可用说明；正常为 null。 */
  unavailable: string | null;
}

/** 数据恢复不可用时的下一步（诊断命令只在详情/提示中给，不伪装成按钮）。 */
const BACKUP_DIAGNOSTIC = "状态文件没有备份段：请在主机执行 ops status --json 检查状态文件与备份定时器。";

/**
 * 数据恢复（M1）：回答「备份可不可恢复」。
 *
 * 结论只来自 `opsBackupReadiness`：备份成功 + 针对该备份的校验通过 + 近期演练成功才显示
 * 「可恢复」；校验失败/演练失败/备份失败分别降级并给出下一步，绝不因旧的成功记录而显示绿色。
 */
export function opsBackupCard(
  backup: OpsBackupSection | null,
  system: OpsSystemSection | null,
  nowMs = Date.now(),
): OpsDomainCardModel {
  if (backup === null) {
    return {
      id: "backup",
      title: "数据恢复",
      tone: "muted",
      statusLabel: "状态缺失",
      headline: "无法读取备份状态",
      metrics: [],
      footnote: BACKUP_DIAGNOSTIC,
      actions: [],
      unavailable: BACKUP_DIAGNOSTIC,
    };
  }
  const last = backup.lastBackup;
  const verify = backup.lastVerify;
  const drill = backup.lastDrill;
  const readiness = opsBackupReadiness(backup, nowMs);
  const authority = opsBackupAuthorityOf(backup);
  const history = opsBackupHistoryRows(backup, 10);
  const latestHistory = history[0] ?? null;
  const verifyFailure = opsVerifyFailureCurrent(backup) ? backup.lastVerifyFailure : null;

  const metrics: OpsCardMetric[] = [];
  if (last) metrics.push({ label: "备份内容", value: opsBackupVolumeText(last) });
  metrics.push({
    label: "校验",
    value: verifyFailure
      ? `失败 · ${verifyFailure.at ? formatRelativeTime(verifyFailure.at, nowMs) : "时间未知"}`
      : verify
        ? `${verify.status === "ok" ? "通过" : opsResultStatusLabel(verify.status)}${
            verify.objects !== null && verify.actualObjects !== null
              ? ` ${String(verify.actualObjects)}/${String(verify.objects)}`
              : ""
          } · ${verify.at ? formatRelativeTime(verify.at, nowMs) : "时间未知"}`
        : "未记录",
    ...(verifyFailure?.message ? { title: `最近校验失败：${verifyFailure.message}` } : verify?.at ? { title: `最近校验：${verify.at}` } : {}),
  });
  metrics.push({
    label: "演练",
    value: drill
      ? `${drill.status === "ok" ? `RTO ${formatSeconds(drill.rtoSeconds)}` : opsResultStatusLabel(drill.status)} · ${
          drill.at ? formatRelativeTime(drill.at, nowMs) : "时间未知"
        }`
      : "未记录",
    ...(drill?.at ? { title: `最近演练：${drill.at}` } : {}),
  });
  metrics.push({
    label: "恢复点",
    value: history.length > 0 ? `${String(history.length)} 条历史（详情查看）` : (last?.label ?? "仅最近一次"),
    ...(latestHistory?.at ? { title: `最新备份点：${latestHistory.at}` } : {}),
  });

  const footnoteParts = [
    `RPO ${formatRpoHours(backup.rpoHours)}`,
    `${opsBackupRetentionText(backup.retention)}${backup.retention.keep !== undefined ? ` / ${String(backup.retention.keep)} 份` : ""}`,
    `下次自动备份 ${opsNextBackupText(system, nowMs)}`,
    authority.kind === "oss" ? null : authority.label,
    backup.lastRestore
      ? `最近恢复 ${backup.lastRestore.at ? formatRelativeTime(backup.lastRestore.at, nowMs) : "时间未知"} · ${backup.lastRestore.status === "ok" ? "成功" : "失败"}`
      : null,
  ].filter((part): part is string => part !== null);

  const failureNote = [
    last?.status === "failed" ? `备份失败：${backup.lastFailure?.message ?? last.error ?? "主机未提供原因"}` : null,
    verifyFailure ? `校验失败：${verifyFailure.message ?? "主机未提供原因"}` : null,
    drill?.status === "failed" ? `演练失败：${drill.message ?? "主机未提供原因"}` : null,
    last?.status === "unknown" ? "最近备份结果未知：不能据此判断可恢复性" : null,
  ]
    .filter(Boolean)
    .join("；");

  const actions: OpsDomainCardModel["actions"] =
    readiness.state === "no-backup" || readiness.state === "backup-failed"
      ? ["backup"]
      : readiness.state === "ready" || readiness.state === "unverified" || readiness.state === "verify-failed" || readiness.state === "drill-failed"
        ? ["backup", "verify"]
        : ["backup"];

  return {
    id: "backup",
    title: "数据恢复",
    tone: readiness.tone,
    statusLabel: readiness.statusLabel,
    headline: readiness.headline,
    headlineTitle: last?.at ? `最近备份：${last.at}` : undefined,
    metrics,
    footnote: [failureNote, readiness.reason, footnoteParts.join(" · "), authority.hint]
      .filter((part): part is string => Boolean(part))
      .map((part) => part.replace(/。$/u, ""))
      .join("；"),
    actions,
    unavailable: null,
  };
}

/** 站点与发布不可用时的下一步。 */
const SITE_DIAGNOSTIC =
  "状态文件没有站点版本段（站点 releases.json）：请在主机执行 ops status --json 检查站点清单与部署历史。";

/**
 * 从 CDN 基址提取首屏可展示的域名（去掉协议、路径与末尾斜杠）。
 *
 * 首屏脚注只承担「哪个域名」的口径；完整基址属于详情（长串在 1024 会硬折行）。
 * 非法 URL 原样返回，由调用方按普通文本展示，不隐藏数据。
 */
function opsCdnDomain(cdnBase: string): string {
  try {
    const host = new URL(cdnBase).host;
    return host || cdnBase;
  } catch {
    return cdnBase;
  }
}

/**
 * 站点与发布（M2）：回答「线上跑的是什么、能不能回滚、访问会不会断」。
 *
 * 部署 tag/结果/失败原因来自契约的 deploy/deployHistory，旧服务端回落到 ci 摘要；
 * 证书并入本卡（版本与证书同属线上交付面）。证书 message/mode 用于解释未知原因。
 */
export function opsSiteCard(
  releases: OpsReleasesSection | null,
  certificate: OpsCertificateSection | null,
  system: OpsSystemSection | null,
  nowMs = Date.now(),
): OpsDomainCardModel {
  if (releases === null) {
    return {
      id: "site",
      title: "站点与发布",
      tone: "muted",
      statusLabel: "状态缺失",
      headline: "无法读取站点与发布状态",
      metrics: [],
      footnote: SITE_DIAGNOSTIC,
      actions: [],
      unavailable: SITE_DIAGNOSTIC,
    };
  }
  const deploy = opsLatestDeploy(system);
  const deployHistory = opsDeployHistoryRows(system, 10);
  const tone = opsSiteTone(certificate, deploy?.result ?? null);
  const statusLabel = opsSiteStatusLabel(tone);
  const headline = releases.current
    ? `当前站点版本 ${releases.current}`
    : "站点版本未记录";
  const metrics: OpsCardMetric[] = [
    {
      label: "上次部署",
      value: deploy
        ? `${opsDeployResultLabel(deploy.result)}${deploy.version ? ` · ${truncateOpsText(deploy.version, 24)}` : ""}${deploy.at ? ` · ${formatRelativeTime(deploy.at, nowMs)}` : ""}`
        : "部署历史未采集",
      ...(deploy?.at ? { title: `上次部署：${deploy.at}` } : {}),
    },
    {
      label: "回滚点",
      value: releases.previous ? "上一版可用" : "无上一版",
      ...(releases.previous ? { title: `可回滚站点版本：${releases.previous}` } : {}),
    },
    {
      label: "证书",
      value: opsCertificateSummary(certificate),
      title: certificate?.domain ?? undefined,
      testId: "admin-ops-certificate",
    },
    {
      label: "部署历史",
      value: deployHistory.length > 0 ? `${String(deployHistory.length)} 条` : "未采集",
    },
  ];
  const cdnDomain = releases.cdnBase ? opsCdnDomain(releases.cdnBase) : null;
  const certificateLine = certificate
    ? certificate.status === "not-enabled"
      ? "未启用 CDN"
      : certificate.daysLeft !== null
        ? `${String(certificate.daysLeft)} 天后到期 · ${opsCertificateModeLabel(certificate)}`
        : `${opsCertificateStatusLabel(certificate.status)} · ${opsCertificateModeLabel(certificate)}`
    : "证书未采集";
  const deliveryLine = cdnDomain !== null ? `CDN 域名 ${cdnDomain}` : "未配置 CDN（开发环境不适用）";
  const retentionLine = `保留 ${String(releases.retention.releases)} 个版本 / ${String(releases.retention.days)} 天`;
  const deployFailure = deploy?.result === "failed" ? deploy.failureReason : null;
  const deployLine = deploy === null ? "部署历史未采集" : deployFailure ? `失败原因：${deployFailure}` : null;
  const certificateHint = certificate ? opsCertificateUnknownHint(certificate) : null;
  const actions: ("backup" | "verify" | "gc" | "cert-renew")[] = [];
  if (opsCertRenewalNeeded(certificate) && certificate) actions.push("cert-renew");
  const candidates = opsGcCandidates(releases, nowMs);
  if (candidates.length > 0) actions.push("gc");
  return {
    id: "site",
    tone,
    title: "站点与发布",
    statusLabel,
    headline,
    metrics,
    footnote: [certificateLine, deliveryLine, retentionLine, deployLine, certificateHint]
      .filter(Boolean)
      .join(" · "),
    actions,
    unavailable: null,
  };
}

/** 站点模块色调：部署失败/证书异常红；证书临期/未知或部署未知黄；默认跟随版本状态。 */
function opsSiteTone(
  certificate: OpsCertificateSection | null,
  deployResult: "success" | "failed" | "unknown" | null,
): AdminTone {
  const certTone = opsCertificateTone(certificate);
  // 部署结果未知不能当作正常：显式升级为 warn（未采集仍为 muted）。
  const deployTone =
    deployResult === "unknown" ? "warn" : deployResult ? opsDeployResultTone(deployResult) : "muted";
  if (certTone === "danger" || deployTone === "danger") return "danger";
  if (certTone === "warn" || deployTone === "warn") return "warn";
  if (certTone === "ok" && deployTone === "ok") return "ok";
  return "muted";
}

/** 站点模块状态名。 */
function opsSiteStatusLabel(tone: AdminTone): string {
  if (tone === "ok") return "正常";
  if (tone === "warn") return "需关注";
  if (tone === "danger") return "有异常";
  return "部分未知";
}

/* ------------------------------ 主机与计划（M3） ------------------------------ */

/** 主机与计划横带模型。 */
export interface OpsHostStripModel {
  available: boolean;
  diskPercent: number;
  diskTone: AdminTone;
  /** `63.4% · 剩余 28 GB`（口径：主机根分区）。 */
  diskText: string;
  /** `4/4 个计划任务正常` 或缺失说明。 */
  timersText: string;
  /** `备份 明天 03:30 · 校验 周日 04:30`。 */
  nextText: string;
  /** 服务/容器/数据库健康。 */
  servicesText: string;
  servicesTone: AdminTone;
  /** 自检摘要（doctor）。 */
  doctorText: string;
  doctorTone: AdminTone;
  /** CDN 生效校验摘要。 */
  cdnText: string;
  cdnTone: AdminTone;
  /** 维护态说明（非维护态为 null）。 */
  maintenanceText: string | null;
  /** 磁盘/定时器/维护需要人关注时的说明。 */
  alert: string | null;
}

/**
 * 主机与计划（M3）：磁盘决定「备份/部署会不会失败」，计划任务决定自动化是否在兜底；
 * 服务健康/自检/CDN/维护态回答「主机能不能正常工作」。
 * 快照年龄只在结论条展示一次，本带不重复。
 */
export function opsHostStrip(
  system: OpsSystemSection | null,
  nowMs = Date.now(),
): OpsHostStripModel {
  if (system === null) {
    return {
      available: false,
      diskPercent: 0,
      diskTone: "muted",
      diskText: "磁盘状态不可用",
      timersText: "计划任务不可用",
      nextText: "下次执行时间未知",
      servicesText: "服务健康未采集",
      servicesTone: "muted",
      doctorText: "自检未采集",
      doctorTone: "muted",
      cdnText: "CDN 状态未采集",
      cdnTone: "muted",
      maintenanceText: null,
      alert: "状态文件没有主机段：请在主机执行 ops status --json 检查磁盘与定时器采集。",
    };
  }
  const diskPercent = Math.min(100, Math.max(0, system.diskUsedPercent));
  const timers = opsTimerRows(system.timers);
  const active = timers.filter((timer) => timer.active).length;
  const services = opsServiceSummary(system);
  const doctor = opsDoctorView(system);
  const cdn = opsCdnView(system);
  const maintenance = opsMaintenanceInfo(system);
  const alerts: string[] = [];
  if (system.diskUsedPercent >= 90) alerts.push("磁盘空间紧张，部署与备份可能被阻断");
  else if (system.diskUsedPercent >= 85) alerts.push("磁盘空间偏紧，请关注部署与备份");
  if (timers.length > 0 && active < timers.length) {
    alerts.push(`${String(timers.length - active)} 个计划任务未启用，自动化可能未运行`);
  }
  if (services.failed > 0) alerts.push(`${String(services.failed)} 个服务异常`);
  if (maintenance?.active) alerts.push("系统处于维护态");
  return {
    available: true,
    diskPercent,
    diskTone: system.diskUsedPercent >= 90 ? "danger" : system.diskUsedPercent >= 85 ? "warn" : "ok",
    diskText: `${formatPercentValue(system.diskUsedPercent)} · 剩余 ${formatBytes(system.diskAvailableBytes)}`,
    timersText: timers.length === 0 ? "状态文件没有定时器信息" : `${String(active)}/${String(timers.length)} 正常`,
    nextText: `备份 ${opsNextBackupText(system, nowMs)} · 校验 ${opsNextVerifyText(system, nowMs)}`,
    servicesText: services.text,
    servicesTone: services.tone,
    doctorText: doctor?.text ?? "自检未采集",
    doctorTone: doctor?.tone ?? "muted",
    cdnText: cdn?.text ?? "CDN 状态未采集",
    cdnTone: cdn?.tone ?? "muted",
    maintenanceText: maintenance?.active
      ? `维护态${maintenance.since ? `（开始于 ${formatDateTime(maintenance.since)}）` : ""}${maintenance.reason ? `：${maintenance.reason}` : ""}`
      : null,
    alert: alerts.length > 0 ? alerts.join("；") : null,
  };
}

/* ------------------------------ 页面级辅助 ------------------------------ */

/** M0 之后、M1 之前的模块动作是否应渲染（owner + 未忙碌 + 模块有动作）。 */
export function opsVisibleActions(
  card: OpsDomainCardModel,
  canOperate: boolean,
  busy: boolean,
): readonly OpsDomainCardModel["actions"][number][] {
  if (!canOperate || busy) return [];
  return card.actions;
}

/** 旧版本清理候选（供确认弹窗使用；卡片按钮与弹窗共用同一口径）。 */
export function opsCardGcCandidates(releases: OpsReleasesSection | null, nowMs = Date.now()): OpsGcCandidate[] {
  return opsGcCandidates(releases, nowMs);
}

/** 缺失区块提示行（页脚数据说明用）。 */
export function opsMissingText(status: AdminOpsStatus): string | null {
  const labels = opsMissingSectionLabels(status);
  return labels.length > 0 ? `部分状态不可用：${labels.join(" / ")}` : null;
}

/** 最近活动数据是否可用（缺失时活动区显示不可读而不是空态）。 */
export function opsActivityAvailable(actions: OpsActionsSection | null): boolean {
  return actions !== null;
}

/* ------------------------------ 首屏动作优先级与维护态 ------------------------------ */

/** 全页唯一 primary 动作：按最高严重度 + 可行动性选择，并给选择理由。 */
export interface OpsPrimaryAction {
  action: "backup" | "verify" | "gc" | "cert-renew" | null;
  /** primary 的原因（按钮 title/说明用）。 */
  reason: string | null;
}

/**
 * 选择 primary 动作：证书临期/失败 > 备份失败/未备份 > 校验失败 > 磁盘告警可清理 > 常规备份。
 *
 * 规则与动作可用性一致：校验只在存在最近成功备份时提供；证书续期只在临期/失败时提供。
 */
export function opsPrimaryActionModel(
  status: AdminOpsStatus,
  canOperate: boolean,
  nowMs = Date.now(),
): OpsPrimaryAction {
  if (!canOperate) return { action: null, reason: null };
  const readiness = status.backup ? opsBackupReadiness(status.backup, nowMs) : null;
  if (opsCertRenewalNeeded(status.certificate)) {
    return { action: "cert-renew", reason: "证书临期或异常：优先续期，避免站点访问中断" };
  }
  if (readiness?.state === "backup-failed" || readiness?.state === "no-backup") {
    return { action: "backup", reason: "最近备份失败或缺失：需要先拿到可用备份点" };
  }
  if (readiness?.state === "verify-failed") {
    return { action: "verify", reason: "最近一次校验失败：先重新校验，确认备份可读" };
  }
  if (readiness?.state === "unverified") {
    return { action: "verify", reason: "最近备份尚未被校验：校验通过后才能认为可恢复" };
  }
  const gcCandidates = opsGcCandidates(status.releases, nowMs);
  const diskRatio = status.system?.diskUsedPercent ?? 0;
  if (diskRatio >= 85 && gcCandidates.length > 0) {
    return { action: "gc", reason: "磁盘水位偏高且存在可清理的旧站点版本" };
  }
  return { action: "backup", reason: "常规维护：保持最近备份" };
}

/** 维护态提示行（处于维护态时展示；否则返回 null）。 */
export function opsMaintenanceBanner(status: AdminOpsStatus): { title: string; caption: string } | null {
  const maintenance = status.system?.maintenance;
  if (!maintenance?.active) return null;
  const since = maintenance.since ? `开始于 ${formatDateTime(maintenance.since)}` : "开始时间未知";
  const reason = maintenance.reason ? `；原因：${maintenance.reason}` : "";
  return {
    title: "系统处于维护态",
    caption: `${since}${reason}。维护期间不要提交备份/发布动作；确认维护完成后在主机执行 ops --env production maintenance resume。`,
  };
}

/** 证书续期后的状态刷新说明（主机状态定时器最长 5 分钟）。 */
export function opsCertificateRefreshNote(lastAction: string | null, actionStatus: string | null): string | null {
  if (lastAction !== "cert-renew" || actionStatus !== "succeeded") return null;
  return "证书续期已执行：主机状态快照最长 5 分钟更新；页面会在下次轮询后显示新到期时间，也可点「刷新」。";
}
