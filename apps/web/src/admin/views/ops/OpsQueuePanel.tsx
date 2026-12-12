/**
 * 管理台「运维中心」操作队列：排队/运行中的一键操作明细（跨会话可见）。
 *
 * 职责：展示服务端 `actions.running[]` 的 requestId、动作、状态、排队/执行耗时与请求者，
 * 让「同一时间只允许一个动作」在 UI 上可见可解释；每条可打开操作详情。
 *
 * 边界：
 * - 只读：取消已排队动作需要宿主控制面协议（agent 支持 cancel），当前未实现，界面如实说明
 *   “不支持取消、等待执行或过期”，不伪造取消按钮；
 * - 数据来自状态快照（30 秒轮询），不是本地提交记录；终态由结果条/活动流呈现。
 */
import { Icon } from "../../../lib/icons";
import { Button, LinkButton } from "../../../components/ui";
import { formatDateTime } from "../../../features/admin/model";
import { toneBadgeClass } from "./model";
import { opsQueueRows, opsServerBusy } from "./ops-activity-model";
import type { OpsActionsSection } from "./ops-contract";
import styles from "../../../components/screens/AdminOps.module.css";

/** 操作队列面板属性。 */
export interface OpsQueuePanelProps {
  actions: OpsActionsSection | null;
  canOperate: boolean;
  nowMs: number;
  onOpenDetail: (requestId: string) => void;
  /** 「不支持取消」的说明展开状态由父层控制（保持页面单一折叠源）。 */
  onExplainCancelUnsupported: () => void;
}

/** 操作队列面板（无排队/运行中记录时不渲染）。 */
export function OpsQueuePanel({
  actions,
  canOperate,
  nowMs,
  onOpenDetail,
  onExplainCancelUnsupported,
}: OpsQueuePanelProps) {
  const rows = opsQueueRows(actions, nowMs);
  if (rows.length === 0) return null;
  const busy = opsServerBusy(actions);
  return (
    <section
      className="card ocenter-queue"
      aria-label="操作队列"
      data-testid="admin-ops-queue"
      data-busy={busy ? "1" : "0"}
    >
      <header className="ocenter-queue__head">
        <h2 className="t-title-3">
          <Icon name="clock" size={16} strokeWidth={2} />
          操作队列
          <span className={toneBadgeClass(busy ? "warn" : "muted")} data-testid="admin-ops-queue-count">
            {rows.length} 项
          </span>
        </h2>
        <p className={`adm-ops__hint ${styles.hint}`}>
          同一时间只允许一个一键操作：以下请求执行完成前，页面不提供新的动作入口。
        </p>
      </header>
      <ul className="ocenter-queue__list">
        {rows.map((row) => (
          <li key={row.requestId} className="ocenter-queue__item" data-testid={`admin-ops-queue-${row.requestId}`}>
            <span className="ocenter-queue__main">
              <span className={toneBadgeClass(row.tone)}>{row.statusLabel}</span>
              <b>{row.actionLabel}</b>
              <span className={`adm-ops__hint ${styles.hint}`}>
                {row.elapsed}
                {row.requestedBy ? ` · 请求者 ${row.requestedBy}` : ""}
              </span>
            </span>
            <span className="ocenter-queue__meta">
              <span className={`adm-ops__hint ${styles.hint}`} title={row.requestedAt}>
                提交于 {formatDateTime(row.requestedAt)}
              </span>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => onOpenDetail(row.requestId)}
                testId={`admin-ops-queue-detail-${row.requestId}`}
              >
                详情
              </Button>
            </span>
          </li>
        ))}
      </ul>
      <p className={`adm-ops__hint ${styles.hint}`} data-testid="admin-ops-queue-cancel-boundary">
        <Icon name="lock" size={13} strokeWidth={2} />
        排队中的一键动作暂不支持在管理台取消（需要宿主控制面支持撤销协议）；可等待执行或超时过期。
        {canOperate ? (
          <LinkButton
            tone="neutral"
            onClick={onExplainCancelUnsupported}
            testId="admin-ops-queue-cancel-help"
          >
            查看说明
          </LinkButton>
        ) : null}
      </p>
    </section>
  );
}
