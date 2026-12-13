/**
 * 共享规格行编辑器：表头（名称/值/操作）+ 可增删行，最多 20 行。
 *
 * 约束：删除按钮命中区 ≥44pt；空行允许存在（由调用方校验拦截提交）；不在此处推导业务默认值。
 */
import { Icon } from "../../lib/icons";

import styles from "./SpecRows.module.css";

export interface SpecRowValue {
  label: string;
  value: string;
}

export interface SpecRowsProps {
  rows: readonly SpecRowValue[];
  onChange: (next: SpecRowValue[]) => void;
  onAdd: () => void;
  onRemove: (index: number) => void;
  disabled?: boolean;
  maxRows?: number;
  error?: string;
  testIdPrefix?: string;
  /** 行级 testid（兼容既有 add-spec-<index> 契约）。 */
  rowTestId?: (index: number) => string;
  /** 行级错误（名称/值任一非法时展示）。 */
  rowError?: (index: number) => string | undefined;
}

export function SpecRows({
  rows,
  onChange,
  onAdd,
  onRemove,
  disabled = false,
  maxRows = 20,
  error,
  testIdPrefix = "spec-rows",
  rowTestId,
  rowError,
}: SpecRowsProps) {
  return (
    <div className={styles.root} data-testid={testIdPrefix}>
      <div className={styles.head} aria-hidden="true">
        <span>名称</span>
        <span>值</span>
        <span>操作</span>
      </div>
      {rows.length === 0 && <p className={styles.empty}>暂无规格；可添加容量、成分等信息。</p>}
      {rows.map((row, index) => (
        <div
          className={styles.row}
          key={`spec-${index}`}
          data-testid={rowTestId?.(index) ?? `${testIdPrefix}-row-${index}`}
        >
          <input
            className="form-input"
            value={row.label}
            maxLength={40}
            aria-label={`规格名称 ${index + 1}`}
            placeholder="规格名称"
            disabled={disabled}
            data-testid={`${testIdPrefix}-label-${index}`}
            onChange={(event) => {
              const next = rows.map((entry, position) =>
                position === index ? { ...entry, label: event.target.value } : entry,
              );
              onChange(next);
            }}
          />
          <input
            className="form-input"
            value={row.value}
            maxLength={200}
            aria-label={`规格值 ${index + 1}`}
            placeholder="规格值"
            disabled={disabled}
            data-testid={`${testIdPrefix}-value-${index}`}
            onChange={(event) => {
              const next = rows.map((entry, position) =>
                position === index ? { ...entry, value: event.target.value } : entry,
              );
              onChange(next);
            }}
          />
          {rowError?.(index) && (
            <span role="alert">
              {rowError(index)}
            </span>
          )}
          <button
            type="button"
            className={styles.remove}
            aria-label={`删除规格 ${index + 1}`}
            disabled={disabled}
            data-testid={`${testIdPrefix}-remove-${index}`}
            onClick={() => onRemove(index)}
          >
            <Icon name="close" size={13} strokeWidth={2.2} />
          </button>
        </div>
      ))}
      <button
        type="button"
        className="btn btn--ghost btn--sm"
        disabled={disabled || rows.length >= maxRows}
        data-testid={`${testIdPrefix}-add`}
        onClick={onAdd}
      >
        <Icon name="plus" size={13} strokeWidth={2.2} />
        添加规格
      </button>
      {error && (
        <p className="form-field__error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
