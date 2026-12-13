/**
 * 批量结果面板。
 *
 * 职责：汇总成功 N / 失败 M / 改为待归位 K，逐项列出结果与失败原因，并提供失败项重试入口。
 * 约束：部分成功不回滚；面板只消费纯函数汇总结果，不自行重算业务状态。
 */
import type { ReactNode } from "react";

import { Icon } from "../../../lib/icons";
import { failedResults, summarizeBatch, type BatchItemResult } from "../model";
import styles from "../../../components/screens/BatchSelection.module.css";

const STATUS_LABELS: Readonly<Record<BatchItemResult["status"], string>> = {
  success: "成功",
  error: "失败",
  inbox: "改为待归位",
};

/** 单行状态对应的图标。 */
function statusIcon(status: BatchItemResult["status"]): Parameters<typeof Icon>[0]["name"] {
  if (status === "error") return "shield";
  if (status === "inbox") return "box";
  return "check";
}

export function BatchResultPanel({
  results,
  onRetry,
  onClose,
  retryLabel = "重试失败项",
  testIdPrefix,
}: {
  /** 逐项结果。 */
  results: readonly BatchItemResult[];
  /** 失败项重试；缺省时不渲染重试按钮。 */
  onRetry?: () => void;
  onClose: () => void;
  retryLabel?: string;
  /** testid 前缀（inbox/trash）。 */
  testIdPrefix: string;
}): ReactNode {
  if (results.length === 0) return null;
  const summary = summarizeBatch(results);
  const failures = failedResults(results);
  return (
    <section
      className={`${styles.resultRoot} batch-result`}
      role="status"
      aria-live="polite"
      data-testid={`${testIdPrefix}-batch-result`}
      data-total={summary.total}
      data-succeeded={summary.succeeded}
      data-failed={summary.failed}
      data-inbox={summary.movedToInbox}
    >
      <header className="batch-result__head">
        <span className={styles.resultTitle}>批量结果</span>
        <button
          type="button"
          className={`${styles.resultClose} batch-result__close`}
          onClick={onClose}
          aria-label="关闭批量结果"
          data-testid={`${testIdPrefix}-batch-result-close`}
        >
          <Icon name="close" size={14} strokeWidth={2.2} />
        </button>
      </header>

      <div className={`${styles.resultSummary} batch-result__summary`}>
        <span className={styles.resultStat} data-testid={`${testIdPrefix}-batch-result-success`}>
          成功 <strong>{summary.succeeded}</strong>
        </span>
        <span className={`${styles.resultStat} ${styles.resultStatFailed}`} data-testid={`${testIdPrefix}-batch-result-failed`}>
          失败 <strong>{summary.failed}</strong>
        </span>
        {summary.movedToInbox > 0 && (
          <span className={styles.resultStat} data-testid={`${testIdPrefix}-batch-result-inbox`}>
            改为待归位 <strong>{summary.movedToInbox}</strong>
          </span>
        )}
      </div>

      <ul className="batch-result__list">
        {results.map((result) => (
          <li
            key={result.id}
            className={`${styles.resultRow} batch-result__row batch-result__row--${result.status}`}
            data-testid={`${testIdPrefix}-batch-result-row-${result.id}`}
            data-status={result.status}
          >
            <span className={`${styles.resultRowIcon} batch-result__row-icon`} aria-hidden="true">
              <Icon name={statusIcon(result.status)} size={13} strokeWidth={2.2} />
            </span>
            <span className="batch-result__row-body">
              <span className={`${styles.resultRowName} batch-result__row-name`}>{result.name}</span>
              <span className={styles.resultRowStatus}>
                {STATUS_LABELS[result.status]}
                {result.message ? ` · ${result.message}` : ""}
              </span>
            </span>
          </li>
        ))}
      </ul>

      <div className="batch-result__actions">
        {onRetry && failures.length > 0 && (
          <button
            type="button"
            className="btn btn--primary btn--sm"
            onClick={onRetry}
            data-testid={`${testIdPrefix}-batch-result-retry`}
          >
            {retryLabel}（{failures.length}）
          </button>
        )}
        <button
          type="button"
          className="btn btn--ghost btn--sm"
          onClick={onClose}
          data-testid={`${testIdPrefix}-batch-result-done`}
        >
          完成
        </button>
      </div>
    </section>
  );
}
