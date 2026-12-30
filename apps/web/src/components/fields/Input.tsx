/**
 * Input：受控单行文本输入的唯一公共入口。
 *
 * 职责：统一 label/hint/error 三件套、受控 `value/onChange`、`aria-invalid`/
 * `aria-describedby` 与 44pt 高度；页面不再内联拼 form-field/form-input 结构。
 * 带 `unit` 时改用 `.field-affix` 外壳，单位作为框内只读后缀并经 `aria-describedby`
 * 关联到输入框；外壳携带 `data-invalid`/`data-disabled` 供 fields.css 统一渲染状态。
 * `type="number"` 时透传原生 `min`/`max`，范围提示由浏览器提供、业务校验仍在调用方。
 *
 * 边界：只支持单行文本类 input（text/search/number/email/password/tel/url），
 * 多行用 Textarea，选择用 SelectField；不提供 className/style 逃生口。
 *
 * 依赖方向：components/fields → components/layout/FormField；不导入页面/feature。
 *
 * 关键不变量：label 必填并关联控件；错误与提示互斥（有错误时不渲染 hint），
 * 与 FormField 的结构保持同一份视觉来源；无 `unit` 时渲染与既有 `.form-input`
 * 完全一致的原生输入，不引入额外包裹。
 */
import { useId, type KeyboardEventHandler } from "react";

import { FormField } from "../layout/FormField";

/** 允许的单行输入类型；range/checkbox/radio/file 不属于本原语。 */
export type InputType = "text" | "search" | "number" | "email" | "password" | "tel" | "url";

/** 共享单行输入属性。 */
export interface InputProps {
  /** 可见标签；必填，并与控件 `htmlFor` 关联。 */
  label: string;
  /** 受控值。 */
  value: string;
  /** 值变化回调；始终上报字符串。 */
  onChange: (value: string) => void;
  /** 控件 id；不传时自动生成（label 关联仍成立）。 */
  id?: string;
  /** 输入类型；默认 text。 */
  type?: InputType;
  placeholder?: string;
  /** 提示文案；有 error 时不展示。 */
  hint?: string;
  /** 错误文案；展示时置 `aria-invalid` 并关联错误说明。 */
  error?: string | null;
  /**
   * 框内只读单位后缀（如 kg/cm）；存在时改用 `.field-affix` 外壳并按 id 关联
   * 到输入框的 `aria-describedby`。缺省或为空白字符串时保持原生 `.form-input` DOM。
   */
  unit?: string;
  disabled?: boolean;
  readOnly?: boolean;
  maxLength?: number;
  /** 数值输入最小值；仅 `type="number"` 时透传到原生 `min`。 */
  min?: number;
  /** 数值输入最大值；仅 `type="number"` 时透传到原生 `max`。 */
  max?: number;
  autoComplete?: string;
  inputMode?: "text" | "numeric" | "decimal" | "tel" | "email" | "url" | "search";
  enterKeyHint?: "enter" | "done" | "go" | "next" | "previous" | "search" | "send";
  onKeyDown?: KeyboardEventHandler<HTMLInputElement>;
  /** 稳定选择器（测试与自动化用）。 */
  testId?: string;
}

/**
 * 渲染一个受控单行输入。
 *
 * @param props 见 {@link InputProps}。
 * @returns FormField 包裹的原生输入；有 unit 时为 `.field-affix` 外壳（输入 + 框内后缀）。
 */
export function Input({
  label,
  value,
  onChange,
  id,
  type = "text",
  placeholder,
  hint,
  error,
  unit,
  disabled = false,
  readOnly = false,
  maxLength,
  min,
  max,
  autoComplete,
  inputMode,
  enterKeyHint,
  onKeyDown,
  testId,
}: InputProps) {
  const reactId = useId();
  const controlId = id ?? `input-${reactId}`;
  const invalid = Boolean(error);
  const hasUnit = unit !== undefined && unit.trim().length > 0;
  const unitId = hasUnit ? `${controlId}-unit` : undefined;
  const errorId = invalid ? `${controlId}-error` : undefined;
  const describedBy = [errorId, unitId].filter(Boolean).join(" ") || undefined;
  return (
    <FormField label={label} htmlFor={controlId} hint={hint} error={error}>
      {hasUnit ? (
        <span
          className="field-affix"
          data-invalid={invalid ? "1" : "0"}
          data-disabled={disabled ? "1" : "0"}
        >
          <input
            id={controlId}
            className="field-affix__input"
            type={type}
            value={value}
            placeholder={placeholder}
            disabled={disabled}
            readOnly={readOnly}
            maxLength={maxLength}
            min={min}
            max={max}
            autoComplete={autoComplete}
            inputMode={inputMode}
            enterKeyHint={enterKeyHint}
            aria-invalid={invalid || undefined}
            aria-describedby={describedBy}
            onKeyDown={onKeyDown}
            data-testid={testId}
            onChange={(event) => onChange(event.target.value)}
          />
          <span className="field-affix__suffix" id={unitId}>
            {unit}
          </span>
        </span>
      ) : (
        <input
          id={controlId}
          className="form-input"
          type={type}
          value={value}
          placeholder={placeholder}
          disabled={disabled}
          readOnly={readOnly}
          maxLength={maxLength}
          min={min}
          max={max}
          autoComplete={autoComplete}
          inputMode={inputMode}
          enterKeyHint={enterKeyHint}
          aria-invalid={invalid || undefined}
          aria-describedby={describedBy}
          onKeyDown={onKeyDown}
          data-testid={testId}
          onChange={(event) => onChange(event.target.value)}
        />
      )}
    </FormField>
  );
}
