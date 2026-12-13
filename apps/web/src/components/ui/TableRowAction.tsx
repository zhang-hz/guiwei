/**
 * TableRowAction：管理台 DataGrid 行内动作的唯一公共入口。
 *
 * 职责：提供唯一允许 28px 视觉高度（--row-action-h）的按钮形态，用于表格行
 * 的查看/编辑/删除等次要动作；命中区由组件固定挂 `tap-target` 扩到 44pt。
 * 各管理台视图不再各自写 `.btn { height: 28px }` 覆盖共享按钮。
 *
 * 边界：只能出现在表格行内（或等价的高密度列表行），不用于工具条、对话框与
 * 页面主操作；不提供 className 逃生口。
 *
 * 依赖方向：只依赖 React 与共享样式，不导入 feature/admin 模块。
 *
 * 关键不变量：视觉高度恒为 --row-action-h；命中区 ≥44pt；同一行内动作使用
 * 同一 tone 规则（默认次要、primary 唯一强调、danger 破坏性），不靠尺寸分级。
 */
import type { MouseEventHandler, ReactNode } from "react";

import styles from "./TableRowAction.module.css";

/** 行内动作色调；default 次要，primary 行内唯一强调，danger 破坏性动作。 */
export type TableRowActionTone = "default" | "primary" | "danger";

/** TableRowAction 的受控属性。 */
export interface TableRowActionProps {
  /** 动作文案（如“查看”“编辑”“删除”）；必须可读，不依赖图标猜语义。 */
  children: ReactNode;
  /** 点击回调；disabled 时不会触发。 */
  onClick?: MouseEventHandler<HTMLButtonElement>;
  /** 语义色调；默认 default。 */
  tone?: TableRowActionTone;
  /** 禁用态。 */
  disabled?: boolean;
  /** 原生按钮类型；默认 button。 */
  type?: "button" | "submit";
  /** 补充说明（浏览器原生提示），如「无端点，仅提示」这类不可执行原因。 */
  title?: string;
  /** 稳定选择器（测试与自动化用）。 */
  testId?: string;
}

/**
 * 渲染一个表格行内动作按钮。
 *
 * @param props 见 {@link TableRowActionProps}；children 必填。
 * @returns 原生 `<button>`，class 固定为 `table-row-action tap-target`。
 */
export function TableRowAction({
  children,
  onClick,
  tone = "default",
  disabled = false,
  type = "button",
  title,
  testId,
}: TableRowActionProps) {
  return (
    <button
      type={type}
      className={`${styles.root} tap-target`}
      onClick={onClick}
      disabled={disabled}
      title={title}
      data-tone={tone}
      data-size="row"
      data-testid={testId}
    >
      {children}
    </button>
  );
}
