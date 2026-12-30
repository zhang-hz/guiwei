/**
 * NumberStepper：受控整数控件（− / 数值 / +）。
 *
 * 约束：
 * - 聚焦/键入期间保留本地草稿，允许暂时为空、仅负号（min<0）和越界值；
 *   键入不改写草稿，也不以受控值覆盖输入；
 * - 草稿是 [min, max] 内整数时实时上报（键入路径不吸附 step）；空串、越界与非数字
 *   只更新草稿，等待失焦或 Enter 再提交；
 * - 失焦/Enter 提交：空串回落当前受控值；有限整数按 [min, max] 收敛并回显；
 *   非法字符在键入时丢弃；负号仅在 min<0 时允许；只接受整数；
 * - −/+ 按钮与 ↑/↓、Home/End 仍按 step 网格与边界提交；外部 `value` 变化
 *   （表单重置、他人保存、切换选中）只在非编辑态同步草稿，避免旧值覆盖新输入；
 * - −/+ 按钮与输入框命中区均为 44pt（--control-h / --touch-target），字号统一 --t-control。
 * - `appearance` 只改变可输入外观，不改变约束与受控语义：默认 `stepper` 保留 −/+ 按钮；
 *   `field` 隐藏按钮，只渲染一个直接输入的数字框；默认 stepper 的数值在中间输入区居中，
 *   field 的输入占满整框，数值以整框中心居中，单位后缀绝对定位在框内右侧且不拦截点击。
 * - `unit` 是输入框内的只读后缀（默认 stepper 与 field 外观都落在控件 root 内）；
 *   单位节点对读屏隐藏，单位通过输入框的 `aria-valuetext` 播报。
 */
import { useState, type KeyboardEvent } from "react";

import { Icon } from "../../lib/icons";
import {
  clampStepperValue,
  parseIntegerDraft,
  resolveIntegerDraft,
  sanitizeIntegerDraft,
} from "./controls-math";

import styles from "./NumberStepper.module.css";

/** 共享整数步进/直接输入控件的属性。 */
export interface NumberStepperProps {
  /** 输入框 id，与 FormField 的 htmlFor 对应。 */
  id?: string;
  /** 当前受控整数；失焦/Enter 后空草稿回落到此值。 */
  value: number;
  /** 允许的最小整数。 */
  min: number;
  /** 允许的最大整数。 */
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
  /** 禁用输入框与所有步进按钮。 */
  disabled?: boolean;
  /** 校验失败标记（输出 `aria-invalid` 与 `data-invalid`）。 */
  invalid?: boolean;
  /** 稳定选择器；按钮派生出 `${testId}-decrement` / `${testId}-increment`。 */
  testId?: string;
  /** 合法整数变化回调；键入命中合法区间、按钮/键盘步进与失焦收敛都会触发。 */
  onChange: (value: number) => void;
}

/**
 * 渲染受控整数控件。
 *
 * 聚焦/键入期间保留本地草稿：合法区间整数即时上报，失焦/Enter 时再按
 * [min, max] 收敛并提交；−/+ 与键盘步进按 step 网格提交。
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
  const [editing, setEditing] = useState(false);

  // 外部权威值（初始化、重新加载、他人保存、切换选中）变化时同步编辑串；
  // 用户正在编辑时保留本地草稿，避免受控回写盖住尚未提交的输入。
  // 受 `value !== syncedValue` 守卫，渲染期调整不会形成循环。
  if (value !== syncedValue) {
    setSyncedValue(value);
    if (!editing) setText(String(value));
  }

  const commit = (next: number) => {
    const clamped = clampStepperValue(next, min, max, step);
    setText(String(clamped));
    if (clamped !== value) onChange(clamped);
  };

  const handleTextChange = (raw: string) => {
    const next = sanitizeIntegerDraft(raw, min < 0);
    setEditing(true);
    setText(next);
    // 键入路径只上报当前已经合法的整数，不套步长：否则逐字符输入会被吸附或拦截。
    const parsed = parseIntegerDraft(next);
    if (parsed === null || parsed < min || parsed > max || parsed === value) return;
    onChange(parsed);
  };

  const commitDraft = () => {
    const next = resolveIntegerDraft(text, value, min, max);
    setEditing(false);
    setText(String(next));
    if (next !== value) onChange(next);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter") {
      commitDraft();
      return;
    }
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
      pattern={min < 0 ? "-?[0-9]*" : "[0-9]*"}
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
      onFocus={() => setEditing(true)}
      onBlur={commitDraft}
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
