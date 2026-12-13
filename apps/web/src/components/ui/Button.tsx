/**
 * Button：填充/描边按钮的唯一公共入口。
 *
 * 职责：把语义变体（primary/secondary/ghost/danger/link）与三档尺寸（sm/md/lg）
 * 收敛为稳定的 DOM 契约（`.btn` + 单一变体/尺寸类），并统一 loading/disabled、
 * 图标间距与命中区；页面与 feature 不再手写 `<button className="btn ...">`。
 *
 * 边界：不负责布局与宽度（父容器或 `block` 决定），不提供 className 逃生口，
 * 不承担导航（跳转仍由路由或链接负责）；破坏性操作的二次确认由调用方负责。
 *
 * 依赖方向：只依赖 React、共享图标与全局样式（styles/tokens.css、
 * styles/controls.css）；不得被 styles/ 反向依赖，也不导入任何 feature 模块。
 *
 * 关键不变量：
 * - size 只有 sm/md/lg（36/46/53），任何新高度必须先进入 tokens.css 与设计文档；
 * - sm 与 link 变体自动挂 `tap-target`，命中区由 L1 layout-invariants 扩到 44pt；
 * - loading 时按钮 disabled 且 aria-busy，文案切到 loadingLabel，宽度不抖动。
 */
import type { MouseEventHandler, ReactNode } from "react";

import { Icon, type IconName } from "../../lib/icons";

/** 按钮语义变体；secondary 是默认档（实色浅底），tint 是浅强调底。 */
export type ButtonVariant = "primary" | "secondary" | "tint" | "ghost" | "danger" | "link";

/** 按钮视觉尺寸；对应 36 / 46 / 53pt，命中区不足 44 时由组件自动扩展。 */
export type ButtonSize = "sm" | "md" | "lg";

/** Button 的受控属性；没有 className 逃生口，视觉差异只能来自 variant/size/block。 */
export interface ButtonProps {
  /** 按钮文案（loading 时被 loadingLabel 替代）；必须可读，图标不能单独承载语义。 */
  children: ReactNode;
  /** 点击回调；loading/disabled 时不会触发。 */
  onClick?: MouseEventHandler<HTMLButtonElement>;
  /** 语义变体；primary 一屏最多一个，danger 只用于破坏性主操作。 */
  variant?: ButtonVariant;
  /** 视觉尺寸；sm 自动补 44pt 命中区。 */
  size?: ButtonSize;
  /** 占满可用宽度（取代旧 `btn--block`/`btn--wide`）。 */
  block?: boolean;
  /** 加载中：禁用交互、aria-busy，并把文案切到 loadingLabel。 */
  loading?: boolean;
  /** 加载中文案；默认“处理中…”。 */
  loadingLabel?: string;
  /** 前置图标（只描述动作，不引入页面视觉）。 */
  icon?: IconName;
  /** 后置图标（如箭头/外链）；与 icon 同时存在时两者都会被渲染。 */
  iconRight?: IconName;
  /** 禁用态；仍保留在 Tab 序外由原生 disabled 处理。 */
  disabled?: boolean;
  /** 原生按钮类型；默认 button，避免在表单里误触提交。 */
  type?: "button" | "submit" | "reset";
  /** 无障碍名称；仅当 children 不是文本时使用。 */
  ariaLabel?: string;
  /** 禁用原因/补充说明（浏览器原生提示）。 */
  title?: string;
  /** 双态动作（显示/隐藏等）的按下态，透传为原生 `aria-pressed`。 */
  ariaPressed?: boolean;
  /** 折叠/展开动作的展开态，透传为原生 `aria-expanded`。 */
  ariaExpanded?: boolean;
  /**
   * 触发浮层时的浮层类型，透传为原生 `aria-haspopup`。
   *
   * 仅描述“点击后会出现什么”，浮层打开状态由 {@link ButtonProps.ariaExpanded} 表达。
   */
  ariaHasPopup?: "dialog" | "menu" | "listbox" | "grid" | "tree" | "true";
  /** 稳定选择器（测试与自动化用）。 */
  testId?: string;
}

/** 变体 → 样式类；secondary 直接使用 `.btn` 基类，不额外叠类。 */
const VARIANT_CLASS: Record<ButtonVariant, string> = {
  primary: "btn--primary",
  secondary: "",
  tint: "btn--tint",
  ghost: "btn--ghost",
  danger: "btn--danger",
  link: "btn--link",
};

/** 尺寸 → 样式类；md 是基类默认值，不额外叠类。 */
const SIZE_CLASS: Record<ButtonSize, string> = {
  sm: "btn--sm",
  md: "",
  lg: "btn--lg",
};

/** 尺寸 → 图标渲染尺寸（px）；与按钮字级成对，避免大按钮配小图标。 */
const ICON_SIZE: Record<ButtonSize, number> = { sm: 15, md: 18, lg: 19 };

/**
 * 渲染一个受控按钮。
 *
 * @param props 见 {@link ButtonProps}；children 必填。
 * @returns 原生 `<button>`，类名只由 variant/size/block/命中区派生。
 */
export function Button({
  children,
  onClick,
  variant = "secondary",
  size = "md",
  block = false,
  loading = false,
  loadingLabel = "处理中…",
  icon,
  iconRight,
  disabled = false,
  type = "button",
  ariaLabel,
  title,
  ariaPressed,
  ariaExpanded,
  ariaHasPopup,
  testId,
}: ButtonProps) {
  const classes = ["btn", VARIANT_CLASS[variant], SIZE_CLASS[size]];
  if (block) classes.push("btn--block");
  // sm 视觉 36 < 44，link 是文字动作；两者由组件统一补命中区，页面不再手写 padding。
  if (size === "sm" || variant === "link") classes.push("tap-target");

  const isDisabled = disabled || loading;
  const iconSize = ICON_SIZE[size];

  return (
    <button
      type={type}
      className={classes.filter(Boolean).join(" ")}
      onClick={onClick}
      disabled={isDisabled}
      aria-busy={loading || undefined}
      aria-label={ariaLabel}
      aria-pressed={ariaPressed}
      aria-expanded={ariaExpanded}
      aria-haspopup={ariaHasPopup}
      title={title}
      data-variant={variant}
      data-size={size}
      data-loading={loading ? "1" : undefined}
      data-testid={testId}
    >
      {loading ? (
        <span className="btn__spinner" aria-hidden="true" />
      ) : (
        icon && <Icon name={icon} size={iconSize} strokeWidth={2.2} />
      )}
      {loading ? loadingLabel : children}
      {!loading && iconRight && <Icon name={iconRight} size={iconSize} strokeWidth={2.2} />}
    </button>
  );
}
