/**
 * FormField：标签 + 控件 + 提示/错误；标签与控件分行，避免 flex 同行挤压。
 *
 * 宽度是语义变体而不是像素：
 * - full：占满字段列（默认，表单主字段）；
 * - inline：短值/数字字段共用 --field-inline-w，同一表单内不会「长短不一」。
 * 控件外观由 styles/fields.css 统一提供，页面不得再写 input/select 的字体与高度。
 *
 * 错误与提示占用同一槽位：有错误时错误替换提示（高度不叠加），字段标签保持不动；
 * 错误文案由页面以字段级原因传入，不使用全局弹窗。`required` 只表达必填语义，
 * 校验仍由 feature 纯函数负责（组件不内建规则）。
 */
import type { ReactNode } from "react";

export interface FormFieldProps {
  label: string;
  htmlFor?: string;
  hint?: string;
  error?: string | null;
  /** 必填标记（视觉星号 + 语义 data-required）；不改变控件属性，校验在 feature 层。 */
  required?: boolean;
  /** inline：左标签右控件（短标签、短输入）；stack：默认。 */
  layout?: "stack" | "inline";
  /** full：整列宽；inline：固定短值宽度（与同表单其他 inline 字段一致）。 */
  width?: "full" | "inline";
  children: ReactNode;
}

export function FormField({
  label,
  htmlFor,
  hint,
  error,
  required = false,
  layout = "stack",
  width = "full",
  children,
}: FormFieldProps) {
  const message = error ?? hint ?? null;
  const messageId = message ? `${htmlFor ?? "field"}-${error ? "error" : "hint"}` : undefined;
  return (
    <div
      className="form-field"
      data-layout={layout}
      data-width={width}
      data-invalid={error ? "1" : undefined}
      data-required={required ? "1" : undefined}
    >
      <label className="form-field__label" htmlFor={htmlFor}>
        {label}
        {required && (
          <span className="form-field__required" aria-hidden="true">
            必填
          </span>
        )}
      </label>
      <div className="form-field__control">{children}</div>
      {message &&
        (error ? (
          <p className="form-field__error" id={messageId} role="alert">
            {error}
          </p>
        ) : (
          <p className="form-field__hint" id={messageId}>
            {hint}
          </p>
        ))}
    </div>
  );
}
