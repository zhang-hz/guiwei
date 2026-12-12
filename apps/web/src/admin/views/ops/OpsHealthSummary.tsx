/**
 * 管理台「运维中心」M0 运行结论条：一个状态结论 + 支撑摘要 + 关注项 + 快照年龄/刷新。
 *
 * 职责：把 `opsHealthSummary` 的结论渲染成首屏第一块；关注项最多 3 条，更多走详情。
 *
 * 边界：不发起查询、不判断角色（只读说明由 `canOperate` 传入）；未知/过期/缺失按
 * 模型给出的语气展示，组件不自行改色；不做自动轮询（由视图负责）。
 */
import { Icon } from "../../../lib/icons";
import { Button, LinkButton } from "../../../components/ui";
import { formatDateTime } from "../../../features/admin/model";
import { toneBadgeClass } from "./model";
import { OPS_READONLY_NOTE, type OpsHealthSummary } from "./ops-center-model";
import type { OpsSnapshotState } from "./ops-model";
import type { AdminTone } from "./model";

/** 快照新鲜度的文字色调：新鲜/未知用弱化色，可能过期黄，已过期红。 */
const FRESHNESS_TONE: Readonly<Record<OpsSnapshotState, AdminTone>> = {
  fresh: "muted",
  stale: "warn",
  expired: "danger",
  unknown: "muted",
  "clock-skew": "warn",
};

/** 结论条属性。 */
export interface OpsHealthSummaryCardProps {
  summary: OpsHealthSummary;
  /** 状态生成时间（tooltip 绝对时间）。 */
  generatedAt: string;
  /** 是否正在刷新。 */
  loading: boolean;
  /** 是否具备 owner 权限（false 时展示一行只读说明）。 */
  canOperate: boolean;
  onRefresh: () => void;
  /** 关注项超过 3 条时打开「关注项」详情。 */
  onOpenIssues: () => void;
}

/** 结论条。 */
export function OpsHealthSummaryCard({
  summary,
  generatedAt,
  loading,
  canOperate,
  onRefresh,
  onOpenIssues,
}: OpsHealthSummaryCardProps) {
  const freshnessTestId = summary.freshness.state === "fresh" ? "admin-ops-health-freshness" : "admin-ops-stale";
  return (
    <section
      className="card ocenter-health adm-status-edge"
      data-tone={summary.tone}
      aria-live="polite"
      aria-label="运行结论"
      data-testid="admin-ops-health"
    >
      <div className="ocenter-health__headline">
        <span className="adm-status-dot" data-tone={summary.tone} aria-hidden="true" />
        <h2 className="ocenter-health__title t-title-2" data-testid="admin-ops-health-title">
          {summary.title}
        </h2>
        <span
          className="ocenter-health__freshness t-caption adm-tone-text"
          data-state={summary.freshness.state}
          data-tone={FRESHNESS_TONE[summary.freshness.state]}
          data-testid={freshnessTestId}
          title={generatedAt ? `快照生成于 ${formatDateTime(generatedAt)}` : "状态生成时间未知"}
        >
          <Icon name="clock" size={13} strokeWidth={2} />
          {summary.freshness.label}
        </span>
        <span className="ocenter-health__actions">
          <Button
            variant="ghost"
            size="sm"
            icon="history"
            loading={loading}
            loadingLabel="刷新中…"
            onClick={onRefresh}
            testId="admin-ops-center-refresh"
          >
            刷新
          </Button>
        </span>
      </div>

      <p className="ocenter-health__supporting t-footnote t-secondary" data-testid="admin-ops-health-supporting">
        {summary.supporting}
      </p>

      {summary.freshness.detail ? (
        <p
          className="ocenter-health__alert adm-tone-surface t-caption t-secondary"
          data-tone="warn"
          role="status"
          data-testid="admin-ops-health-freshness-note"
        >
          <Icon name="bell" size={14} strokeWidth={2} />
          {summary.freshness.detail}
        </p>
      ) : null}

      {summary.issues.length > 0 ? (
        <ul className="ocenter-health__issues" data-testid="admin-ops-issues">
          {summary.issues.map((issue) => (
            <li
              className="ocenter-health__issue t-caption t-secondary"
              key={issue.id}
              data-testid={`admin-ops-issue-${issue.id}`}
            >
              <Icon name="bell" size={14} strokeWidth={2} />
              <span className={toneBadgeClass(issue.tone)}>{issue.source}</span>
              <span className="ocenter-health__issue-text">{issue.message}</span>
              {issue.hint ? <span className="ocenter-health__issue-hint t-tertiary">{issue.hint}</span> : null}
            </li>
          ))}
          {summary.hiddenIssueCount > 0 ? (
            <li className="ocenter-health__issue-more">
              <LinkButton tone="neutral" iconRight="chevronRight" onClick={onOpenIssues} testId="admin-ops-issues-more">
                还有 {summary.hiddenIssueCount} 项
              </LinkButton>
            </li>
          ) : null}
        </ul>
      ) : null}

      {!canOperate ? (
        <p className="ocenter-health__readonly t-caption adm-tone-text" data-tone="muted" data-testid="admin-ops-readonly">
          <Icon name="lock" size={13} strokeWidth={2} />
          {OPS_READONLY_NOTE}
        </p>
      ) : null}
    </section>
  );
}
