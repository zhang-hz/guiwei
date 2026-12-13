/**
 * 管理台「运维中心」一键操作确认弹窗。
 *
 * 职责：在真正提交 `POST /admin/ops/actions` 前，写清「执行什么命令、影响是什么、
 * 失败会怎样、是否写审计」；清理旧版本额外列出候选版本，证书续期展示域名与剩余天数。
 *
 * 边界：
 * - 只提交动作枚举 + 可选 replayOf，不接受参数输入（服务端 strictObject 会拒绝多余字段）；
 * - 默认焦点在「取消」；提交中禁用取消/确认，Esc 不关闭提交中的弹窗；
 * - 提交失败（尤其 409 同 action 排队中）在弹窗内展示可读原因，弹窗不自动关闭；
 * - 离线时禁用确认并解释原因。
 */
import { DesktopDialog } from "../../../components/desktop/Dialog";
import { Icon } from "../../../lib/icons";
import { Button } from "../../../components/ui";
import styles from "../../../components/screens/AdminOps.module.css";
import { formatDateTime } from "../../../features/admin/model";
import {
  OPS_ACTION_SPECS,
  opsCertificateStatusLabel,
  type OpsActionKind,
  type OpsCertificateSection,
  type OpsGcCandidate,
} from "./ops-model";

/** 弹窗属性。 */
export interface OpsActionDialogProps {
  /** 待确认的动作。 */
  action: OpsActionKind;
  /** 重放的原请求 UUID；null 表示新建操作。 */
  replayOf?: string | null;
  /** 浏览器是否在线（离线时提交必然失败，直接禁用确认）。 */
  online: boolean;
  /** 是否正在提交（POST 请求未返回）。 */
  pending: boolean;
  /** 提交失败的可读原因；null 表示无错误。 */
  errorText: string | null;
  /** 清理旧版本的候选版本（前端按保留策略推算，最终以主机为准）。 */
  gcCandidates?: readonly OpsGcCandidate[];
  /** 站点保留策略说明（清理旧版本弹窗用）。 */
  retentionText?: string | null;
  /** 证书上下文（证书续期弹窗用）。 */
  certificate?: OpsCertificateSection | null;
  onClose: () => void;
  onConfirm: () => void;
}

/** 一键操作二次确认。 */
export function OpsActionDialog({
  action,
  replayOf = null,
  online,
  pending,
  errorText,
  gcCandidates = [],
  retentionText = null,
  certificate = null,
  onClose,
  onConfirm,
}: OpsActionDialogProps) {
  const spec = OPS_ACTION_SPECS[action];
  const confirmDisabled = pending || !online;
  const confirmLabel =
    action === "gc" && gcCandidates.length > 0 ? `清理 ${String(gcCandidates.length)} 个版本` : spec.confirmLabel;
  return (
    <DesktopDialog
      open
      size="sm"
      title={spec.dialogTitle}
      subtitle="一键操作由主机 ops agent 串行执行，只允许固定白名单命令；提交与结果都会写入审计。"
      onClose={onClose}
      testId="admin-ops-action-dialog"
      footer={
        <>
          <Button
            variant="ghost"
            size="sm"
            onClick={onClose}
            disabled={pending}
            testId="admin-ops-dialog-cancel"
          >
            取消
          </Button>
          <Button
            variant={spec.danger ? "danger" : "primary"}
            size="sm"
            onClick={onConfirm}
            disabled={confirmDisabled}
            testId="admin-ops-dialog-confirm"
          >
            {pending ? "正在提交…" : confirmLabel}
          </Button>
        </>
      }
    >
      <div className="ocenter-dialog" data-testid="admin-ops-dialog-body">
        <p className="ocenter-dialog__command-label t-caption t-tertiary">将执行命令</p>
        <code
          className={`${styles.mono} adm-code-block ocenter-dialog__command`}
          data-testid="admin-ops-dialog-command"
        >
          {spec.command}
        </code>
        <p className={`adm-ops__hint ${styles.hint}`} data-testid="admin-ops-dialog-summary">
          {spec.summary}
        </p>

        {replayOf ? (
          <p className={`adm-ops__hint ${styles.hint}`} data-testid="admin-ops-dialog-replay">
            本次为重放：将以新请求再次执行，引用原失败请求{" "}
            <span className={styles.mono}>{replayOf.slice(0, 8)}…</span>；新请求独立入队、独立审计，原记录保留。
          </p>
        ) : null}

        {action === "gc" ? (
          <div
            className="ocenter-dialog__context adm-outline-box"
            data-testid="admin-ops-dialog-gc-candidates"
          >
            <p className="ocenter-dialog__context-title t-label">预计清理的版本</p>
            {gcCandidates.length > 0 ? (
              <ul className="ocenter-dialog__list t-caption t-secondary">
                {gcCandidates.map((candidate) => (
                  <li key={candidate.version}>
                    <span className={styles.mono}>{candidate.version}</span>
                    <span className={styles.mutedCell}>
                      {candidate.createdAt ? formatDateTime(candidate.createdAt) : "时间未知"}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className={`adm-ops__hint ${styles.hint}`}>无法从当前清单推算候选版本；主机执行时会按实际保留策略判断。</p>
            )}
            <p className={`adm-ops__hint ${styles.hint}`}>
              {retentionText ? `保留策略：${retentionText}。` : null}current / previous 与回滚点不会删除。
            </p>
          </div>
        ) : null}

        {action === "cert-renew" && certificate ? (
          <div className="ocenter-dialog__context adm-outline-box" data-testid="admin-ops-dialog-cert">
            <p className="ocenter-dialog__context-title t-label">证书上下文</p>
            <p className={`adm-ops__hint ${styles.hint}`}>
              域名 <span className={styles.mono}>{certificate.domain}</span> · 状态{" "}
              {opsCertificateStatusLabel(certificate.status)}
              {certificate.daysLeft !== null ? ` · 剩余 ${String(certificate.daysLeft)} 天` : ""}
            </p>
            <p className={`adm-ops__hint ${styles.hint}`}>续期只更新 CDN 证书，不触发应用发布；失败时保留旧证书。</p>
          </div>
        ) : null}

        <p className="ocenter-dialog__impacts-title t-caption t-tertiary" data-testid="admin-ops-dialog-impacts">
          影响与风险
        </p>
        <ul className="ocenter-dialog__list t-caption t-secondary">
          {spec.impacts.map((impact) => (
            <li key={impact}>{impact}</li>
          ))}
        </ul>
        <p className={`adm-ops__hint ${styles.hint}`}>{spec.auditNote}</p>

        {!online ? (
          <div className="state-banner" role="status" data-testid="admin-ops-dialog-offline">
            <Icon name="globe" size={14} strokeWidth={2} />
            <span className="state-banner__caption">
              当前离线：提交会失败，恢复网络后再执行一键操作。
            </span>
          </div>
        ) : null}
        {errorText ? (
          <div className="state-banner" role="alert" data-testid="admin-ops-dialog-error">
            <Icon name="bell" size={14} strokeWidth={2} />
            <span className="state-banner__caption">{errorText}</span>
          </div>
        ) : null}
      </div>
    </DesktopDialog>
  );
}
