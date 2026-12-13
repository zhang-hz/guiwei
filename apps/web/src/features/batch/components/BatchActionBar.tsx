/**
 * 批量操作底部条。
 *
 * 职责：呈现「已选 N 件」、主操作、可选次操作与取消；只负责展示，写操作由页面注入。
 * 约束：不渲染 0 选状态（由页面在无选择时不挂载），避免空操作条遮挡列表。
 */
import type { ReactNode } from "react";

import styles from "../../../components/screens/BatchSelection.module.css";
import "../batch.css";

export interface BatchSecondaryAction {
  label: string;
  onClick: () => void;
  /** 危险操作使用警示色（如回收站批量彻底删除）。 */
  danger?: boolean;
}

export function BatchActionBar({
  count,
  primaryLabel,
  onPrimary,
  primaryDisabled = false,
  secondary,
  onCancel,
  testIdPrefix,
}: {
  /** 已选数量。 */
  count: number;
  /** 主操作文案（如「归位到…」「恢复」）。 */
  primaryLabel: string;
  onPrimary: () => void;
  primaryDisabled?: boolean;
  secondary?: BatchSecondaryAction;
  onCancel?: () => void;
  /** testid 前缀（inbox/trash），保证跨页面选择器稳定。 */
  testIdPrefix: string;
}): ReactNode {
  if (count <= 0) return null;
  return (
    <div
      className="batch-action-bar"
      role="region"
      aria-label={`已选 ${count} 件`}
      data-testid={`${testIdPrefix}-selection-bar`}
    >
      <div className={`${styles.barCount} batch-action-bar__count`}>
        <span className="batch-action-bar__label">已选</span>
        <span className={styles.barNumber} data-testid={`${testIdPrefix}-selection-count`}>
          {count}
        </span>
        <span className="batch-action-bar__label">件</span>
      </div>
      <div className="batch-action-bar__actions">
        {secondary && (
          <button
            type="button"
            className={`${styles.barButton} batch-action-bar__button${secondary.danger ? ` ${styles.barButtonDanger}` : ""}`}
            onClick={secondary.onClick}
            data-testid={`${testIdPrefix}-batch-secondary`}
          >
            {secondary.label}
          </button>
        )}
        <button
          type="button"
          className={`${styles.barButton} batch-action-bar__button ${styles.barButtonPrimary}`}
          onClick={onPrimary}
          disabled={primaryDisabled}
          data-testid={`${testIdPrefix}-batch-primary`}
        >
          {primaryLabel}
        </button>
      </div>
      {onCancel && (
        <button
          type="button"
          className={`${styles.barCancel} batch-action-bar__cancel`}
          onClick={onCancel}
          aria-label="退出多选"
          data-testid={`${testIdPrefix}-selection-cancel`}
        >
          取消
        </button>
      )}
    </div>
  );
}
