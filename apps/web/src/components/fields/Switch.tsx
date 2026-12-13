/**
 * Switch：开关状态的唯一公共入口（iOS 风格拨动开关）。
 *
 * 职责：统一 role="switch"、`aria-checked`、禁用原因与视觉状态；不新增 `.is-on`
 * 等全局状态类，开关态只由原生 `aria-checked` 表达。
 *
 * 边界：不做二次确认（破坏性开关由 ConfirmFlow 拦截）；不承载文字标签（label 供读屏）；
 * 不提供 className/style 逃生口。
 *
 * 视觉来源：共享控件层 `.switch*`；开关态选择器消费 `aria-checked`，
 * 页面不直接书写这些类名。
 */
export interface SwitchProps {
  /** 是否开启（受控）。 */
  checked: boolean;
  /** 拨动回调。 */
  onChange: (checked: boolean) => void;
  /** 无障碍名称（必填）。 */
  label: string;
  disabled?: boolean;
  /** 禁用原因/补充说明（原生 title）。 */
  title?: string;
  /** 稳定选择器（测试与自动化用）。 */
  testId?: string;
}

/**
 * 渲染一个开关。
 *
 * @param props 见 {@link SwitchProps}。
 * @returns 原生 `<button role="switch">`，开关态由 `aria-checked` 承载。
 */
export function Switch({
  checked,
  onChange,
  label,
  disabled = false,
  title,
  testId,
}: SwitchProps) {
  return (
    <button
      type="button"
      className="switch"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      title={title}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      data-testid={testId}
    >
      <span className="switch__thumb" />
    </button>
  );
}
