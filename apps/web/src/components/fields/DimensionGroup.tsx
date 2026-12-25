/**
 * 共享尺寸组：长/宽/高（cm）三边同填或同空。
 *
 * 约束：尺寸在契约中允许 1 位小数，因此用 decimal 输入而非整数 stepper（整数控件会截断 cm 小数）；
 * 校验仍由调用方的 `sizeText` 规则统一负责，本组件只负责布局/可访问名与展示错误。
 * 三个输入各自使用 `.field-affix` 外壳并把 `cm` 放在框内后缀，不再有行尾共用单位。
 */
import styles from "./DimensionGroup.module.css";

/** 尺寸三边的原始输入串（长、宽、高，单位 cm，允许空串与 1 位小数）。 */
export interface DimensionValue {
  sizeText: [string, string, string];
}

/** 共享尺寸组的属性。 */
export interface DimensionGroupProps {
  /** 长/宽/高三边的原始输入串（允许空串，校验由调用方负责）。 */
  value: DimensionValue["sizeText"];
  /** 三边输入变化回调；每次只替换变化的那一边。 */
  onChange: (next: DimensionValue["sizeText"]) => void;
  /** 禁用三边输入；外壳同步进入禁用态。 */
  disabled?: boolean;
  /** 组级错误文案；展示在提示下方，并使三个外壳进入错误态。 */
  error?: string;
  /** 测试前缀；三个输入分别为 `${testIdPrefix}-0/1/2`。 */
  testIdPrefix?: string;
}

const LABELS = ["长", "宽", "高"] as const;

/**
 * 渲染长/宽/高三个等宽 decimal 输入，单位在各自框内。
 *
 * @param props 见 {@link DimensionGroupProps}。
 * @returns 三列输入、提示与可选错误文案；每次变化只替换一个维度。
 */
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
            <span
              className="field-affix"
              data-disabled={disabled ? "1" : "0"}
              data-invalid={error ? "1" : "0"}
            >
              <input
                className="field-affix__input"
                inputMode="decimal"
                aria-label={`尺寸${label}（cm）`}
                aria-invalid={error ? true : undefined}
                value={value[index] ?? ""}
                disabled={disabled}
                data-testid={`${testIdPrefix}-${index}`}
                onChange={(event) => {
                  const next = [...value] as DimensionValue["sizeText"];
                  next[index] = event.target.value;
                  onChange(next);
                }}
              />
              <span className="field-affix__suffix" aria-hidden="true">
                cm
              </span>
            </span>
          </label>
        ))}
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
