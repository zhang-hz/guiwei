/**
 * Radio：受控单选的唯一公共入口。
 *
 * 职责：统一单选框 + 标签 + 说明/错误的 a11y 结构（label 包裹原生 input），
 * 恢复被全局 reset 清掉的原生单选外观；同一 `name` 的多个 Radio 组成互斥组。
 *
 * 边界：不管理选中值（受控由调用方持有）；不做卡片式单选（视觉差异由页面容器承担）；
 * 不提供 className/style 逃生口。
 *
 * 依赖方向：components/fields → React 与 Choice.module.css；不导入页面/feature。
 */
import { useId } from "react";

import styles from "./Choice.module.css";

export interface RadioProps {
  /** 标签文案（可见，同时作为可访问名称）。 */
  label: string;
  /** 同组唯一 name；同组多个 Radio 共用。 */
  name: string;
  /** 该选项是否选中（受控）。 */
  checked: boolean;
  /** 值变化回调。 */
  onChange: () => void;
  /** 控件 id；不传时自动生成。 */
  id?: string;
  /** 辅助说明。 */
  hint?: string;
  disabled?: boolean;
  /** 稳定选择器（测试与自动化用）。 */
  testId?: string;
}

/**
 * 渲染一个单选项。
 *
 * @param props 见 {@link RadioProps}。
 * @returns `<label>` 包裹原生 radio、文案与说明。
 */
export function Radio({
  label,
  name,
  checked,
  onChange,
  id,
  hint,
  disabled = false,
  testId,
}: RadioProps) {
  const reactId = useId();
  const controlId = id ?? `radio-${reactId}`;
  return (
    <div className={styles.root} data-testid={testId}>
      <input
        id={controlId}
        className={styles.control}
        type="radio"
        name={name}
        checked={checked}
        disabled={disabled}
        onChange={onChange}
      />
      <span className={styles.text}>
        <label htmlFor={controlId}>{label}</label>
        {hint && <span className={styles.hint}>{hint}</span>}
      </span>
    </div>
  );
}
