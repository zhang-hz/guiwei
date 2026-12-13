/**
 * ChipButton：筛选项 / 预检项 / 视图选择等「胶囊切换按钮」的唯一公共入口。
 *
 * 职责：收敛列表筛选、批量预检与编辑器布局选择里的胶囊按钮：固定 `aria-pressed`
 * 表达选中态、统一小高度与命中区，页面不再手写 `.filterChip`/`.preflightChip`/`.templateChoice`
 * 一类按钮类名。
 *
 * 边界：不承载导航（跳转用 LinkButton），不做整行/整卡点击（用 RowButton），
 * 不提供 className 逃生口；胶囊内部只允许文本与短图标。
 *
 * 依赖方向：只依赖 React 与共享样式；不导入 feature 模块。
 *
 * 关键不变量：
 * - 选中态只通过 `aria-pressed` + `data-selected` 表达，视觉由本组件 CSS 决定；
 * - 过滤/预检档位视觉高度小于 44 时由 `tap-target` 统一补命中区；
 * - 同一组内所有胶囊共享同一 tone，不按状态改变尺寸。
 */
import type { MouseEventHandler, ReactNode } from "react";

import styles from "./ChipButton.module.css";

/** 胶囊语义档位：filter 为列表筛选、choice 为视图/模板选择、preflight 为预检操作。 */
export type ChipButtonTone = "filter" | "choice" | "preflight";

/** ChipButton 的受控属性。 */
export interface ChipButtonProps {
  /** 胶囊文案（可含短图标）；必须有可读文本，不用图标单独承载语义。 */
  children: ReactNode;
  /** 点击回调；disabled 时不会触发。 */
  onClick?: MouseEventHandler<HTMLButtonElement>;
  /** 语义档位；默认 filter。 */
  tone?: ChipButtonTone;
  /** 选中态；输出 `aria-pressed`，视觉由 CSS 联动。 */
  pressed?: boolean;
  /** 禁用态；仍在 DOM 中保持布局稳定。 */
  disabled?: boolean;
  /** 原生按钮类型；默认 button。 */
  type?: "button" | "submit";
  /** 稳定选择器（测试与自动化用）。 */
  testId?: string;
  /** 补充说明（浏览器原生提示）。 */
  title?: string;
}

/**
 * 渲染一个胶囊切换按钮。
 *
 * @param props 见 {@link ChipButtonProps}；children 必填。
 * @returns 原生 `<button>`，class 只由 tone 与命中区派生。
 */
export function ChipButton({
  children,
  onClick,
  tone = "filter",
  pressed = false,
  disabled = false,
  type = "button",
  testId,
  title,
}: ChipButtonProps) {
  return (
    <button
      type={type}
      className={`${styles.root} ${styles[tone]} tap-target`}
      onClick={onClick}
      disabled={disabled}
      aria-pressed={pressed}
      data-selected={pressed ? "1" : "0"}
      data-testid={testId}
      title={title}
    >
      {children}
    </button>
  );
}
