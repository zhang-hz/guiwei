/**
 * 管理台「运维中心」活动流与交接模型：最近活动行、结果条、CLI 命令清单、
 * 详情面枚举与操作失败文案。
 *
 * 职责：把操作记录翻译成人话事件/结果摘要；CLI 命令只读交接（可复制，不执行）。
 * 边界：原始命令输出不进活动行；不注册任何执行动作；错误文案只做可读映射。
 * 依赖方向：`./ops-contract`、`./ops-format`、`./ops-action`、运行时错误类型。
 */
import type { AdminOpsAction, AdminOpsStatus } from "@guiwei/shared";

import { isAppError } from "../../../data/http/app-error";
import { formatDateTime } from "../../../features/admin/model";
import type { AdminTone } from "./model";
import type { OpsActionKind, OpsActionStatus, OpsActionsSection, OpsRecentAction, OpsReleasesSection } from "./ops-contract";
import {
  formatRelativeTime,
  opsActionDurationText,
  opsExitCodeText,
} from "./ops-format";
import {
  opsActionEventNoun,
  opsActionEventTitle,
  opsActionLabel,
  opsActionStatusLabel,
  opsActionStatusTone,
} from "./ops-action";

/* ------------------------------ 活动流 ------------------------------ */

/** 最近活动行（人话摘要 + 唯一动作）。 */
export interface OpsActivityRow {
  requestId: string;
  action: OpsActionKind;
  status: OpsActionStatus;
  /** `备份完成` / `证书续期失败`。 */
  title: string;
  tone: AdminTone;
  statusLabel: string;
  relative: string;
  absolute: string;
  /** 耗时（含排队时标注在 title 上）。 */
  duration: string | null;
  replayable: boolean;
}

/** 最近活动行映射：最多 `limit` 行，做人话化（原始消息不进列表）。 */
export function opsActivityRows(
  actions: OpsActionsSection | null,
  options: { limit?: number; nowMs?: number } = {},
): OpsActivityRow[] {
  if (!actions) return [];
  const limit = options.limit ?? 5;
  const nowMs = options.nowMs ?? Date.now();
  return actions.recent.slice(0, limit).map((row) => ({
    requestId: row.requestId,
    action: row.action,
    status: row.status,
    title: opsActionEventTitle(row.action, row.status),
    tone: opsActionStatusTone(row.status),
    statusLabel: opsActionStatusLabel(row.status),
    relative: formatRelativeTime(row.requestedAt, nowMs),
    absolute: formatDateTime(row.requestedAt),
    duration: opsActionDurationText({ requestedAt: row.requestedAt, startedAt: null, finishedAt: row.finishedAt }),
    replayable: row.status === "failed",
  }));
}

/** 最近活动行对应的原始记录；找不到返回 null。 */
export function opsRecentActionById(
  actions: OpsActionsSection | null,
  requestId: string | null,
): OpsRecentAction | null {
  if (!actions || !requestId) return null;
  return actions.recent.find((row) => row.requestId === requestId) ?? null;
}

/* ------------------------------ 操作结果条 ------------------------------ */

/** 已提交操作的结果条模型。 */
export interface OpsActionBannerModel {
  tone: AdminTone;
  role: "status" | "alert";
  title: string;
  caption: string;
  statusLabel: string;
  /** 失败时可查看诊断详情（活动详情 id）。 */
  detailRequestId: string | null;
  replayable: boolean;
}

/** 结果条模型：进行中/成功/失败都用人话标题 + 可读摘要。 */
export function opsActionBanner(action: AdminOpsAction): OpsActionBannerModel {
  const label = opsActionLabel(action.action);
  if (action.status === "queued" || action.status === "running") {
    return {
      tone: "warn",
      role: "status",
      title: `操作执行中：${label}`,
      caption: opsActionPendingText(action),
      statusLabel: opsActionStatusLabel(action.status),
      detailRequestId: null,
      replayable: false,
    };
  }
  const duration = opsActionDurationText(action);
  const durationText = duration ? ` · 用时 ${duration}` : "";
  const message = action.message?.trim() ?? "";
  if (action.status === "succeeded") {
    return {
      tone: "ok",
      role: "status",
      title: `${opsActionEventNoun(action.action)}完成${durationText}`,
      caption: message || "命令执行成功，状态已刷新。",
      statusLabel: opsActionStatusLabel(action.status),
      detailRequestId: null,
      replayable: false,
    };
  }
  const exitCode = opsExitCodeText(action.exitCode);
  return {
    tone: "danger",
    role: "alert",
    title: `${opsActionEventNoun(action.action)}失败`,
    caption: message || (exitCode ? `命令执行失败（${exitCode}），可查看诊断详情。` : "命令执行失败，可查看诊断详情。"),
    statusLabel: opsActionStatusLabel(action.status),
    detailRequestId: action.requestId,
    replayable: true,
  };
}

/** 一键操作终态结果文案（详情/兼容用）。 */
export function opsActionResultText(action: AdminOpsAction): string {
  const message = action.message?.trim();
  const exitCode = opsExitCodeText(action.exitCode);
  if (message && exitCode) return `${message}（${exitCode}）`;
  if (message) return message;
  if (exitCode) return exitCode;
  return action.status === "succeeded" ? "命令执行成功" : "命令执行失败，未返回消息";
}

/** 一键操作进行中的说明文案。 */
export function opsActionPendingText(action: AdminOpsAction): string {
  if (action.status === "queued") return "已提交，等待主机消费队列；页面可以关闭，稍后回来查看结果。";
  return "主机正在执行命令，页面可以关闭，稍后回到本页查看结果。";
}

/* ------------------------------ 操作队列（排队/运行中） ------------------------------ */

/** 排队/运行中的一键操作行。 */
export interface OpsQueueRow {
  requestId: string;
  action: OpsActionKind;
  actionLabel: string;
  status: OpsActionStatus;
  statusLabel: string;
  tone: AdminTone;
  /** `排队 12 秒` / `执行 3 分 4 秒`。 */
  elapsed: string;
  requestedAt: string;
  requestedBy: string | null;
}

/** 队列行（服务端 `actions.running` 投影；缺失时为空数组）。 */
export function opsQueueRows(actions: OpsActionsSection | null, nowMs = Date.now()): OpsQueueRow[] {
  const running = actions?.running;
  if (!running) return [];
  return running.map((row) => {
    const startedMs = row.startedAt ? Date.parse(row.startedAt) : Number.NaN;
    const requestedMs = Date.parse(row.requestedAt);
    const baseMs = Number.isFinite(startedMs) ? startedMs : requestedMs;
    const elapsedSeconds = Number.isFinite(baseMs) ? Math.max(0, Math.round((nowMs - baseMs) / 1000)) : null;
    return {
      requestId: row.requestId,
      action: row.action,
      actionLabel: opsActionLabel(row.action),
      status: row.status,
      statusLabel: opsActionStatusLabel(row.status),
      tone: opsActionStatusTone(row.status),
      elapsed:
        elapsedSeconds === null
          ? "耗时未知"
          : `${row.startedAt ? "执行" : "排队"} ${formatElapsed(elapsedSeconds)}`,
      requestedAt: row.requestedAt,
      requestedBy: row.requestedBy,
    };
  });
}

function formatElapsed(seconds: number): string {
  if (seconds < 60) return `${String(seconds)} 秒`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${String(minutes)} 分 ${String(seconds % 60)} 秒`;
  const hours = Math.floor(minutes / 60);
  return `${String(hours)} 小时 ${String(minutes % 60)} 分`;
}

/** 服务端是否有排队/运行中的动作（跨会话单动作约束：按钮以它为准）。 */
export function opsServerBusy(actions: OpsActionsSection | null): boolean {
  if (!actions) return false;
  return actions.pending > 0 || (actions.running?.length ?? 0) > 0;
}

/** 当前排队/运行中的动作清单（用于“已有操作进行中”的说明）。 */
export function opsQueueSummary(actions: OpsActionsSection | null, nowMs = Date.now()): string | null {
  const rows = opsQueueRows(actions, nowMs);
  if (rows.length === 0) return null;
  const first = rows[0];
  if (!first) return null;
  const rest = rows.length > 1 ? ` 等 ${String(rows.length)} 项` : "";
  return `${first.actionLabel}（${first.statusLabel} · ${first.elapsed}）${rest}`;
}

/* ------------------------------ CLI 交接 ------------------------------ */

/** CLI 交接分组。 */
export type OpsCliGroupId =
  | "diagnose"
  | "maintenance"
  | "release"
  | "rollback"
  | "backup"
  | "restore"
  | "drill"
  | "certificate"
  | "cdn"
  | "account"
  | "gc";

/** 命令风险级别：read=只读诊断，change=变更，dangerous=破坏性/覆盖数据。 */
export type OpsCliRisk = "read" | "change" | "dangerous";

/** 一条主机命令交接项（只复制，不执行）。 */
export interface OpsCliCommand {
  id: string;
  label: string;
  command: string;
  /** 用途。 */
  purpose: string;
  /** 何时使用。 */
  when: string;
  /** 执行位置与权限说明。 */
  where: string;
  risk: OpsCliRisk;
  docsHref: string;
  docsLabel: string;
  /** 危险操作警示（复制前必读）。 */
  warning?: string;
  /** 参数是否已按页面当前事实代入（tag/backup-id/site-version）。 */
  resolved: boolean;
  /** 未代入时的参数说明。 */
  paramNote?: string;
}

/** CLI 交接分组。 */
export interface OpsCliGroup {
  id: OpsCliGroupId;
  label: string;
  description: string;
  commands: readonly OpsCliCommand[];
}

/** CLI 交接说明（执行位置与安全边界）。 */
export const OPS_CLI_NOTE =
  "管理台只交接命令，不执行任何主机变更。请在 .51 受控跳板终端执行；生产命令统一带 --env production，开发环境改为 --env dev。危险操作先读手册并确认目标环境与备份点。";

/** 运维文档入口（页脚）。 */
export const OPS_DOCS_HREF = "/docs/architecture/operations/devops-platform";
/** 备份与恢复手册。 */
export const OPS_BACKUP_DOCS_HREF = "/docs/architecture/operations/backup-restore";
/** 发布/回滚手册。 */
export const OPS_RELEASE_DOCS_HREF = "/docs/architecture/operations/production-runbook";
/** 部署设计。 */
export const OPS_DEPLOY_DOCS_HREF = "/docs/architecture/operations/deployment-design";

/** 复制命令成功/失败文案。 */
export const OPS_COPY_SUCCESS = "已复制";
/** 复制失败文案（降级提示手动选中）。 */
export const OPS_COPY_FAILURE = "复制失败，请手动选中命令文本";

/** 从备份记录提取 backup-id（remoteDir 最后一段；没有则回落到 label）。 */
function opsBackupIdOf(last: { remoteDir: string | null; label: string | null } | null): string | null {
  if (!last) return null;
  const fromDir = last.remoteDir?.split("/").filter(Boolean).pop() ?? null;
  if (fromDir && fromDir.length > 0) return fromDir;
  return last.label && last.label.length > 0 ? last.label : null;
}

/** 从备份历史取最新成功备份 id。 */
function opsLatestBackupId(status: AdminOpsStatus): string | null {
  const history = status.backup?.history ?? [];
  const success = history.find((entry) => entry.status === "ok");
  if (success?.backupId) return success.backupId;
  return opsBackupIdOf(status.backup?.lastBackup ?? null);
}

/** 从部署历史取可回滚的上一版 tag（跳过一次失败记录）。 */
function opsRollbackTag(status: AdminOpsStatus): string | null {
  const history = status.system?.deployHistory ?? [];
  const firstSuccess = history.find((entry) => entry.result === "success");
  if (firstSuccess?.tag) return firstSuccess.tag;
  const latest = status.system?.deploy;
  if (latest?.result === "success" && latest.tag) return latest.tag;
  return null;
}

/**
 * 按当前状态构造 CLI 交接分组（参数按事实代入）。
 *
 * 只读/低风险命令默认展开；危险操作（恢复/回滚/部署/账号恢复）必须带 warning 与手册链接。
 * 无法从页面得到的参数（新版本 tag）明确标为“需外部确认”，不伪造。
 *
 * @param status 运维聚合状态（可能为 null：状态缺失时仍给出诊断命令）。
 */
export function opsCliGroups(status: AdminOpsStatus | null): OpsCliGroup[] {
  const backupId = status ? opsLatestBackupId(status) : null;
  const rollbackTag = status ? opsRollbackTag(status) : null;
  const previousSite = status?.releases?.previous ?? null;
  const deployRisk: OpsCliRisk = "dangerous";

  return [
    {
      id: "diagnose",
      label: "诊断与自检",
      description: "只读：确认主机、服务、部署与状态文件的事实，不改变任何配置。",
      commands: [
        {
          id: "doctor",
          label: "宿主自检",
          command: "ops --env production doctor --json",
          purpose: "检查目录/权限/容器/单元/证书/磁盘/OSS 与状态新鲜度",
          when: "出现服务异常、部署失败或结论未知时先自检",
          where: ".51 受控跳板终端（只读）",
          risk: "read",
          docsHref: OPS_DOCS_HREF,
          docsLabel: "运维平台",
          resolved: true,
        },
        {
          id: "status",
          label: "刷新聚合状态",
          command: "ops --env production status --json",
          purpose: "重新生成管理台读取的状态快照",
          when: "页面数字明显滞后或状态文件缺失时",
          where: ".51 受控跳板终端（只读）",
          risk: "read",
          docsHref: OPS_DOCS_HREF,
          docsLabel: "运维平台",
          resolved: true,
        },
        {
          id: "deploy-list",
          label: "查看可回滚版本",
          command: "ops --env production rollback --list",
          purpose: "列出可回滚的发布 tag 与站点版本",
          when: "需要确认回滚目标时",
          where: ".51 受控跳板终端（只读）",
          risk: "read",
          docsHref: OPS_RELEASE_DOCS_HREF,
          docsLabel: "运行手册",
          resolved: true,
        },
      ],
    },
    {
      id: "maintenance",
      label: "维护态",
      description: "维护态会暂停 api/worker（保留数据库与静态资源），维护期间不要执行发布与恢复。",
      commands: [
        {
          id: "maintenance-status",
          label: "查看维护态",
          command: "ops --env production maintenance status",
          purpose: "确认系统是否处于维护态与原因",
          when: "页面提示维护态或部署前确认",
          where: ".51 受控跳板终端（只读可）：pause/resume 需确认",
          risk: "read",
          docsHref: OPS_DOCS_HREF,
          docsLabel: "运维平台",
          resolved: true,
        },
        {
          id: "maintenance-pause",
          label: "进入维护态",
          command: "ops --env production maintenance pause",
          purpose: "暂停 api/worker 做受控维护",
          when: "需要停机维护（如恢复数据库前）",
          where: ".51 受控跳板终端（变更，需 Lead 确认）",
          risk: "change",
          docsHref: OPS_DOCS_HREF,
          docsLabel: "运维平台",
          warning: "维护态会中断服务；确认当前无用户操作，并记录原因与预计时长。",
          resolved: true,
        },
        {
          id: "maintenance-resume",
          label: "退出维护态",
          command: "ops --env production maintenance resume",
          purpose: "恢复 api/worker",
          when: "维护完成后",
          where: ".51 受控跳板终端（变更）",
          risk: "change",
          docsHref: OPS_DOCS_HREF,
          docsLabel: "运维平台",
          resolved: true,
        },
      ],
    },
    {
      id: "release",
      label: "发布部署",
      description: "发布只经 ops deploy：校验产物 → 备份 → 迁移 → 单槽切换 → 健康检查。",
      commands: [
        {
          id: "deploy",
          label: "升级部署",
          command: "ops --env production deploy --release <新版本 tag>",
          purpose: "部署 GitHub Release 产物（六资产校验）",
          when: "发布新版本",
          where: ".51 受控跳板终端（危险：变更生产）",
          risk: deployRisk,
          docsHref: OPS_DEPLOY_DOCS_HREF,
          docsLabel: "部署设计",
          warning: "部署会执行迁移并切换服务；先确认 tag 已在 GitHub Release 就绪且当前工作树干净。",
          resolved: false,
          paramNote: "<新版本 tag> 需在发布记录中确认（管理台不提供 Release 列表，避免伪造来源）。",
        },
        {
          id: "deploy-dry-run",
          label: "部署预演",
          command: "ops --env production deploy --release <新版本 tag> --dry-run",
          purpose: "只校验产物与检查，不切换服务",
          when: "首次使用某 tag，或不确定依赖是否就绪",
          where: ".51 受控跳板终端（只读预演）",
          risk: "read",
          docsHref: OPS_DEPLOY_DOCS_HREF,
          docsLabel: "部署设计",
          resolved: false,
          paramNote: "<新版本 tag> 需在发布记录中确认。",
        },
        {
          id: "release-fetch",
          label: "下载并校验产物",
          command: "ops --env production release fetch <新版本 tag>",
          purpose: "从 GitHub Release 下载六资产并复算摘要后暂存（不部署）",
          when: "本地暂存缺失或需要先核对产物时",
          where: ".51 受控跳板终端（只读网络下载）",
          risk: "read",
          docsHref: OPS_DEPLOY_DOCS_HREF,
          docsLabel: "部署设计",
          resolved: false,
          paramNote: "<新版本 tag> 需在发布记录中确认。",
        },
      ],
    },
    {
      id: "rollback",
      label: "回滚",
      description: "回滚镜像与站点版本（不回滚数据库）；页面回滚点来自站点版本清单。",
      commands: [
        {
          id: "rollback-release",
          label: "回滚到上一发布",
          command: rollbackTag
            ? `ops --env production rollback --release ${rollbackTag}`
            : "ops --env production rollback --list",
          purpose: "回退镜像与站点到指定发布 tag",
          when: "新版本异常且数据未损坏",
          where: ".51 受控跳板终端（危险：变更生产）",
          risk: "dangerous",
          docsHref: OPS_RELEASE_DOCS_HREF,
          docsLabel: "运行手册",
          warning: "回滚不恢复数据库；若涉及 schema 变更，请先读运行手册确认兼容性。",
          resolved: rollbackTag !== null,
          ...(rollbackTag === null
            ? { paramNote: "当前没有可确认的回滚 tag：先执行 ops rollback --list 选择目标。" }
            : { paramNote: "tag 已按最近一次成功部署代入；执行前再确认目标与当前版本差异。" }),
        },
        {
          id: "rollback-site",
          label: "只回滚站点版本",
          command: previousSite
            ? `ops --env production rollback --site-only --site-version ${previousSite}`
            : "ops --env production rollback --list",
          purpose: "只切换静态站点版本（不动镜像/数据库）",
          when: "静态资源异常而应用镜像正常",
          where: ".51 受控跳板终端（变更生产）",
          risk: "change",
          docsHref: OPS_RELEASE_DOCS_HREF,
          docsLabel: "运行手册",
          resolved: previousSite !== null,
          ...(previousSite === null
            ? { paramNote: "没有 previous 站点版本：先执行 rollback --list。" }
            : { paramNote: "站点版本已按当前 previous 代入。" }),
        },
      ],
    },
    {
      id: "backup",
      label: "备份",
      description: "备份权威存储在 OSS；备份后必须校验，定期演练恢复。",
      commands: [
        {
          id: "backup-now",
          label: "立即备份",
          command: "ops --env production backup --label manual",
          purpose: "全量备份数据库 + 媒体并做远端逐对象对账",
          when: "重要变更前或最近备份失败时（也可用管理台「立即备份」）",
          where: ".51 受控跳板终端（低风险变更）",
          risk: "change",
          docsHref: OPS_BACKUP_DOCS_HREF,
          docsLabel: "备份与恢复手册",
          resolved: true,
        },
        {
          id: "verify",
          label: "校验备份",
          command: backupId ? `ops --env production verify --backup-id ${backupId}` : "ops --env production verify",
          purpose: "读取 OSS 远端元数据并逐对象对账",
          when: "备份后、恢复前或怀疑备份不可读时",
          where: ".51 受控跳板终端（只读）",
          risk: "read",
          docsHref: OPS_BACKUP_DOCS_HREF,
          docsLabel: "备份与恢复手册",
          resolved: backupId !== null,
          ...(backupId === null
            ? { paramNote: "没有可确认的 backup-id：不带 --backup-id 校验最近备份。" }
            : { paramNote: "backup-id 已按最近备份代入。" }),
        },
        {
          id: "backup-lifecycle",
          label: "核对保留策略",
          command: "ops --env production backup lifecycle --status",
          purpose: "核对 OSS 30 天保留规则是否漂移",
          when: "排查备份存储成本或保留策略时",
          where: ".51 受控跳板终端（只读）",
          risk: "read",
          docsHref: OPS_BACKUP_DOCS_HREF,
          docsLabel: "备份与恢复手册",
          resolved: true,
        },
      ],
    },
    {
      id: "restore",
      label: "恢复",
      description: "恢复会覆盖目标数据库；必须明确备份点、目标环境与影响确认。",
      commands: [
        {
          id: "restore-production",
          label: "按备份点恢复生产库",
          command: backupId
            ? `ops --env production restore --from-oss --date ${backupId} --target production --allow-production --yes`
            : "ops --env production restore --from-oss --date latest --target production --allow-production --yes",
          purpose: "从 OSS 备份点恢复生产数据库（覆盖当前库）",
          when: "数据损坏且确认需要回退（团队 Lead 授权）",
          where: ".51 受控跳板终端（危险：覆盖数据，需备份与确认）",
          risk: "dangerous",
          docsHref: OPS_BACKUP_DOCS_HREF,
          docsLabel: "备份与恢复手册",
          warning: "这条命令覆盖生产数据库：先确认备份点时间与环境，先做隔离恢复预演，再按手册执行。",
          resolved: backupId !== null,
          ...(backupId === null
            ? { paramNote: "没有可确认的 backup-id：先在校验记录确认备份点（latest 仅兜底）。" }
            : { paramNote: "备份点已按最近成功备份代入；执行前再次确认时间。" }),
        },
        {
          id: "restore-isolated",
          label: "隔离库恢复预演",
          command: backupId
            ? `ops --env production restore --from-oss --date ${backupId} --target isolated --yes`
            : "ops --env production restore --from-oss --date latest --target isolated --yes",
          purpose: "恢复到隔离库验证备份可用（不覆盖生产）",
          when: "恢复前预演或怀疑备份不可用",
          where: ".51 受控跳板终端（隔离实例，低风险）",
          risk: "change",
          docsHref: OPS_BACKUP_DOCS_HREF,
          docsLabel: "备份与恢复手册",
          resolved: backupId !== null,
          ...(backupId === null
            ? { paramNote: "没有可确认的 backup-id：先确认备份点。" }
            : { paramNote: "备份点已按最近成功备份代入。" }),
        },
      ],
    },
    {
      id: "drill",
      label: "恢复演练",
      description: "演练在隔离实例执行，不读写生产库；近期演练成功是「可恢复」的必要条件。",
      commands: [
        {
          id: "drill",
          label: "从备份点演练",
          command: backupId
            ? `ops --env production drill --backup-id ${backupId} --yes`
            : "ops --env production drill --latest --yes",
          purpose: "解冻并恢复到隔离库，验证恢复流程与 RTO",
          when: "季度演练或最近一次演练失败/过期",
          where: ".51 受控跳板终端（隔离实例）",
          risk: "change",
          docsHref: OPS_BACKUP_DOCS_HREF,
          docsLabel: "备份与恢复手册",
          resolved: backupId !== null,
          ...(backupId === null
            ? { paramNote: "没有可确认的 backup-id：使用 --latest 演练最近备份。" }
            : { paramNote: "备份点已按最近成功备份代入。" }),
        },
      ],
    },
    {
      id: "certificate",
      label: "证书",
      description: "证书检查只覆盖 CDN 证书；入口与源站证书不在管理台状态内。",
      commands: [
        {
          id: "cert-status",
          label: "查看证书状态",
          command: "ops --env production cdn cert-status",
          purpose: "确认 CDN 证书域名/到期/模式",
          when: "证书未知或临期时",
          where: ".51 受控跳板终端（只读）",
          risk: "read",
          docsHref: OPS_DOCS_HREF,
          docsLabel: "运维平台",
          resolved: true,
        },
        {
          id: "cert-renew",
          label: "续期并部署证书",
          command: "ops --env production cdn cert-renew",
          purpose: "ACME 续期 + 部署到 CDN",
          when: "证书临期（管理中也可提交「证书续期」一键动作）",
          where: ".51 受控跳板终端（变更）",
          risk: "change",
          docsHref: OPS_DOCS_HREF,
          docsLabel: "运维平台",
          warning: "续期受 ACME 频率限制：正常证书不要重复执行。",
          resolved: true,
        },
        {
          id: "cert-deploy",
          label: "部署已有证书",
          command: "ops --env production cdn cert-deploy",
          purpose: "把已签发证书部署到 CDN",
          when: "证书已签发但未生效时",
          where: ".51 受控跳板终端（变更）",
          risk: "change",
          docsHref: OPS_DOCS_HREF,
          docsLabel: "运维平台",
          resolved: true,
        },
      ],
    },
    {
      id: "cdn",
      label: "CDN",
      description: "CDN 只分发带内容 hash 的 /assets/**；刷新不改 DNS、不删域名。",
      commands: [
        {
          id: "cdn-status",
          label: "CDN 状态",
          command: "ops --env production cdn status",
          purpose: "确认域名/回源/缓存/证书配置",
          when: "静态资源异常或 CDN 状态未知",
          where: ".51 受控跳板终端（只读）",
          risk: "read",
          docsHref: OPS_DOCS_HREF,
          docsLabel: "运维平台",
          resolved: true,
        },
        {
          id: "cdn-verify",
          label: "CDN 生效校验",
          command: "ops --env production cdn verify",
          purpose: "校验 CDN 是否命中带 hash 的静态资源",
          when: "发布后确认 CDN 已生效或页面资源 404",
          where: ".51 受控跳板终端（只读）",
          risk: "read",
          docsHref: OPS_DOCS_HREF,
          docsLabel: "运维平台",
          resolved: true,
        },
        {
          id: "cdn-refresh",
          label: "刷新缓存",
          command: "ops --env production cdn refresh <资源 URL>",
          purpose: "刷新指定 URL 的 CDN 缓存",
          when: "确认缓存了旧内容（通常不需要：assets 带 hash）",
          where: ".51 受控跳板终端（变更）",
          risk: "change",
          docsHref: OPS_DOCS_HREF,
          docsLabel: "运维平台",
          resolved: false,
          paramNote: "<资源 URL> 由需要刷新的具体资源决定。",
        },
      ],
    },
    {
      id: "account",
      label: "账号恢复（break-glass）",
      description: "仅 root 终端可用：签发一次性恢复令牌或修正用户名，全部写审计。",
      commands: [
        {
          id: "account-grant",
          label: "签发一次性恢复令牌",
          command: "ops --env production account grant --login-id <成员登录名> --reason <原因> --yes",
          purpose: "成员无法登录时的 break-glass 恢复（一次性令牌）",
          when: "成员丢失全部登录方式且无法通过成员治理恢复",
          where: "主机 root 终端（危险：账号接管能力）",
          risk: "dangerous",
          docsHref: "/docs/architecture/backend/auth-and-security",
          docsLabel: "认证与安全",
          warning: "这条命令可签发一次性登录恢复凭据：确认请求人身份与原因，操作会写审计。",
          resolved: false,
          paramNote: "<成员登录名>/<原因> 需人工确认后填写，管理台不代填账号标识。",
        },
        {
          id: "account-rename",
          label: "修正用户名",
          command: "ops --env production account rename --login-id <旧登录名> --new-login-id <新登录名> --reason <原因> --yes",
          purpose: "登录名异常时在主机侧修正",
          when: "管理台改用户名不可用或账号无法登录",
          where: "主机 root 终端（变更）",
          risk: "change",
          docsHref: "/docs/architecture/backend/auth-and-security",
          docsLabel: "认证与安全",
          resolved: false,
          paramNote: "登录名需人工填写（管理台不代填账号标识）。",
        },
      ],
    },
    {
      id: "gc",
      label: "清理",
      description: "按保留策略清理站点版本与历史；当前/上一版永不清理。",
      commands: [
        {
          id: "gc-dry-run",
          label: "清理预演",
          command: "ops --env production gc --dry-run",
          purpose: "列出可清理版本与过程目录（不删除）",
          when: "磁盘告警或需要释放空间前",
          where: ".51 受控跳板终端（只读）",
          risk: "read",
          docsHref: OPS_DOCS_HREF,
          docsLabel: "运维平台",
          resolved: true,
        },
        {
          id: "gc",
          label: "执行清理",
          command: "ops --env production gc",
          purpose: "按保留策略删除旧版本与过程目录",
          when: "预演确认后可释放磁盘",
          where: ".51 受控跳板终端（变更：删除旧版本）",
          risk: "change",
          docsHref: OPS_DOCS_HREF,
          docsLabel: "运维平台",
          warning: "清理会删除保留策略外的旧版本；current/previous 受保护，但仍建议先 --dry-run。",
          resolved: true,
        },
      ],
    },
  ];
}

/* ------------------------------ 旧版本清理候选 ------------------------------ */

/** 旧版本清理候选（前端仅用于确认框展示；主机 ops gc 为最终判断）。 */
export interface OpsGcCandidate {
  version: string;
  createdAt: string;
}

/**
 * 按站点保留策略推算可清理版本（与主机 `site-manifest.py retention` 同口径）：
 * 清单按发布时间倒序；超过保留数量或早于保留天数的版本为候选；
 * current / previous 永不删除；版本时间缺失时放弃计算（不猜测）。
 *
 * @param releases 站点发布版本区块；缺失返回空数组。
 * @param nowMs 当前时间毫秒（测试注入）。
 */
export function opsGcCandidates(releases: OpsReleasesSection | null, nowMs = Date.now()): OpsGcCandidate[] {
  if (!releases || releases.items.length === 0) return [];
  const keep = Math.max(0, releases.retention.releases);
  const days = releases.retention.days;
  const protectedVersions = new Set<string>();
  if (releases.current) protectedVersions.add(releases.current);
  if (releases.previous) protectedVersions.add(releases.previous);
  const rows: OpsGcCandidate[] = [];
  for (const item of releases.items) {
    const time = item.createdAt === null ? Number.NaN : Date.parse(item.createdAt);
    if (!Number.isFinite(time)) return [];
    rows.push({ version: item.version, createdAt: item.createdAt ?? "" });
  }
  const cutoff = days > 0 ? nowMs - days * 86_400_000 : Number.NEGATIVE_INFINITY;
  const candidates: OpsGcCandidate[] = [];
  for (const [rank, item] of releases.items.entries()) {
    if (protectedVersions.has(item.version)) continue;
    const time = Date.parse(item.createdAt ?? "");
    const tooOld = Number.isFinite(time) && time < cutoff;
    if (rank >= keep || tooOld) {
      const row = rows[rank];
      if (row) candidates.push(row);
    }
  }
  return candidates;
}

/* ------------------------------ 详情面与 URL ------------------------------ */

/** 运维中心详情面。 */
export type OpsDetailKind = "backup" | "site" | "host" | "activity" | "health";

/** 详情面 URL 参数名。 */
export const OPS_DETAIL_PARAM = "detail";
/** 正在追踪的一键操作 requestId（刷新/回跳后恢复结果条与轮询）。 */
export const OPS_ACTION_ID_PARAM = "action-id";
/** 活动详情附加的请求 id 参数名。 */
export const OPS_ACTIVITY_ID_PARAM = "id";

/** 详情面标题。 */
export const OPS_DETAIL_TITLES: Readonly<Record<OpsDetailKind, string>> = {
  backup: "数据恢复详情",
  site: "站点与发布详情",
  host: "主机与计划详情",
  activity: "操作详情",
  health: "关注项",
};

/** 判断详情面枚举。 */
export function isOpsDetailKind(value: string | null): value is OpsDetailKind {
  return value === "backup" || value === "site" || value === "host" || value === "activity" || value === "health";
}

/* ------------------------------ 操作失败文案 ------------------------------ */

/** 一键操作提交失败的可读原因；409（同 action 排队中）必须能指导用户等待。 */
export function describeOpsActionError(error: unknown): string {
  if (isAppError(error)) {
    if (error.status === 409) return "该操作已在排队或执行中，请等待当前操作完成后再试。";
    if (error.status === 403) return "需要所有者（owner）角色才能执行一键操作。";
    if (error.status === 401) return "登录已过期，请重新登录后再操作。";
    if (error.status === 404) return "操作记录不存在，可能已被清理；刷新后重试。";
    if (error.status === 429) return "操作太频繁，请稍后再试。";
    if (error.isNetworkError) return "网络异常，操作未提交；请检查网络后重试。";
    if (error.status >= 500) return "服务暂时不可用，操作未提交；请稍后重试。";
    return error.title || "操作提交失败，请稍后重试。";
  }
  if (error instanceof Error && error.message) return error.message;
  return "操作提交失败，请稍后重试。";
}

/** 已提交操作的轮询失败原因。 */
export function describeOpsActionPollError(error: unknown): string {
  if (isAppError(error) && error.status === 403) return "没有权限查询操作状态，请确认登录角色。";
  if (isAppError(error) && error.isNetworkError) {
    return "网络异常，暂时无法获取操作状态；恢复后自动重试。";
  }
  return "暂时无法获取操作状态，将自动重试；也可以刷新页面。";
}
