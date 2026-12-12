/**
 * 共享尺寸组：长/宽/高（cm）三边同填或同空。
 *
 * 约束：尺寸在契约中允许 1 位小数，因此用 decimal 输入而非整数 stepper（整数控件会截断 cm 小数）；
 * 校验仍由调用方的 `sizeText` 规则统一负责，本组件只负责布局/可访问名与展示错误。
 */
import styles from "./DimensionGroup.module.css";

export interface DimensionValue {
  sizeText: [string, string, string];
}

export interface DimensionGroupProps {
  value: DimensionValue["sizeText"];
  onChange: (next: DimensionValue["sizeText"]) => void;
  disabled?: boolean;
  error?: string;
  testIdPrefix?: string;
}

const LABELS = ["长", "宽", "高"] as const;

export function DimensionGroup({
  value,
  onChange,
  disabled = false,
  error,
  testIdPrefix = "dimension-group",
}: DimensionGroupProps) {
  return (
    <div className={styles.root} data-testid={testIdPrefix}>
      <div className={styles.row}>
        {LABELS.map((label, index) => (
          <label className={styles.item} key={label}>
            <span className={styles.label}>{label}</span>
            <input
              className="form-input"
              inputMode="decimal"
              aria-label={`尺寸${label}（cm）`}
              value={value[index] ?? ""}
              disabled={disabled}
              data-testid={`${testIdPrefix}-${index}`}
              onChange={(event) => {
                const next = [...value] as DimensionValue["sizeText"];
                next[index] = event.target.value;
                onChange(next);
              }}
            />
          </label>
        ))}
        <span className={styles.unit}>cm</span>
      </div>
      <p className={styles.hint}>长 × 宽 × 高；三边都填或都留空，单边不超过 1000 cm。</p>
      {error && (
        <p className="form-field__error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
