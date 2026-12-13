/**
 * 管理台「运维中心」M5 主机出口：分组的主机命令交接区（默认折叠）。
 *
 * 职责：按任务分组（诊断/维护/发布/回滚/备份/恢复/演练/证书/CDN/账号恢复/清理）交接命令：
 * 每条给命令、用途、何时用、执行位置、风险级别、手册链接与复制；能代入的参数（发布 tag、
 * 备份 id、站点版本）按当前状态代入，代入不了的参数明确标注“需外部确认”。
 *
 * 边界：
 * - 只复制、不执行；不提供参数输入或“全部复制”，管理台不承诺变更结果；
 * - 命令与 `ops` 命令面/运行手册一致；`--env production` 为默认，开发环境在说明中提示改 `dev`；
 * - 危险操作必须显示警示与手册入口，复制按钮不改变任何主机状态。
 */
import { useMemo, useState } from "react";
import type { AdminOpsStatus } from "@guiwei/shared";

import { Badge } from "../../../components/layout";
import { Icon } from "../../../lib/icons";
import { Button, LinkButton } from "../../../components/ui";
import styles from "../../../components/screens/AdminOps.module.css";
import { adminToast } from "../../app/admin-runtime";
import { copyOpsText } from "./ops-clipboard";
import {
  OPS_CLI_NOTE,
  OPS_COPY_FAILURE,
  OPS_COPY_SUCCESS,
  opsCliGroups,
  type OpsCliCommand,
  type OpsCliGroupId,
  type OpsCliRisk,
} from "./ops-model";

/** 单条命令的复制状态。 */
type CopyState = { id: string; ok: boolean } | null;

/** 风险徽标。 */
const RISK_LABEL: Readonly<Record<OpsCliRisk, string>> = {
  read: "只读",
  change: "变更",
  dangerous: "危险",
};

/** 风险徽标色调。 */
function riskTone(risk: OpsCliRisk): "success" | "warning" | "danger" {
  if (risk === "read") return "success";
  if (risk === "change") return "warning";
  return "danger";
}

/** 命令交接区属性。 */
export interface OpsCliReferenceProps {
  /** 当前运维状态（用于把 tag / backup-id / site-version 代入命令）；缺失时仍给诊断命令。 */
  status: AdminOpsStatus | null;
  /** 初始展开（测试/深链需要时使用；默认折叠）。 */
  defaultOpen?: boolean;
  /**
   * 上下文中要聚焦的分组：从备份失败/演练失败/发布失败等入口打开时定位到对应命令组。
   * 与 defaultOpen 一起使用时直接展开目标分组。
   */
  focusGroup?: OpsCliGroupId | null;
}

/** 单条命令行。 */
function CliCommandItem({
  command,
  copyState,
  onCopy,
}: {
  command: OpsCliCommand;
  copyState: CopyState;
  onCopy: (command: OpsCliCommand) => void;
}) {
  const copied = copyState?.id === command.id ? copyState : null;
  return (
    <li className="ocenter-cli__item adm-outline-box" data-testid={`admin-ops-cli-item-${command.id}`}>
      <div className="ocenter-cli__command-row">
        <Badge tone={riskTone(command.risk)}>{RISK_LABEL[command.risk]}</Badge>
        <code className={`${styles.mono} ocenter-cli__command`}>{command.command}</code>
        <Button
          variant={command.risk === "dangerous" ? "ghost" : "ghost"}
          size="sm"
          onClick={() => onCopy(command)}
          testId={`admin-ops-cli-copy-${command.id}`}
          ariaLabel={`复制命令（不执行）：${command.label}`}
        >
          复制
        </Button>
        {copied ? (
          <span
            className="ocenter-cli__copy-state t-caption adm-tone-text"
            data-tone={copied.ok ? "ok" : "danger"}
            role="status"
            data-testid={`admin-ops-cli-copy-state-${command.id}`}
          >
            {copied.ok ? OPS_COPY_SUCCESS : OPS_COPY_FAILURE}
          </span>
        ) : null}
      </div>
      <p className="ocenter-cli__purpose t-caption t-secondary">
        <b>{command.label}</b>：{command.purpose}
        {command.resolved ? <Badge tone="muted">参数已按当前状态代入</Badge> : null}
      </p>
      <p className="ocenter-cli__when t-caption t-tertiary">何时使用：{command.when}</p>
      <p className="ocenter-cli__when t-caption t-tertiary">
        执行位置：{command.where}
        <a
          className="btn btn--link tap-target"
          data-tone="neutral"
          href={command.docsHref}
          target="_blank"
          rel="noreferrer"
        >
          {command.docsLabel}
          <Icon name="external" size={14} strokeWidth={2} />
        </a>
      </p>
      {command.paramNote ? (
        <p className="ocenter-cli__when t-caption t-tertiary" data-testid={`admin-ops-cli-param-${command.id}`}>
          {command.paramNote}
        </p>
      ) : null}
      {command.warning ? (
        <p className="ocenter-cli__warning t-caption text-danger" role="note">
          <Icon name="bell" size={14} strokeWidth={2} />
          {command.warning}
        </p>
      ) : null}
    </li>
  );
}

/** 主机命令交接区。 */
export function OpsCliReference({ status, defaultOpen = false, focusGroup = null }: OpsCliReferenceProps) {
  const [open, setOpen] = useState(defaultOpen);
  const [copyState, setCopyState] = useState<CopyState>(null);
  const [activeGroup, setActiveGroup] = useState<OpsCliGroupId>(focusGroup ?? "diagnose");
  // 关键事实变化时重建命令列表；参数代入依赖状态快照。
  const groups = useMemo(() => opsCliGroups(status), [status]);
  const commandCount = groups.reduce((count, group) => count + group.commands.length, 0);
  const currentGroup =
    groups.find((group) => group.id === activeGroup) ?? groups[0];

  const copy = (command: OpsCliCommand) => {
    void copyOpsText(command.command).then((ok) => {
      setCopyState({ id: command.id, ok });
      if (ok) adminToast.success(OPS_COPY_SUCCESS, "命令已复制（未执行），请到 .51 受控跳板终端执行。");
      else adminToast.error("复制失败", "请手动选中命令文本后复制。");
    });
  };

  const expand = (group: OpsCliGroupId | null) => {
    if (group) setActiveGroup(group);
    setOpen(true);
  };

  return (
    <section className="card ocenter-cli" aria-label="主机变更交接" data-testid="admin-ops-cli">
      <button
        type="button"
        className="ocenter-cli__toggle adm-row-button tap-target adm-hover-surface t-label"
        aria-expanded={open}
        aria-controls="admin-ops-cli-body"
        onClick={() => setOpen((value) => !value)}
        data-testid="admin-ops-cli-toggle"
      >
        <Icon name="lock" size={16} strokeWidth={1.9} />
        <span className="ocenter-cli__title adm-strong">主机命令交接（部署/回滚/恢复/演练/诊断）</span>
        <Badge tone="muted">{groups.length} 组 · {commandCount} 条命令 · 仅复制不执行</Badge>
        <span className="ocenter-cli__spacer" />
        <Icon name={open ? "chevronUp" : "chevronDown"} size={16} strokeWidth={2.2} />
      </button>
      {open ? (
        <div className="ocenter-cli__body" id="admin-ops-cli-body" data-testid="admin-ops-cli-body">
          <p className="ocenter-cli__note adm-tone-surface t-caption t-secondary" data-tone="warn">
            {OPS_CLI_NOTE}
          </p>

          <div className="ocenter-cli__groups" role="tablist" aria-label="命令分组">
            {groups.map((group) => (
              <button
                key={group.id}
                type="button"
                role="tab"
                aria-selected={group.id === currentGroup?.id}
                className="btn btn--chip tap-target"
                data-tone={group.id === currentGroup?.id ? "accent" : "neutral"}
                data-active={group.id === currentGroup?.id ? "1" : "0"}
                onClick={() => setActiveGroup(group.id)}
                data-testid={`admin-ops-cli-group-${group.id}`}
              >
                {group.label}
              </button>
            ))}
          </div>

          {currentGroup ? (
            <div
              className="ocenter-cli__group"
              data-testid={`admin-ops-cli-panel-${currentGroup.id}`}
              role="tabpanel"
              aria-label={currentGroup.label}
            >
              <p className="ocenter-cli__when t-caption t-tertiary">{currentGroup.description}</p>
              <ul className="ocenter-cli__list">
                {currentGroup.commands.map((command) => (
                  <CliCommandItem
                    key={command.id}
                    command={command}
                    copyState={copyState}
                    onCopy={copy}
                  />
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      ) : (
        <div className="ocenter-cli__collapsed-hint t-caption t-tertiary">
          <span>
            管理台不提供部署、回滚、恢复、演练、维护或账号恢复入口；展开查看按任务分组的命令
            {status ? "（当前版本的 tag/备份点已自动代入）" : ""}。
          </span>
          <span className="ocenter-cli__collapsed-actions">
            <LinkButton
              tone="accent"
              iconRight="chevronDown"
              onClick={() => expand("diagnose")}
              testId="admin-ops-cli-expand"
            >
              展开交接
            </LinkButton>
            <LinkButton
              tone="neutral"
              iconRight="chevronRight"
              onClick={() => expand("restore")}
              testId="admin-ops-cli-expand-restore"
            >
              恢复命令
            </LinkButton>
          </span>
        </div>
      )}
    </section>
  );
}
