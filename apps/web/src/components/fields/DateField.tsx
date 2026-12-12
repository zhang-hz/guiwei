/**
 * DateField：共享日期输入（原生 date 控件 + 统一外壳 + 可清除）。
 *
 * 职责：
 * - 用 `input[type=date]` 承担日期选择与格式校验（`YYYY-MM-DD` 字符串契约），
 *   不自绘日历、不做自由文本解析；
 * - 与文本控件共用 `.field-affix` 外壳（44 高、焦点环、错误边框），并提供
 *   「日历」affordance 与「清除」动作（值非空时），空态可一眼看出未设置。
 *
 * 边界：
 * - 不负责标签、提示与错误文案：由 FormField 承担；本组件只接收 invalid 用于红边；
 * - 不校验业务日期范围（是否允许未来/过去由 feature 决定）；
 * - 不写页面间距：外壳宽度由 FormField 栅格决定。
 *
 * 依赖方向：components/fields → lib/icons + styles/fields.css（.field-affix）；
 * 不依赖 feature/页面。
 *
 * 关键不变量：
 * - 值域只允许空串或 `YYYY-MM-DD`；清除即回到空串（保存层把空串映射为 null）；
 * - 外壳高度恒为 --control-h（44），与同排文本控件顶边/底边对齐；
 * - 日历按钮与清除按钮命中区 ≥44，且都不改变输入值以外的东西。
 */
import { useId, useRef } from "react";

import { Icon } from "../../lib/icons";

import styles from "./DateField.module.css";

export interface DateFieldProps {
  /** 输入 id，与 FormField htmlFor 对应。 */
  id?: string;
  /** 当前值（`YYYY-MM-DD`；空串表示未设置）。 */
  value: string;
  /** 值变化（清除时为空串）。 */
  onChange: (value: string) => void;
  disabled?: boolean;
  invalid?: boolean;
  /** 可访问名称；FormField 的 label 通过 htmlFor 关联，这里作为兜底。 */
  ariaLabel?: string;
  /** 原生 min/max（`YYYY-MM-DD`）；留空表示不限制。 */
  min?: string;
  max?: string;
  /** 稳定选择器；作用于 input。 */
  testId?: string;
}

/**
 * 渲染日期字段外壳。
 *
 * @param props 见 {@link DateFieldProps}。
 * @returns `.field-affix` 外壳（input + 日历/清除动作）。
 */
export function DateField({
  id,
  value,
  onChange,
  disabled = false,
  invalid = false,
  ariaLabel = "日期",
  min,
  max,
  testId,
}: DateFieldProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const fallbackId = useId();
  const inputId = id ?? `date-${fallbackId}`;

  /** 优先打开原生选择器；不支持 showPicker 的浏览器退回聚焦+点击。 */
  const openPicker = () => {
    const input = inputRef.current;
    if (!input || disabled) return;
    const picker = input as HTMLInputElement & { showPicker?: () => void };
    try {
      if (typeof picker.showPicker === "function") {
        picker.showPicker();
        return;
      }
    } catch {
      // 部分浏览器在没有用户手势上下文时拒绝 showPicker，退回原生点击路径。
    }
    input.focus();
    input.click();
  };

  return (
    <span className={`field-affix ${styles.root}`} data-empty={value.length === 0 ? "1" : undefined}>
      <input
        ref={inputRef}
        id={inputId}
        type="date"
        className={`field-affix__input ${styles.input}`}
        value={value}
        min={min}
        max={max}
        disabled={disabled}
        aria-label={ariaLabel}
        aria-invalid={invalid || undefined}
        data-testid={testId}
        onChange={(event) => onChange(event.target.value)}
      />
      {value.length > 0 ? (
        <button
          type="button"
          className={styles.action}
          aria-label="清除日期"
          disabled={disabled}
          onClick={() => onChange("")}
        >
          <Icon name="close" size={15} strokeWidth={2} />
        </button>
      ) : (
        <button
          type="button"
          className={styles.action}
          aria-label="选择日期"
          disabled={disabled}
          onClick={openPicker}
        >
          <Icon name="calendar" size={17} strokeWidth={1.8} />
        </button>
      )}
    </span>
  );
}
