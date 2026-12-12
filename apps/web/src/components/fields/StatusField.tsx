/**
 * 共享状态字段：可写时下拉选择；不可写时只读展示。
 *
 * 约束：状态变更的二次确认由调用方状态机决定（`pendingStatus`/confirm 文案/回调），
 * 本组件只负责「下拉/只读」与可访问性；确认弹层保持在表单级（同一状态机、单一入口）。
 */
export interface StatusOption {
  value: string;
  label: string;
  disabled?: boolean;
}

export interface StatusFieldProps {
  id?: string;
  value: string;
  options: readonly StatusOption[];
  onChange?: (value: string) => void;
  editable: boolean;
  readOnlyLabel: string;
  disabled?: boolean;
  testIdPrefix?: string;
}

export function StatusField({
  id,
  value,
  options,
  onChange,
  editable,
  readOnlyLabel,
  disabled = false,
  testIdPrefix = "status-field",
}: StatusFieldProps) {
  if (!editable) {
    return (
      <input
        id={id}
        className="form-input"
        value={readOnlyLabel}
        readOnly
        disabled
        data-testid={`${testIdPrefix}-readonly`}
      />
    );
  }
  return (
    <select
      id={id}
      className="form-select"
      value={value}
      disabled={disabled}
      data-testid={testIdPrefix}
      onChange={(event) => onChange?.(event.target.value)}
    >
      {options.map((option) => (
        <option key={option.value} value={option.value} disabled={option.disabled}>
          {option.label}
        </option>
      ))}
    </select>
  );
}
