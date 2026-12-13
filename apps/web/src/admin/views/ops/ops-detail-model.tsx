/**
 * 管理台「运维中心」详情面展示模型（5 个 Inspector 面的纯逻辑）。
 *
 * 职责：把契约数据展开为「分区 + 键值行 + 紧凑表格 + 说明」的只读结构，
 * 组件只负责排版；原始命令消息、退出码、SHA、unit 名等排障信息只在这里出现。
 *
 * 边界：
 * - 不发起查询、不写状态；详情面数据来自与首屏相同的 `GET /admin/ops/status`；
 * - 不显示主机路径/bucket 前缀/secrets（服务端已脱敏，本文件不反向拼接）；
 * - 未采集字段显示「未采集」并说明原因，不伪造部署历史/备份历史。
 */
import type { AdminOpsAction, AdminOpsStatus } from "@guiwei/shared";

import { formatBytes, formatDateTime } from "../../../features/admin/model";
import { type AdminTone } from "./model";
import {
  formatPercentValue,
  formatRelativeTime,
  formatRpoHours,
  formatSeconds,
  opsActionDurationText,
  opsActionEventTitle,
  opsActionStatusLabel,
  opsActionStatusTone,
  opsActivityRows,
  opsBackupAuthorityOf,
  opsBackupHistoryRows,
  opsBackupReadiness,
  opsBackupRetentionText,
  opsCdnView,
  opsCertificateMessage,
  opsCertificateModeLabel,
  opsCertificateStatusLabel,
  opsCertificateTone,
  opsCertificateUnknownHint,
  opsDeployHistoryRows,
  opsDeployResultLabel,
  opsDeployResultTone,
  opsDoctorView,
  opsDrillCountLines,
  opsLatestDeploy,
  opsMaintenanceInfo,
  opsMissingSections,
  opsResultStatusLabel,
  opsServiceRows,
  opsSnapshotFreshness,
  opsTimerRows,
  type OpsBackupSection,
  type OpsCertificateSection,
  type OpsActionKind,
  type OpsDetailKind,
  type OpsRecentAction,
  type OpsReleasesSection,
  type OpsSystemSection,
} from "./ops-model";
import { opsHealthSummary } from "./ops-center-model";

/* ------------------------------ 通用结构 ------------------------------ */

/** 详情键值行。 */
export interface OpsDetailLine {
  label: string;
  value: string;
  /** 等宽展示（id/SHA/unit/命令消息等）。 */
  mono?: boolean;
  /** 悬停补充（绝对时间/完整值）。 */
  title?: string;
}

/** 详情紧凑表格（版本清单/定时器；只在 Inspector 中出现）。 */
export interface OpsDetailTable {
  headers: readonly string[];
  rows: readonly (readonly string[])[];
}

/** 详情分区。 */
export interface OpsDetailSection {
  id: string;
  title: string;
  /** 分区右上角的状态徽标/说明。 */
  statusLabel?: string;
  statusTone?: AdminTone;
  lines: readonly OpsDetailLine[];
  table?: OpsDetailTable;
  note?: string;
}

/** 详情面模型。 */
export interface OpsDetailModel {
  kind: OpsDetailKind;
  title: string;
  subtitle: string | null;
  sections: readonly OpsDetailSection[];
  /** 数据缺失时的整面说明（仍可打开详情，不伪造内容）。 */
  unavailable: string | null;
  /** 该详情面提供的写动作。 */
  actions: readonly ("backup" | "verify" | "gc" | "cert-renew")[];
}

/* ------------------------------ 数据恢复 ------------------------------ */

/** 备份与恢复不可用说明。 */
const BACKUP_UNAVAILABLE =
  "状态文件没有备份段：无法确认最近备份、校验与演练。请检查 ops status 定时任务与只读状态文件，必要时在主机执行 ops status --json。";

/**
 * 数据恢复详情：最近备份、内容、校验、演练、失败历史、口径。
 *
 * @param backup 备份区块；缺失时返回不可用说明。
 * @param nowMs 当前时间毫秒（相对时间/演练时长用）。
 */
export function opsBackupDetail(backup: OpsBackupSection | null, nowMs = Date.now()): OpsDetailModel {
  if (backup === null) {
    return {
      kind: "backup",
      title: "数据恢复详情",
      subtitle: null,
      sections: [],
      unavailable: BACKUP_UNAVAILABLE,
      actions: [],
    };
  }
  const last = backup.lastBackup;
  const authority = opsBackupAuthorityOf(backup);
  const readiness = opsBackupReadiness(backup, nowMs);
  const sections: OpsDetailSection[] = [
    {
      id: "readiness",
      title: "恢复就绪结论",
      statusLabel: readiness.statusLabel,
      statusTone: readiness.tone,
      lines: [
        { label: "结论", value: readiness.statusLabel },
        { label: "说明", value: readiness.reason },
        ...(readiness.nextSteps.length > 0
          ? [{ label: "下一步", value: readiness.nextSteps.join("；") }]
          : []),
      ],
      note:
        readiness.state === "ready"
          ? "可恢复 = 最近备份成功 + 针对该备份的校验通过 + 近期演练成功（三者缺一不可）。"
          : "回滚命令参数与恢复演练入口见页面底部「主机命令交接」；管理台不执行恢复。",
    },
  ];
  if (last) {
    sections.push({
      id: "last-backup",
      title: "最近备份",
      statusLabel: opsResultStatusLabel(last.status),
      lines: [
        { label: "完成时间", value: formatDateTime(last.at), title: last.at ?? undefined },
        { label: "相对时间", value: last.at ? formatRelativeTime(last.at, nowMs) : "未知" },
        { label: "结果", value: opsResultStatusLabel(last.status) },
        { label: "标签", value: last.label ?? "未提供" },
        { label: "远端校验", value: last.verified ? "已完成" : "未完成" },
        { label: "备份权威", value: `${authority.label}（${authority.kind}）` },
        {
          label: "备份 ID",
          value: last.remoteDir ? last.remoteDir.split("/").filter(Boolean).pop() ?? "—" : "未提供",
          mono: true,
        },
      ],
      note: authority.hint,
    });
    const contentLines: OpsDetailLine[] = [];
    if (last.dbBytes !== null) contentLines.push({ label: "数据库转储", value: formatBytes(last.dbBytes) });
    if (last.dbSha256) {
      contentLines.push({ label: "数据库 SHA-256", value: last.dbSha256, mono: true });
    }
    if (last.mediaFiles !== null) {
      contentLines.push({ label: "媒体文件数", value: `${String(last.mediaFiles)} 个` });
    }
    if (last.mediaBytes !== null) contentLines.push({ label: "媒体归档", value: formatBytes(last.mediaBytes) });
    if (last.ossObjects !== null) contentLines.push({ label: "OSS 对象数", value: `${String(last.ossObjects)} 个` });
    if (last.ossBytes !== null) contentLines.push({ label: "OSS 对象体积", value: formatBytes(last.ossBytes) });
    contentLines.push(
      { label: "保留策略", value: opsBackupRetentionText(backup.retention) },
      { label: "RPO", value: formatRpoHours(backup.rpoHours) },
    );
    sections.push({ id: "backup-content", title: "备份内容与口径", lines: contentLines });
  } else {
    sections.push({
      id: "last-backup",
      title: "最近备份",
      lines: [{ label: "记录", value: "尚无备份记录；首次部署后会自动创建备份点" }],
    });
  }
  sections.push({
    id: "verify",
    title: "最近校验",
    statusLabel: backup.lastVerify ? opsResultStatusLabel(backup.lastVerify.status) : undefined,
    lines: backup.lastVerify
      ? [
          { label: "时间", value: formatDateTime(backup.lastVerify.at) },
          {
            label: "对账对象",
            value:
              backup.lastVerify.objects !== null && backup.lastVerify.actualObjects !== null
                ? `${String(backup.lastVerify.actualObjects)} / ${String(backup.lastVerify.objects)}`
                : "未提供",
          },
          ...(backup.lastVerify.message
            ? [{ label: "说明", value: backup.lastVerify.message, mono: true }]
            : []),
        ]
      : [{ label: "记录", value: "没有校验记录：备份完整性尚未验证" }],
    note: "校验只读取 OSS 远端元数据，证明备份可读；不替代恢复演练。",
  });
  sections.push({
    id: "drill",
    title: "最近恢复演练",
    statusLabel: backup.lastDrill ? opsResultStatusLabel(backup.lastDrill.status) : undefined,
    lines: backup.lastDrill
      ? [
          { label: "时间", value: formatDateTime(backup.lastDrill.at) },
          { label: "结果", value: opsResultStatusLabel(backup.lastDrill.status) },
          { label: "RTO", value: formatSeconds(backup.lastDrill.rtoSeconds) },
          { label: "OSS 解冻", value: formatSeconds(backup.lastDrill.thawSeconds) },
          ...opsDrillCountLines(backup.lastDrill.counts).map((line) => ({
            label: line.label,
            value: line.value,
          })),
          ...(backup.lastDrill.message
            ? [{ label: "说明", value: backup.lastDrill.message, mono: true }]
            : []),
        ]
      : [{ label: "记录", value: "没有演练记录：可恢复性尚未验证" }],
    note: "演练在隔离数据库执行，不读写线上数据库；建议每季度至少一次。",
  });
  const failureLines: OpsDetailLine[] = [];
  if (last?.status === "failed") {
    failureLines.push({
      label: "最近备份失败",
      value: backup.lastFailure?.message ?? last.error ?? "主机未提供原因",
    });
  }
  if (backup.lastVerify?.status === "failed") {
    failureLines.push({
      label: "最近校验失败",
      value: backup.lastVerify.message ?? "主机未提供原因",
    });
  }
  if (backup.lastVerifyFailure) {
    failureLines.push({
      label: "校验失败记录",
      value: `${formatDateTime(backup.lastVerifyFailure.at)} · ${backup.lastVerifyFailure.message ?? "主机未提供原因"}`,
    });
  }
  if (backup.lastDrill?.status === "failed") {
    failureLines.push({
      label: "最近演练失败",
      value: backup.lastDrill.message ?? "主机未提供原因",
    });
  }
  if (failureLines.length > 0) {
    sections.push({
      id: "failures",
      title: "失败历史",
      lines: failureLines,
      note: "旧的成功记录不能覆盖最近失败：以「恢复就绪结论」为准。",
    });
  }
  if (backup.lastRestore) {
    sections.push({
      id: "last-restore",
      title: "最近恢复/演练记录",
      statusLabel: opsResultStatusLabel(backup.lastRestore.status),
      statusTone: backup.lastRestore.status === "ok" ? "ok" : "danger",
      lines: [
        { label: "时间", value: formatDateTime(backup.lastRestore.at) },
        { label: "结果", value: opsResultStatusLabel(backup.lastRestore.status) },
        { label: "备份点", value: backup.lastRestore.backupId ?? "未提供", mono: Boolean(backup.lastRestore.backupId) },
        { label: "RTO", value: formatSeconds(backup.lastRestore.rtoSeconds) },
        ...(backup.lastRestore.message
          ? [{ label: "说明", value: backup.lastRestore.message, mono: true }]
          : []),
      ],
      note: "来自主机恢复记录：可作为「最近一次按备份点恢复」的事实依据。",
    });
  }
  const historyRows = opsBackupHistoryRows(backup, 10);
  if (historyRows.length > 0) {
    sections.push({
      id: "history",
      title: "备份历史（恢复点）",
      lines: [],
      table: {
        headers: ["备份点", "完成时间", "结果", "校验", "体积"],
        rows: historyRows.map((row) => [
          row.backupId,
          formatDateTime(row.at),
          row.statusLabel,
          row.verified ? "已校验" : "未校验",
          row.volume,
        ]),
      },
      note: "最新在前，最多 10 条；恢复/演练命令按最近成功备份点代入（页面底部交接区）。",
    });
  } else {
    sections.push({
      id: "history",
      title: "备份历史（恢复点）",
      lines: [{ label: "记录", value: "状态文件没有备份历史：只能按最近一次备份交接，更多记录需到 OSS 查看。" }],
    });
  }
  return {
    kind: "backup",
    title: "数据恢复详情",
    subtitle: last?.at ? `最近备份 ${formatRelativeTime(last.at, nowMs)}` : "尚无备份记录",
    sections,
    unavailable: null,
    actions: readiness.state === "backup-failed" || readiness.state === "no-backup" ? ["backup"] : ["backup", "verify"],
  };
}

/* ------------------------------ 站点与发布 ------------------------------ */

/** 站点与发布不可用说明。 */
const SITE_UNAVAILABLE =
  "状态文件没有站点版本段：无法确认当前版本、回滚点与证书。请检查站点 releases.json 与 ops status 定时任务。";

/** 版本清单表格行（只在详情出现）。 */
function releaseTable(releases: OpsReleasesSection, nowMs: number): OpsDetailTable {
  return {
    headers: ["版本", "发布时间", "体积", "分发"],
    rows: releases.items.slice(0, 20).map((item) => [
      `${item.version}${item.current ? " · 当前" : ""}`,
      item.createdAt ? formatRelativeTime(item.createdAt, nowMs) : "未提供",
      item.bytes === null ? "—" : formatBytes(item.bytes),
      item.cdnBase ? "CDN" : "主站",
    ]),
  };
}

/**
 * 站点与发布详情：版本、版本清单、部署历史（现有契约只有最近一次摘要）、证书、CDN。
 */
export function opsSiteDetail(
  releases: OpsReleasesSection | null,
  certificate: OpsCertificateSection | null,
  system: OpsSystemSection | null,
  nowMs = Date.now(),
): OpsDetailModel {
  if (releases === null) {
    return {
      kind: "site",
      title: "站点与发布详情",
      subtitle: null,
      sections: certificate
        ? [
            {
              id: "certificate",
              title: "证书",
              statusLabel: opsCertificateStatusLabel(certificate.status),
              statusTone: opsCertificateTone(certificate),
              lines: certificateLines(certificate),
              note: opsCertificateUnknownHint(certificate) ?? "证书只影响 CDN 静态资源访问，不触发应用发布。",
            },
          ]
        : [],
      unavailable: SITE_UNAVAILABLE,
      actions: certificate && opsCertificateTone(certificate) !== "ok" && certificate.status !== "unknown" ? ["cert-renew"] : [],
    };
  }
  const currentRecord =
    releases.items.find((item) => item.version === releases.current) ??
    releases.items.find((item) => item.current) ??
    null;
  const sections: OpsDetailSection[] = [
    {
      id: "versions",
      title: "当前版本",
      lines: [
        { label: "current", value: releases.current ?? "未记录", mono: true },
        { label: "previous", value: releases.previous ?? "无（没有回滚点）", mono: Boolean(releases.previous) },
        {
          label: "清单更新",
          value: releases.updatedAt ? formatDateTime(releases.updatedAt) : "未提供",
        },
        {
          label: "入口 index SHA",
          value: currentRecord?.indexSha256 ? currentRecord.indexSha256 : "未提供",
          mono: Boolean(currentRecord?.indexSha256),
        },
        {
          label: "保留策略",
          value: `${String(releases.retention.releases)} 个版本 / ${String(releases.retention.days)} 天`,
        },
      ],
      note: "回滚入口只在主机执行（ops rollback），管理台不提供 Web 回滚。",
    },
  ];
  if (releases.items.length > 0) {
    sections.push({
      id: "release-list",
      title: "版本清单",
      lines: [],
      table: releaseTable(releases, nowMs),
      note: "清单来自站点当前保留的版本；旧版本可能已被 gc 清理，不在列表中。",
    });
  } else {
    sections.push({
      id: "release-list",
      title: "版本清单",
      lines: [{ label: "记录", value: "状态文件没有版本清单（可能只有 current 指针的旧站点）" }],
    });
  }
  const deploy = opsLatestDeploy(system);
  const deployHistory = opsDeployHistoryRows(system, 10);
  if (deploy) {
    sections.push({
      id: "deploy-history",
      title: "部署历史",
      statusLabel: opsDeployResultLabel(deploy.result),
      statusTone: opsDeployResultTone(deploy.result),
      lines: [
        { label: "最近结果", value: opsDeployResultLabel(deploy.result) },
        { label: "版本 tag", value: deploy.version ?? "未提供", mono: Boolean(deploy.version) },
        { label: "时间", value: formatDateTime(deploy.at) },
        ...(deploy.failureReason
          ? [{ label: "失败原因", value: deploy.failureReason, mono: true }]
          : []),
        {
          label: "数据来源",
          value: deploy.source === "deploy" ? "主机 deploy 投影（契约）" : "旧 ci 摘要（缺少失败原因）",
        },
      ],
      ...(deployHistory.length > 0
        ? {
            table: {
              headers: ["版本", "结果", "时间", "失败原因"],
              rows: deployHistory.map((entry) => [
                entry.version,
                entry.resultLabel,
                formatDateTime(entry.at),
                entry.failureReason ?? "—",
              ]),
            },
          }
        : {}),
      note: "回滚命令按最近一次成功部署 tag 代入（页面底部交接区）；部署失败时先看失败原因再决定重试或回滚。",
    });
  } else {
    sections.push({
      id: "deploy-history",
      title: "部署历史",
      lines: [{ label: "记录", value: "部署历史未采集" }],
      note:
        "部署历史未采集：状态文件没有部署段，无法回答「上次部署是否成功」。部署与回滚请以主机 ops CLI 与运行手册为准。",
    });
  }
  sections.push({
    id: "certificate",
    title: "CDN 证书",
    statusLabel: certificate ? opsCertificateStatusLabel(certificate.status) : "未采集",
    statusTone: opsCertificateTone(certificate),
    lines: certificate ? certificateLines(certificate) : [{ label: "记录", value: "状态文件没有证书段" }],
    note:
      opsCertificateUnknownHint(certificate) ??
      (releases.cdnBase
        ? "证书用于 CDN 静态资源访问；续期不触发应用发布。"
        : "未配置 CDN 时证书不适用；入口证书由宿主 Caddy 承载，不在管理台展示。"),
  });
  const cdn = opsCdnView(system);
  sections.push({
    id: "cdn",
    title: "CDN",
    statusLabel: cdn?.label,
    statusTone: cdn?.tone,
    lines: [
      { label: "CDN 基址", value: releases.cdnBase ?? "未配置（开发环境不适用）", mono: Boolean(releases.cdnBase) },
      ...(cdn
        ? [
            { label: "生效校验", value: cdn.text },
            { label: "校验时间", value: formatDateTime(cdn.checkedAt) },
          ]
        : [{ label: "生效校验", value: "CDN 校验状态未采集（可用页面底部 ops cdn verify 命令诊断）" }]),
      {
        label: "保留策略",
        value: `${String(releases.retention.releases)} 个版本 / ${String(releases.retention.days)} 天`,
      },
    ],
  });
  const actions: OpsActionKind[] = [];
  if (opsCertificateTone(certificate) !== "muted" && certificate) {
    actions.push("cert-renew");
  }
  return {
    kind: "site",
    title: "站点与发布详情",
    subtitle: releases.current ? `当前站点版本 ${releases.current}` : "站点版本未记录",
    sections,
    unavailable: null,
    actions,
  };
}

/** 证书分区行。 */
function certificateLines(certificate: OpsCertificateSection): readonly OpsDetailLine[] {
  return [
    { label: "域名", value: certificate.domain, mono: true },
    { label: "状态", value: opsCertificateStatusLabel(certificate.status) },
    { label: "到期时间", value: formatDateTime(certificate.notAfter) },
    { label: "剩余天数", value: certificate.daysLeft === null ? "未提供" : `${String(certificate.daysLeft)} 天` },
    { label: "上次检查", value: formatDateTime(certificate.lastCheckedAt) },
    { label: "证书模式", value: opsCertificateModeLabel(certificate) },
    ...(opsCertificateMessage(certificate)
      ? [{ label: "主机说明", value: opsCertificateMessage(certificate) ?? "", mono: true }]
      : []),
    {
      label: "续期结果同步",
      value: "续期成功后由主机状态定时器刷新（最长 5 分钟）",
    },
  ];
}

/* ------------------------------ 主机与计划 ------------------------------ */

/** 主机与计划不可用说明。 */
const HOST_UNAVAILABLE =
  "状态文件没有主机段：无法确认磁盘、计划任务与快照时间。请在主机执行 ops status --json 检查状态文件与定时任务。";

/**
 * 主机与计划详情：磁盘、计划任务明细（人类可读名 + unit）、快照来源与诊断命令。
 */
export function opsHostDetail(
  system: OpsSystemSection | null,
  generatedAt: string | null,
  nowMs = Date.now(),
): OpsDetailModel {
  if (system === null) {
    return {
      kind: "host",
      title: "主机与计划详情",
      subtitle: null,
      sections: [],
      unavailable: HOST_UNAVAILABLE,
      actions: [],
    };
  }
  const freshness = opsSnapshotFreshness(generatedAt, nowMs);
  const timers = opsTimerRows(system.timers);
  const services = opsServiceRows(system);
  const doctor = opsDoctorView(system);
  const cdn = opsCdnView(system);
  const maintenance = opsMaintenanceInfo(system);
  const sections: OpsDetailSection[] = [
    {
      id: "disk",
      title: "磁盘",
      lines: [
        { label: "已用", value: formatPercentValue(system.diskUsedPercent) },
        { label: "剩余", value: formatBytes(system.diskAvailableBytes) },
        { label: "提醒阈值", value: "85% 提醒 · 90% 危险（服务端告警口径）" },
        { label: "来源", value: "主机状态快照（ops status）" },
      ],
      note: "磁盘决定备份与部署是否可能失败；存储页的媒体配额是另一个口径，两处数值不应混读。",
    },
    {
      id: "timers",
      title: "计划任务",
      lines: [],
      table:
        timers.length > 0
          ? {
              headers: ["任务", "unit", "下次执行", "状态"],
              rows: timers.map((timer) => [
                timer.label,
                timer.unit,
                timer.nextRun ? formatDateTime(timer.nextRun) : "未提供",
                timer.active ? "运行中" : "未启用",
              ]),
            }
          : undefined,
      note:
        timers.length > 0
          ? "备份/校验定时器决定自动化是否在兜底；缺失或未启用时 RPO 无法保证。"
          : "状态文件没有定时器信息：无法确认自动化是否在运行。",
    },
    {
      id: "snapshot",
      title: "状态快照",
      statusLabel: freshness.state === "fresh" ? "新鲜" : freshness.label,
      statusTone:
        freshness.state === "expired" ? "danger" : freshness.state === "fresh" ? "ok" : "warn",
      lines: [
        { label: "生成时间", value: formatDateTime(generatedAt) },
        { label: "相对时间", value: generatedAt ? formatRelativeTime(generatedAt, nowMs) : "未知" },
        { label: "刷新周期", value: "页面 30 秒轮询；主机侧按状态定时器刷新" },
        { label: "诊断命令", value: "ops status --json", mono: true },
      ],
      note: freshness.detail ?? "快照越新，首屏数字越可信；快照过期时页面会把结论标为过期而不是正常。",
    },
  ];
  if (services.length > 0) {
    sections.push({
      id: "services",
      title: "服务与容器健康",
      statusLabel: services.some((row) => row.status === "failed")
        ? "有异常"
        : services.some((row) => row.status === "unknown")
          ? "部分未知"
          : "正常",
      statusTone: services.some((row) => row.status === "failed")
        ? "danger"
        : services.some((row) => row.status === "unknown")
          ? "warn"
          : "ok",
      lines: [],
      table: {
        headers: ["服务", "状态", "说明", "检查时间"],
        rows: services.map((row) => [
          `${row.label}（${row.name}）`,
          row.statusLabel,
          row.message ?? "—",
          row.checkedAt ? formatDateTime(row.checkedAt) : "未提供",
        ]),
      },
      note: "来自 ops doctor/healthcheck 投影：未知不等于正常；服务异常时先复制 ops doctor 命令自检。",
    });
  } else {
    sections.push({
      id: "services",
      title: "服务与容器健康",
      lines: [{ label: "记录", value: "服务健康未采集：无法确认数据库/接口/后台任务/代理/渲染服务状态。" }],
      note: "可复制页面底部「宿主自检」命令在主机查看。",
    });
  }
  sections.push({
    id: "maintenance",
    title: "维护态",
    statusLabel: maintenance?.active ? "维护中" : maintenance ? "正常（非维护态）" : "未采集",
    statusTone: maintenance?.active ? "warn" : maintenance ? "ok" : "muted",
    lines: maintenance
      ? [
          { label: "状态", value: maintenance.active ? "维护中（api/worker 暂停）" : "非维护态" },
          { label: "开始时间", value: formatDateTime(maintenance.since) },
          ...(maintenance.reason ? [{ label: "原因", value: maintenance.reason }] : []),
        ]
      : [{ label: "记录", value: "维护态未采集" }],
    note: "维护期间不要执行发布/恢复；完成后用页面底部的 maintenance resume 命令退出。",
  });
  if (doctor) {
    sections.push({
      id: "doctor",
      title: "宿主自检",
      statusLabel: doctor.label,
      statusTone: doctor.tone,
      lines: [
        { label: "结果", value: doctor.text },
        { label: "失败项", value: String(doctor.failingChecks) },
        { label: "检查时间", value: formatDateTime(doctor.checkedAt) },
      ],
      note: "完整检查项与失败原因需在主机执行 ops doctor --json 查看（页面底部交接区可复制）。",
    });
  }
  if (cdn) {
    sections.push({
      id: "cdn",
      title: "CDN 生效",
      statusLabel: cdn.label,
      statusTone: cdn.tone,
      lines: [
        { label: "状态", value: cdn.text },
        { label: "检查时间", value: formatDateTime(cdn.checkedAt) },
      ],
      note: "CDN 只分发带内容 hash 的 /assets/**；异常时复制 ops cdn status/verify 命令诊断。",
    });
  }
  return {
    kind: "host",
    title: "主机与计划详情",
    subtitle: `磁盘 ${formatPercentValue(system.diskUsedPercent)} · ${String(timers.filter((timer) => timer.active).length)}/${String(timers.length)} 个计划任务正常${services.length > 0 ? ` · ${String(services.filter((row) => row.status === "ok").length)}/${String(services.length)} 服务正常` : ""}`,
    sections,
    unavailable: null,
    actions: [],
  };
}

/* ------------------------------ 最近活动 ------------------------------ */

/** 活动详情输入：合并"已加载最近记录"与"当前轮询动作"两种来源。 */
export interface OpsActivityDetailInput {
  requestId: string;
  action: AdminOpsAction["action"];
  status: AdminOpsAction["status"];
  requestedAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  message: string | null;
  exitCode: number | null;
}

/** 从当前轮询动作构造详情输入。 */
export function activityDetailFromAction(action: AdminOpsAction): OpsActivityDetailInput {
  return {
    requestId: action.requestId,
    action: action.action,
    status: action.status,
    requestedAt: action.requestedAt,
    startedAt: action.startedAt,
    finishedAt: action.finishedAt,
    message: action.message,
    exitCode: action.exitCode,
  };
}

/** 从状态文件的最近记录构造详情输入（无 startedAt/exitCode）。 */
export function activityDetailFromRecent(row: OpsRecentAction): OpsActivityDetailInput {
  return {
    requestId: row.requestId,
    action: row.action,
    status: row.status,
    requestedAt: row.requestedAt,
    startedAt: null,
    finishedAt: row.finishedAt,
    message: row.message,
    exitCode: null,
  };
}

/**
 * 最近活动详情：概要/结果（原始消息只在这里展示）/关联入口。
 *
 * @param input 活动记录；缺失时由调用方展示「记录不存在」态。
 * @param nowMs 当前时间毫秒。
 */
export function opsActivityDetail(input: OpsActivityDetailInput, nowMs = Date.now()): OpsDetailModel {
  const duration = opsActionDurationText({
    requestedAt: input.requestedAt,
    startedAt: input.startedAt,
    finishedAt: input.finishedAt,
  });
  const sections: OpsDetailSection[] = [
    {
      id: "summary",
      title: "概要",
      statusLabel: opsActionStatusLabel(input.status),
      statusTone: opsActionStatusTone(input.status),
      lines: [
        { label: "操作", value: opsActionEventTitle(input.action, input.status) },
        { label: "请求编号", value: input.requestId, mono: true },
        { label: "请求时间", value: formatDateTime(input.requestedAt) },
        { label: "相对时间", value: formatRelativeTime(input.requestedAt, nowMs) },
        { label: "开始时间", value: input.startedAt ? formatDateTime(input.startedAt) : "未开始/未提供" },
        { label: "完成时间", value: input.finishedAt ? formatDateTime(input.finishedAt) : "未完成" },
        { label: "耗时", value: duration ?? "未结束/未提供" },
      ],
    },
    {
      id: "result",
      title: "结果",
      lines: [
        {
          label: "状态",
          value: opsActionStatusLabel(input.status),
        },
        ...(input.message ? [{ label: "主机消息", value: input.message, mono: true }] : []),
        ...(input.exitCode !== null ? [{ label: "退出码", value: String(input.exitCode), mono: true }] : []),
      ],
      note: "原始主机消息只用于排障；列表行不展示原始命令输出。",
    },
  ];
  return {
    kind: "activity",
    title: "操作详情",
    subtitle: opsActionEventTitle(input.action, input.status),
    sections,
    unavailable: null,
    actions: input.status === "failed" ? [input.action] : [],
  };
}

/* ------------------------------ 关注项全部 ------------------------------ */

/**
 * 关注项详情：列出全部主机提示与缺失区块（结论条只显示前 3 条）。
 */
export function opsHealthDetail(status: AdminOpsStatus, nowMs = Date.now()): OpsDetailModel {
  const summary = opsHealthSummary(status, nowMs);
  const missing = opsMissingSections(status);
  const warningLines: OpsDetailLine[] = status.warnings.map((warning, index) => ({
    label: `主机提示 ${String(index + 1)}`,
    value: warning,
  }));
  const missingLines: OpsDetailLine[] = missing.map((section) => ({
    label: "缺失区块",
    value: `${section.label}状态缺失：无法确认该部分`,
  }));
  const readiness = status.backup ? opsBackupReadiness(status.backup, nowMs) : null;
  const deployFacts = opsLatestDeploy(status.system);
  const services = opsServiceRows(status.system);
  const doctor = opsDoctorView(status.system);
  const cdn = opsCdnView(status.system);
  const maintenance = opsMaintenanceInfo(status.system);
  const derivedLines: OpsDetailLine[] = [
    ...(readiness ? [{ label: "数据恢复就绪", value: `${readiness.statusLabel}：${readiness.reason}` }] : []),
    ...(deployFacts
      ? [
          {
            label: "最近部署",
            value: `${opsDeployResultLabel(deployFacts.result)}${deployFacts.version ? ` · ${deployFacts.version}` : ""}${deployFacts.at ? ` · ${formatDateTime(deployFacts.at)}` : ""}${deployFacts.failureReason ? ` · 失败原因：${deployFacts.failureReason}` : ""}`,
          },
        ]
      : [{ label: "最近部署", value: "未采集" }]),
    ...(services.length > 0
      ? [
          {
            label: "服务健康",
            value: services
              .map((row) => `${row.label} ${row.statusLabel}`)
              .join(" · "),
          },
        ]
      : [{ label: "服务健康", value: "未采集" }]),
    ...(doctor ? [{ label: "宿主自检", value: doctor.text }] : []),
    ...(cdn ? [{ label: "CDN", value: cdn.text }] : []),
    ...(maintenance
      ? [{ label: "维护态", value: maintenance.active ? `维护中${maintenance.reason ? `：${maintenance.reason}` : ""}` : "非维护态" }]
      : []),
  ];
  const sections: OpsDetailSection[] = [
    {
      id: "summary",
      title: "运行结论",
      statusLabel: summary.title,
      statusTone: summary.tone,
      lines: [
        { label: "结论", value: summary.title },
        { label: "支持摘要", value: summary.supporting },
        { label: "快照", value: `${formatDateTime(status.generatedAt)}（${summary.freshness.label}）` },
        { label: "刷新周期", value: "30 秒" },
      ],
      note: summary.freshness.detail ?? undefined,
    },
    {
      id: "facts",
      title: "关键事实",
      lines: derivedLines,
      note: "未知/失败事实必须进入结论；绿色「系统运行正常」只在全部关键事实明确正常时出现。",
    },
    {
      id: "issues",
      title: "关注项与主机提示",
      lines:
        summary.issues.length + warningLines.length + missingLines.length > 0
          ? [
              ...summary.issues.map((issue) => ({
                label: `关注项（${issue.source}）`,
                value: `${issue.message}${issue.hint ? `（下一步：${issue.hint}）` : ""}`,
              })),
              ...warningLines,
              ...missingLines,
            ]
          : [{ label: "记录", value: "没有主机提示，也没有缺失区块。" }],
      note:
        "关注项来自服务端 warnings、缺失区块与契约字段（备份可恢复性/证书/部署/服务/维护态/自检/CDN/磁盘）；结论条最多展示 3 条，这里是完整列表。",
    },
  ];
  const activityRows = opsActivityRows(status.actions, { nowMs });
  if (activityRows.length > 0) {
    sections.push({
      id: "recent",
      title: "最近操作",
      lines: activityRows.map((row) => ({
        label: row.title,
        value: `${row.relative} · ${row.statusLabel}${row.duration ? ` · 用时 ${row.duration}` : ""}`,
      })),
    });
  }
  return {
    kind: "health",
    title: "关注项",
    subtitle: summary.title,
    sections,
    unavailable: summary.empty ? "没有可用的状态数据；整页处于降级态。" : null,
    actions: [],
  };
}

/* ------------------------------ 缺失详情面 ------------------------------ */

/** 详情面数据缺失时的统一说明。 */
export function opsDetailUnavailable(kind: OpsDetailKind): string {
  if (kind === "backup") return BACKUP_UNAVAILABLE;
  if (kind === "site") return SITE_UNAVAILABLE;
  if (kind === "host") return HOST_UNAVAILABLE;
  if (kind === "activity") return "没有找到这条操作记录：记录可能已超出最近 10 条或已被清理。";
  return "没有可用的状态数据。";
}
