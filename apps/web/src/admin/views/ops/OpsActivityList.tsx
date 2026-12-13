/**
 * 管理台「运维中心」M4 最近活动：主机操作队列的人话事件流（最多 5 行）。
 *
 * 职责：回答「我刚才的操作结果」与「最近发生了什么」；每行一个人话标题、
 * 相对时间与耗时，失败行提供重放，唯一动作是打开详情。
 *
 * 边界：只展示主机操作队列（备份/校验/清理/续期）；应用审计/后台任务/存储
 * 只给链接，不做假合并；不展示原始 CLI 输出作为标题（原始消息在详情）。
 */
import { Link } from "react-router-dom";

import { Icon } from "../../../lib/icons";
import { LinkButton } from "../../../components/ui";
import { toneBadgeClass } from "./model";
import type { OpsActionsSection, OpsActivityRow, OpsActionKind } from "./ops-model";

/** 最近活动属性。 */
export interface OpsActivityListProps {
  /** 操作队列区块；null 表示不可读。 */
  actions: OpsActionsSection | null;
  rows: readonly OpsActivityRow[];
  /** 刚提交并终态的操作 id（高亮 2 秒，不自动滚动）。 */
  highlightRequestId?: string | null;
  /** 当前角色是否可重放（owner）。 */
  canOperate: boolean;
  /** 是否有动作在排队/执行中（重放禁用并解释）。 */
  busy: boolean;
  onOpenDetail: (requestId: string) => void;
  onReplay: (action: OpsActionKind, requestId: string) => void;
}

/** 事件流底部关联入口。 */
function ActivityLinks() {
  return (
    <div className="ocenter-activity__links adm-divider-top">
      <Link
        className="btn btn--link tap-target"
        data-tone="neutral"
        to="/admin/ops/audit?action=admin.ops.action"
        data-testid="admin-ops-link-audit"
      >
        查看运维操作审计
        <Icon name="chevronRight" size={15} strokeWidth={2.2} />
      </Link>
      <Link className="btn btn--link tap-target" data-tone="neutral" to="/admin/ops/jobs" data-testid="admin-ops-link-jobs">
        后台任务
        <Icon name="chevronRight" size={15} strokeWidth={2.2} />
      </Link>
      <Link className="btn btn--link tap-target" data-tone="neutral" to="/admin/ops/storage" data-testid="admin-ops-link-storage">
        存储用量
        <Icon name="chevronRight" size={15} strokeWidth={2.2} />
      </Link>
    </div>
  );
}

/** 最近活动事件流。 */
export function OpsActivityList({
  actions,
  rows,
  highlightRequestId = null,
  canOperate,
  busy,
  onOpenDetail,
  onReplay,
}: OpsActivityListProps) {
  const pending = actions?.pending ?? 0;
  const running = actions?.running?.filter((row) => row.status === "running").length ?? 0;
  const statusText =
    actions === null
      ? "操作队列不可读"
      : running > 0
        ? `执行中 ${String(running)} · 待执行 ${String(pending)}`
        : `待执行 ${String(pending)}`;
  return (
    <section className="card ocenter-activity" aria-label="最近活动" data-testid="admin-ops-recent">
      <header className="ocenter-activity__head">
        <div className="ocenter-activity__heading">
          <span className="ocenter-card__icon adm-tone-text" data-tone="muted" aria-hidden="true">
            <Icon name="clock" size={16} strokeWidth={1.9} />
          </span>
          <h2 className="t-title-3">最近活动</h2>
        </div>
        <span
          className={toneBadgeClass(actions === null ? "muted" : pending > 0 ? "warn" : "muted")}
          data-testid="admin-ops-pending"
        >
          {statusText}
        </span>
      </header>

      {actions === null ? (
        <p className="ocenter-card__unavailable t-caption t-secondary" data-testid="admin-ops-recent-unavailable">
          <Icon name="bell" size={14} strokeWidth={2} />
          操作队列不可读：无法确认最近操作与排队状态。请检查控制代理与队列权限。
        </p>
      ) : rows.length === 0 ? (
        <p className="ocenter-activity__empty t-caption t-tertiary" data-testid="admin-ops-recent-empty">
          还没有主机操作记录；备份、校验、清理与证书续期等操作会出现在这里。
        </p>
      ) : (
        <ul className="ocenter-activity__list" data-testid="admin-ops-activity">
          {rows.map((row) => (
            <li
              className={`ocenter-activity__item adm-divider-top${
                row.requestId === highlightRequestId ? " adm-row-flash" : ""
              }`}
              key={row.requestId}
              data-new={row.requestId === highlightRequestId ? "1" : undefined}
            >
              <span className="ocenter-activity__icon adm-tone-text" data-tone={row.tone}>
                <Icon
                  name={row.status === "failed" ? "bell" : row.status === "succeeded" ? "check" : "clock"}
                  size={15}
                  strokeWidth={2}
                />
              </span>
              <button
                type="button"
                className="ocenter-activity__open adm-row-button tap-target t-label"
                onClick={() => onOpenDetail(row.requestId)}
                data-testid={`admin-ops-activity-row-${row.requestId}`}
              >
                <span className="ocenter-activity__title adm-strong">{row.title}</span>
                <span className="ocenter-activity__meta t-caption t-tertiary adm-tabular" title={row.absolute}>
                  {row.relative}
                </span>
                {row.duration ? (
                  <span className="ocenter-activity__meta ocenter-activity__duration t-caption t-tertiary adm-tabular">
                    用时 {row.duration}
                  </span>
                ) : null}
                <span className={toneBadgeClass(row.tone === "ok" ? "ok" : row.tone)}>{row.statusLabel}</span>
              </button>
              {row.replayable && canOperate ? (
                <LinkButton
                  tone="danger"
                  disabled={busy}
                  onClick={() => onReplay(row.action, row.requestId)}
                  testId={`admin-ops-recent-replay-${row.requestId}`}
                  ariaLabel="重放失败操作"
                >
                  重放
                </LinkButton>
              ) : null}
              <LinkButton
                tone="neutral"
                iconRight="chevronRight"
                onClick={() => onOpenDetail(row.requestId)}
                testId={`admin-ops-activity-detail-${row.requestId}`}
                ariaLabel="操作详情"
              >
                详情
              </LinkButton>
            </li>
          ))}
        </ul>
      )}
      <p className="ocenter-activity__boundary t-caption t-tertiary">
        主机操作结果来自控制代理状态快照（不是应用审计）：应用审计只记录提交动作，完整结果以本区与详情为准。
      </p>
      <ActivityLinks />
    </section>
  );
}
