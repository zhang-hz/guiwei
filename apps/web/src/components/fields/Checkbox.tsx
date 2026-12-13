/**
 * Checkbox：受控勾选的唯一公共入口。
 *
 * 职责：统一勾选框 + 标签 + 说明/错误的 a11y 结构（label 包裹原生 input），
 * 恢复被全局 reset 清掉的原生勾选外观，使表单勾选沿用同一套控件视觉。
 *
 * 边界：不做「全选/半选」分组逻辑（由 DataTable/列表页自行管理状态）；
 * 多选组用多个 Checkbox，互斥组用 Radio；不提供 className/style 逃生口。
 *
 * 依赖方向：components/fields → React 与 Choice.module.css；不导入页面/feature。
 */
import { useId } from "react";

import styles from "./Choice.module.css";

export interface CheckboxProps {
  /** 标签文案（可见，同时作为可访问名称）。 */
  label: string;
  /** 是否勾选（受控）。 */
  checked: boolean;
  /** 勾选变化回调。 */
  onChange: (checked: boolean) => void;
  /** 控件 id；不传时自动生成。 */
  id?: string;
  /** 辅助说明；与 error 互斥。 */
  hint?: string;
  /** 错误文案。 */
  error?: string;
  disabled?: boolean;
  /** 稳定选择器（测试与自动化用）。 */
  testId?: string;
}

/**
 * 渲染一个勾选项。
 *
 * @param props 见 {@link CheckboxProps}。
 * @returns `<label>` 包裹原生 checkbox、文案与说明。
 */
export function Checkbox({
  label,
  checked,
  onChange,
  id,
  hint,
  error,
  disabled = false,
  testId,
}: CheckboxProps) {
  const reactId = useId();
  const controlId = id ?? `checkbox-${reactId}`;
  return (
    <div className={styles.root} data-testid={testId}>
      <input
        id={controlId}
        className={styles.control}
        type="checkbox"
        checked={checked}
        disabled={disabled}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${controlId}-error` : undefined}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span className={styles.text}>
        <label htmlFor={controlId}>{label}</label>
        {error ? (
          <span className={styles.error} id={`${controlId}-error`} role="alert">
            {error}
          </span>
        ) : (
          hint && <span className={styles.hint}>{hint}</span>
        )}
      </span>
    </div>
  );
}
