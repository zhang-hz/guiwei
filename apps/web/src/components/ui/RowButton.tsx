/**
 * RowButton：整行/整卡可点控件的唯一公共入口。
 *
 * 职责：为「整行可点」「候选行选择」「行内纵向信息块」提供按钮语义与统一命中区；
 * 页面不再用 `<button className={styles.xxxRow}>` 自造整行按钮。
 *
 * 边界：只负责按钮盒子与行布局，不负责行内文字层级（由调用方的子元素样式决定）、
 * 不承载导航（需要页面跳转时用链接或路由）、不提供 className 逃生口。
 *
 * 依赖方向：只依赖 React 与共享样式；不导入 feature 模块。
 *
 * 关键不变量：
 * - 命中外盒恒为按钮（键盘/读屏语义完整），子元素只承担信息排版；
 * - `layout` 只有四种固定布局，不新增第五种：row（左右整行）、stack（行内纵向块）、
 *   list（标准列表行）、candidate（候选/选择行，带按压反馈）；
 * - 按压反馈只在 `:active`，不做 hover 位移，避免移动端误触抖动。
 */
import type { MouseEventHandler, ReactNode } from "react";

import styles from "./RowButton.module.css";

/** 整行按钮布局：row 左右分区、stack 行内纵向、list 列表行、candidate 候选项。 */
export type RowButtonLayout = "row" | "stack" | "list" | "candidate";

/** RowButton 的受控属性。 */
export interface RowButtonProps {
  /** 行内容；文字层级由调用方子元素样式决定。 */
  children: ReactNode;
  /** 点击回调；disabled 时不会触发。 */
  onClick?: MouseEventHandler<HTMLButtonElement>;
  /** 布局档位；默认 row。 */
  layout?: RowButtonLayout;
  /** 选中态（视图选择/候选选中）；输出 `aria-pressed`。 */
  pressed?: boolean;
  /** 禁用态。 */
  disabled?: boolean;
  /** 原生按钮类型；默认 button。 */
  type?: "button" | "submit";
  /** 无障碍名称；内容不是完整文本时使用。 */
  ariaLabel?: string;
  /** 稳定选择器（测试与自动化用）。 */
  testId?: string;
}

/**
 * 渲染一个整行/整卡可点按钮。
 *
 * @param props 见 {@link RowButtonProps}；children 必填。
 * @returns 原生 `<button>`，class 只由 layout 与命中区派生。
 */
export function RowButton({
  children,
  onClick,
  layout = "row",
  pressed,
  disabled = false,
  type = "button",
  ariaLabel,
  testId,
}: RowButtonProps) {
  return (
    <button
      type={type}
      className={`${styles.root} ${styles[layout]} tap-target`}
      onClick={onClick}
      disabled={disabled}
      {...(pressed === undefined ? {} : { "aria-pressed": pressed })}
      {...(ariaLabel === undefined ? {} : { "aria-label": ariaLabel })}
      data-testid={testId}
    >
      {children}
    </button>
  );
}
