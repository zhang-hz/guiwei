/**
 * Textarea：受控多行文本输入的唯一公共入口。
 *
 * 职责：与 Input 同一套 label/hint/error 三件套与 a11y 关联，行数由 `rows` 控制；
 * 页面不再内联拼 form-field/form-textarea 结构。
 *
 * 边界：不自动增高（由页面或后续测量方案决定）；不提供 className/style 逃生口。
 * 依赖方向：components/fields → components/layout/FormField；不导入页面/feature。
 */
import { useId } from "react";

import { FormField } from "../layout/FormField";

export interface TextareaProps {
  /** 可见标签；必填，并与控件 `htmlFor` 关联。 */
  label: string;
  /** 受控值。 */
  value: string;
  /** 值变化回调。 */
  onChange: (value: string) => void;
  /** 控件 id；不传时自动生成。 */
  id?: string;
  /** 可见行数；默认 4。 */
  rows?: number;
  placeholder?: string;
  /** 提示文案；有 error 时不展示。 */
  hint?: string;
  /** 错误文案；展示时置 `aria-invalid` 并关联错误说明。 */
  error?: string | null;
  disabled?: boolean;
  readOnly?: boolean;
  maxLength?: number;
  autoComplete?: string;
  /** 稳定选择器（测试与自动化用）。 */
  testId?: string;
}

/**
 * 渲染一个受控多行输入。
 *
 * @param props 见 {@link TextareaProps}。
 * @returns FormField 包裹的原生 `<textarea class="form-textarea">`。
 */
export function Textarea({
  label,
  value,
  onChange,
  id,
  rows = 4,
  placeholder,
  hint,
  error,
  disabled = false,
  readOnly = false,
  maxLength,
  autoComplete,
  testId,
}: TextareaProps) {
  const reactId = useId();
  const controlId = id ?? `textarea-${reactId}`;
  const invalid = Boolean(error);
  return (
    <FormField label={label} htmlFor={controlId} hint={hint} error={error}>
      <textarea
        id={controlId}
        className="form-textarea"
        rows={rows}
        value={value}
        placeholder={placeholder}
        disabled={disabled}
        readOnly={readOnly}
        maxLength={maxLength}
        autoComplete={autoComplete}
        aria-invalid={invalid || undefined}
        aria-describedby={invalid ? `${controlId}-error` : undefined}
        data-testid={testId}
        onChange={(event) => onChange(event.target.value)}
      />
    </FormField>
  );
}
