/**
 * 管理台「运维中心」一键操作与状态文案：操作白名单、确认弹窗规格、事件名词、
 * 生命周期/结果/证书/部署状态的中文名与色调。
 *
 * 职责：让按钮、确认弹窗、活动行、结果条消费同一套操作定义与状态口径。
 * 边界：不含请求、不含阈值判断；未知枚举值原样返回便于排查。
 * 依赖方向：`./model`（色调类名）与 `./ops-contract`；不依赖视图。
 */
import type { AdminTone } from "./model";
import { toneBadgeClass } from "./model";
import type {
  OpsActionKind,
  OpsActionStatus,
  OpsCertificateStatus,
  OpsDeployResult,
  OpsResultStatus,
} from "./ops-contract";

/** 管理台允许的一键操作（与服务端 allowlist 一致）；顺序即按钮顺序。 */
export const OPS_ACTION_KINDS: readonly OpsActionKind[] = [
  "backup",
  "verify",
  "gc",
  "cert-renew",
];

/** 单个一键操作的文案与影响说明（确认弹窗直接消费）。 */
export interface OpsActionSpec {
  action: OpsActionKind;
  /** 按钮短文案。 */
  label: string;
  /** 确认弹窗标题。 */
  dialogTitle: string;
  /** 实际执行的 ops 命令（与主机命令面一致，只读展示）。 */
  command: string;
  /** 确认弹窗里的一句话说明。 */
  summary: string;
  /** 逐条影响/风险/失败后果说明。 */
  impacts: readonly string[];
  /** 确认按钮文案（清理旧版本会按候选数生成）。 */
  confirmLabel: string;
  /** 审计说明：动作会写入审计。 */
  auditNote: string;
  /** 是否为不可撤销的破坏性动作（确认按钮使用 danger 强调）。 */
  danger?: boolean;
}

/** 四种受限操作的文案表。 */
export const OPS_ACTION_SPECS: Readonly<Record<OpsActionKind, OpsActionSpec>> = {
  backup: {
    action: "backup",
    label: "立即备份",
    dialogTitle: "立即备份",
    command: "ops backup",
    summary: "生成数据库与媒体全量备份并上传 OSS，完成远端逐文件校验。",
    impacts: [
      "备份期间数据库与网络负载会短时升高，通常一分钟内完成。",
      "成功后本地不保留副本，权威备份只存 OSS；失败不会覆盖最近一次成功备份。",
      "失败原因与退出码会记录在最近活动，可稍后重试或重放。",
      "提交会写入审计；同一时间只允许一个维护动作在队列中。",
    ],
    confirmLabel: "确认备份",
    auditNote: "该操作会写入管理审计（动作 admin.ops.action）。",
  },
  verify: {
    action: "verify",
    label: "校验备份",
    dialogTitle: "校验最近一次备份",
    command: "ops verify",
    summary: "核对最近一次备份的 OSS 远端清单与 SHA256SUMS，不解冻、不下载大文件。",
    impacts: [
      "只读远端对象元数据，对主机资源影响很小。",
      "不一致对象数量会写回状态文件，刷新后在本页可见。",
      "失败会记录在最近活动并给出原因，可重放。",
      "提交会写入审计；同一时间只允许一个维护动作在队列中。",
    ],
    confirmLabel: "确认校验",
    auditNote: "该操作会写入管理审计（动作 admin.ops.action）。",
  },
  gc: {
    action: "gc",
    label: "清理旧版本",
    dialogTitle: "清理旧版本",
    command: "ops gc",
    summary: "按站点保留策略清理超出保留的静态版本，并清理临时产物。",
    impacts: [
      "current / previous 与回滚点永远保留；只删除超出保留策略的版本。",
      "清理不可撤销：执行前请确认没有依赖旧版本的排障或回滚需求。",
      "最终候选以主机 ops gc 的实际判断为准；确认弹窗中的清单由当前版本清单推算。",
      "提交会写入审计；同一时间只允许一个维护动作在队列中。",
    ],
    confirmLabel: "确认清理",
    auditNote: "该操作会写入管理审计（动作 admin.ops.action）。",
    danger: true,
  },
  "cert-renew": {
    action: "cert-renew",
    label: "证书续期",
    dialogTitle: "证书续期并部署",
    command: "ops cdn cert-renew",
    summary: "经 ACME 校验域名可达后续期 CDN 证书并部署，随后检查 HTTPS 生效。",
    impacts: [
      "ACME 校验需要域名经 CDN 回源可达；网络或 CDN 配置异常会失败。",
      "失败保留旧证书，站点继续使用旧证书提供服务。",
      "续期只更新 CDN 证书，不触发应用发布。",
      "提交会写入审计；同一时间只允许一个维护动作在队列中。",
    ],
    confirmLabel: "确认续期",
    auditNote: "该操作会写入管理审计（动作 admin.ops.action）。",
  },
};

/** 操作事件名词（活动行/结果条用；避免把按钮文案当成事件名）。 */
const OPS_ACTION_EVENT_NOUN: Readonly<Record<OpsActionKind, string>> = {
  backup: "备份",
  verify: "校验",
  gc: "旧版本清理",
  "cert-renew": "证书续期",
};

/** 操作文案（未知 action 原样展示，便于排查后端新增动作）。 */
export function opsActionLabel(action: OpsActionKind | string): string {
  return OPS_ACTION_SPECS[action as OpsActionKind]?.label ?? action;
}

/** 操作事件名词（活动/结果条使用）。 */
export function opsActionEventNoun(action: OpsActionKind | string): string {
  return OPS_ACTION_EVENT_NOUN[action as OpsActionKind] ?? opsActionLabel(action);
}

/** 操作事件标题：`备份完成` / `证书续期失败` / `备份执行中`。 */
export function opsActionEventTitle(action: OpsActionKind | string, status: OpsActionStatus): string {
  const noun = opsActionEventNoun(action);
  if (status === "succeeded") return `${noun}完成`;
  if (status === "failed") return `${noun}失败`;
  if (status === "running") return `${noun}执行中`;
  return `${noun}排队中`;
}

/* ------------------------------ 状态文案 ------------------------------ */

/** 一键操作状态中文名。 */
export function opsActionStatusLabel(status: OpsActionStatus): string {
  if (status === "queued") return "排队中";
  if (status === "running") return "执行中";
  if (status === "succeeded") return "已完成";
  return "失败";
}

/** 一键操作状态色调。 */
export function opsActionStatusTone(status: OpsActionStatus): AdminTone {
  if (status === "succeeded") return "ok";
  if (status === "failed") return "danger";
  return "warn";
}

/** 一键操作状态徽标类名。 */
export function opsActionStatusBadgeClass(status: OpsActionStatus): string {
  return toneBadgeClass(opsActionStatusTone(status));
}

/** 备份/校验/演练结果中文名。 */
export function opsResultStatusLabel(status: OpsResultStatus): string {
  if (status === "ok") return "成功";
  if (status === "failed") return "失败";
  return "未知";
}

/** 备份/校验/演练结果色调；未知是合法状态，按灰色展示。 */
export function opsResultStatusTone(status: OpsResultStatus): AdminTone {
  if (status === "ok") return "ok";
  if (status === "failed") return "danger";
  return "muted";
}

/** 备份/校验/演练结果徽标类名。 */
export function opsResultStatusBadgeClass(status: OpsResultStatus): string {
  return toneBadgeClass(opsResultStatusTone(status));
}

/** 证书状态中文名。 */
export function opsCertificateStatusLabel(status: OpsCertificateStatus): string {
  if (status === "ok") return "有效";
  if (status === "warning") return "即将到期";
  if (status === "failed") return "异常";
  if (status === "not-enabled") return "未启用 CDN";
  return "未知";
}

/** 部署结果中文名。 */
export function opsDeployResultLabel(result: OpsDeployResult): string {
  if (result === "success") return "成功";
  if (result === "failed") return "失败";
  return "未知";
}

/** 部署结果色调。 */
export function opsDeployResultTone(result: OpsDeployResult): AdminTone {
  if (result === "success") return "ok";
  if (result === "failed") return "danger";
  return "muted";
}
