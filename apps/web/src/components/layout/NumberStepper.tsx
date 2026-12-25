/**
 * NumberStepper：受控整数控件（− / 数值 / +）。
 *
 * 约束：
 * - 只提交 [min, max] 内的整数；键入超界值即时收敛到边界，非数字字符被丢弃，
 *   因此调用方的草稿永远处于合法区间，不会出现「先输错、提交时才发现」；
 * - 受控：显示值始终来自 `value`，本地只保存编辑中的数字串，失焦后回落到受控值；
 * - −/+ 按钮与输入框命中区均为 44pt（--control-h / --touch-target），字号统一 --t-control。
 * - `appearance` 只改变可输入外观，不改变约束与受控语义：默认 `stepper` 保留 −/+ 按钮；
 *   `field` 隐藏按钮，只渲染一个直接输入的数字框；默认 stepper 的数值在中间输入区居中，
 *   field 的输入占满整框，数值以整框中心居中，单位后缀绝对定位在框内右侧且不拦截点击。
 * - `unit` 是输入框内的只读后缀（默认 stepper 与 field 外观都落在控件 root 内）；
 *   单位节点对读屏隐藏，单位通过输入框的 `aria-valuetext` 播报。
 */
import { useState, type KeyboardEvent } from "react";

import { Icon } from "../../lib/icons";
import { clampStepperValue } from "./controls-math";

import styles from "./NumberStepper.module.css";

/** 共享整数步进/直接输入控件的属性。 */
export interface NumberStepperProps {
  /** 输入框 id，与 FormField 的 htmlFor 对应。 */
  id?: string;
  value: number;
  min: number;
  max: number;
  /** 整数步长（缺省 1）。 */
  step?: number;
  /** 可访问名称（组、输入框与增减按钮共用前缀）。 */
  label: string;
  /**
   * 单位后缀（天/次/件位）：视觉上显示在输入框内，同时用于 `aria-valuetext`。
   * 缺省时不渲染单位节点。
   */
  unit?: string;
  /** 说明/错误的元素 id：输入框与组通过 `aria-describedby` 关联。 */
  describedBy?: string;
  /**
   * 外观：`stepper`（默认，− / 数值 / +）、`field`（表单字段高度，直接输入）。
   * 默认 stepper 的数值在中间输入区居中；field 的输入占满整框，数值以整框中心居中，
   * 单位后缀绝对定位在框内右侧且不拦截点击；共用 min/max、aria 与键盘约束。
   */
  appearance?: "stepper" | "field";
  disabled?: boolean;
  invalid?: boolean;
  /** 稳定选择器；按钮派生出 `${testId}-decrement` / `${testId}-increment`。 */
  testId?: string;
  onChange: (value: number) => void;
}

/**
 * 渲染受控整数控件。
 *
 * @param props 见 {@link NumberStepperProps}。
 * @returns 组容器；默认外观为 − / 数值 / + 三段，field 外观为单个直接输入框。
 */
export function NumberStepper({
  id,
  value,
  min,
  max,
  step = 1,
  label,
  unit,
  describedBy,
  appearance = "stepper",
  disabled = false,
  invalid = false,
  testId,
  onChange,
}: NumberStepperProps) {
  const [text, setText] = useState(() => String(value));
  const [syncedValue, setSyncedValue] = useState(value);

  // 外部权威值（初始化、重新加载、他人保存）变化时同步编辑串。
  // 在渲染期调整状态而不是放进 effect：避免多一帧旧值，也不触发级联渲染。
  if (value !== syncedValue) {
    setSyncedValue(value);
    setText(String(value));
  }

  const commit = (next: number) => {
    const clamped = clampStepperValue(next, min, max, step);
    setText(String(clamped));
    if (clamped !== value) onChange(clamped);
  };

  const handleTextChange = (raw: string) => {
    // 只接受数字；超出边界立即收敛，避免把非法值留在 DOM 里等着提交。
    const digits = raw.replace(/[^\d]/gu, "");
    if (digits.length === 0) {
      setText("");
      return;
    }
    // 键入路径只做区间收敛、不套步长：否则逐字符输入会被「吸附」到网格上而无法输入。
    const parsed = Number(digits);
    const clamped = Math.min(max, Math.max(min, parsed));
    setText(String(clamped));
    if (clamped !== value) onChange(clamped);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowUp") commit(value + step);
    else if (event.key === "ArrowDown") commit(value - step);
    else if (event.key === "Home") commit(min);
    else if (event.key === "End") commit(max);
    else return;
    event.preventDefault();
  };

  const unitSuffix =
    unit === undefined ? null : (
      <span className="field-affix__suffix" aria-hidden="true">
        {unit}
      </span>
    );

  const input = (
    <input
      id={id}
      className={styles.input}
      type="text"
      inputMode="numeric"
      pattern="[0-9]*"
      autoComplete="off"
      role="spinbutton"
      aria-label={label}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={value}
      aria-valuetext={unit === undefined ? undefined : `${value} ${unit}`}
      aria-describedby={describedBy}
      aria-invalid={invalid || undefined}
      disabled={disabled}
      value={text}
      onChange={(event) => handleTextChange(event.target.value)}
      onKeyDown={handleKeyDown}
      onBlur={() => setText(String(value))}
    />
  );

  return (
    <div
      className={styles.root}
      role="group"
      aria-label={label}
      aria-describedby={describedBy}
      data-disabled={disabled ? "1" : "0"}
      data-invalid={invalid ? "1" : "0"}
      data-appearance={appearance}
      data-testid={testId}
    >
      {appearance === "stepper" && (
        <button
          type="button"
          className={styles.button}
          aria-label={`减少${label}`}
          disabled={disabled || value <= min}
          data-testid={testId ? `${testId}-decrement` : undefined}
          onClick={() => commit(value - step)}
        >
          <Icon name="minus" size={15} strokeWidth={2.2} />
        </button>
      )}
      {appearance === "stepper" ? (
        unitSuffix === null ? (
          input
        ) : (
          <span className={styles.value}>
            {input}
            {unitSuffix}
          </span>
        )
      ) : (
        <>
          {input}
          {unitSuffix}
        </>
      )}
      {appearance === "stepper" && (
        <button
          type="button"
          className={styles.button}
          aria-label={`增加${label}`}
          disabled={disabled || value >= max}
          data-testid={testId ? `${testId}-increment` : undefined}
          onClick={() => commit(value + step)}
        >
          <Icon name="plus" size={15} strokeWidth={2.2} />
        </button>
      )}
    </div>
  );
}
