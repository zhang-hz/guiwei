/**
 * IconButton：图标动作（返回/关闭/更多等）的唯一公共入口。
 *
 * 职责：统一图标按钮的可访问名称、视觉尺寸（28/34/40）与命中区；视觉尺寸
 * 小于 44pt 时由组件自动挂 `tap-target`，命中区在 L1 layout-invariants 中扩到
 * --button-h-hit，页面不得再写 width/height/padding 或伪元素补命中区。
 *
 * 边界：不承载文字标签（需要文字时用 Button/LinkButton），不提供 className
 * 逃生口；图标语义由调用方通过 label 明确写出。
 *
 * 依赖方向：只依赖 React 与共享图标/样式，不导入 feature 模块。
 *
 * 关键不变量：label 必填（aria-label 不能为空）；所有尺寸共用同一命中区下限；
 * 危险图标动作用 tone="danger"，不要用颜色以外的视觉重量表达破坏性。
 */
import type { MouseEventHandler } from "react";

import { Icon, type IconName } from "../../lib/icons";

import styles from "./IconButton.module.css";

/** 图标按钮语义色调；plain 是默认浅底，ghost 用于工具条，danger 用于破坏性动作。 */
export type IconButtonTone = "plain" | "ghost" | "accent" | "danger";

/** 图标按钮视觉尺寸；对应 28 / 34 / 40pt，命中区统一 44pt。 */
export type IconButtonSize = "sm" | "md" | "lg";

/** IconButton 的受控属性。 */
export interface IconButtonProps {
  /** 无障碍名称（必填）；图标本身对屏幕阅读器隐藏。 */
  label: string;
  /** 图标名；来自共享图标集。 */
  icon: IconName;
  /** 点击回调；disabled 时不会触发。 */
  onClick?: MouseEventHandler<HTMLButtonElement>;
  /** 语义色调；默认 plain。 */
  tone?: IconButtonTone;
  /** 视觉尺寸；默认 md（34pt）。 */
  size?: IconButtonSize;
  /** 禁用态。 */
  disabled?: boolean;
  /** 原生按钮类型；默认 button。 */
  type?: "button" | "submit";
  /** 稳定选择器（测试与自动化用）。 */
  testId?: string;
}

/** 尺寸 → 图标渲染尺寸（px）；视觉盒 28/34/40 中图标占约一半。 */
const ICON_SIZE: Record<IconButtonSize, number> = { sm: 15, md: 18, lg: 20 };

/**
 * 渲染一个图标按钮。
 *
 * @param props 见 {@link IconButtonProps}；label 必填。
 * @returns 原生 `<button>`，class 固定为 `icon-button tap-target`。
 */
export function IconButton({
  label,
  icon,
  onClick,
  tone = "plain",
  size = "md",
  disabled = false,
  type = "button",
  testId,
}: IconButtonProps) {
  return (
    <button
      type={type}
      className={`${styles.root} tap-target`}
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      data-tone={tone}
      data-size={size}
      data-testid={testId}
    >
      <Icon name={icon} size={ICON_SIZE[size]} strokeWidth={2} />
    </button>
  );
}
