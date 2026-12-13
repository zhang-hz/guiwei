/**
 * SliderField：带数值读数的比例/区间滑杆（可选快捷档位）。
 *
 * 交互：拖拽与键盘都可调（←/→、↑/↓、Home/End、PageUp/PageDown 由组件接管，
 * 保证各端步进行为一致）；读数用 `<output>` 实时显示，单位随值展示。
 * 约束：值始终收敛在 [min, max]，页面不再叠加裸 number input 校验。
 */
import type { KeyboardEvent } from "react";

import { clampSliderValue } from "./controls-math";

export interface SliderFieldProps {
  /** 滑杆 input 的 id，与 FormField 的 htmlFor 对应。 */
  id?: string;
  value: number;
  min: number;
  max: number;
  /** 整数步长（缺省 1）。 */
  step?: number;
  /** 读数单位，例如 "%" / " 天" / " 次"。 */
  unit?: string;
  /** 快捷档位：点击直接取值，常用值不必拖拽。 */
  presets?: readonly number[];
  /** 可访问名称（滑杆与快捷档位组）。 */
  label: string;
  /** 说明/错误的元素 id：滑杆通过 `aria-describedby` 关联。 */
  describedBy?: string;
  disabled?: boolean;
  invalid?: boolean;
  testId?: string;
  onChange: (value: number) => void;
}

export function SliderField({
  id,
  value,
  min,
  max,
  step = 1,
  unit = "",
  presets,
  label,
  describedBy,
  disabled = false,
  invalid = false,
  testId,
  onChange,
}: SliderFieldProps) {
  const percent = max === min ? 0 : ((value - min) / (max - min)) * 100;
  const text = `${value}${unit}`;

  const commit = (next: number) => {
    const clamped = clampSliderValue(next, min, max, step);
    if (clamped !== value) onChange(clamped);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    let next: number | null = null;
    if (event.key === "ArrowRight" || event.key === "ArrowUp") next = value + step;
    else if (event.key === "ArrowLeft" || event.key === "ArrowDown") next = value - step;
    else if (event.key === "Home") next = min;
    else if (event.key === "End") next = max;
    else if (event.key === "PageUp") next = value + step * 5;
    else if (event.key === "PageDown") next = value - step * 5;
    if (next === null) return;
    // 接管按键：避免浏览器原生步进与本组件同时触发导致跳两格。
    event.preventDefault();
    commit(next);
  };

  return (
    <div
      className="slider-field"
      data-disabled={disabled ? "1" : "0"}
      data-invalid={invalid ? "1" : "0"}
      data-testid={testId}
    >
      <div className="slider-field__head">
        <output
          className="slider-field__value"
          htmlFor={id}
          data-testid={testId ? `${testId}-value` : undefined}
        >
          {text}
        </output>
      </div>
      <input
        id={id}
        className="slider slider-field__input"
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        style={{ ["--pct" as string]: `${percent}%` }}
        aria-label={label}
        aria-valuetext={text}
        aria-describedby={describedBy}
        aria-invalid={invalid || undefined}
        disabled={disabled}
        onChange={(event) => commit(Number(event.target.value))}
        onKeyDown={handleKeyDown}
      />
      {presets && presets.length > 0 && (
        <div className="slider-field__presets" role="group" aria-label={`${label}快捷档位`}>
          {presets.map((preset) => (
            <button
              key={preset}
              type="button"
              className="chip"
              aria-pressed={preset === value}
              disabled={disabled}
              data-testid={testId ? `${testId}-preset-${preset}` : undefined}
              onClick={() => commit(preset)}
            >
              {preset}
              {unit}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
