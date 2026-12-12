/**
 * LinkButton：纯文字动作（查看全部/管理/去设置/取消等）的唯一公共入口。
 *
 * 职责：替代各页面自造的 `.auth-link`、`.notify-link-btn`、`.item-lists-link`
 * 与 `.section-header__action` 等“只有文字、没有高度”的按钮，统一 accent 色、
 * 44pt 命中区与图标间距；视觉无底色，不与填充按钮争夺视觉重量。
 *
 * 边界：不用于主流程确认/提交（那些用 Button）；不承担路由跳转（需要导航时
 * 由路由或链接负责）；不提供 className 逃生口——布局差异只允许父容器决定。
 *
 * 依赖方向：只依赖 React 与共享图标/样式，不导入 feature 模块。
 *
 * 关键不变量：所有 LinkButton 命中区 ≥44pt（组件固定挂 tap-target）；
 * tone 只有 accent/neutral/danger 三档，不新增颜色档位。
 */
import type { MouseEventHandler, ReactNode } from "react";

import { Icon, type IconName } from "../../lib/icons";

/** 文字动作色调；neutral 用于随行说明/取消等低权重动作，danger 用于删除类动作。 */
export type LinkButtonTone = "accent" | "neutral" | "danger";

/** LinkButton 的受控属性。 */
export interface LinkButtonProps {
  /** 动作文案；必须能独立表达动作，不依赖上下文猜测。 */
  children: ReactNode;
  /** 点击回调；disabled 时不会触发。 */
  onClick?: MouseEventHandler<HTMLButtonElement>;
  /** 语义色调；默认 accent。 */
  tone?: LinkButtonTone;
  /** 后置图标（如 chevronRight）；前置图标不常用，保持 API 最小。 */
  iconRight?: IconName;
  /** 禁用态。 */
  disabled?: boolean;
  /** 原生按钮类型；默认 button。 */
  type?: "button" | "submit";
  /** 无障碍名称；仅当 children 不是文本时使用。 */
  ariaLabel?: string;
  /** 稳定选择器（测试与自动化用）。 */
  testId?: string;
  /**
   * 打开它的浮层是否把初始焦点放在本控件上。
   *
   * 只输出 `data-autofocus` 给浮层底座选择，不使用原生 autoFocus：
   * 浮层内容常常在 portal 挂载后才渲染，原生 autoFocus 会在错误的时机抢焦点。
   */
  autoFocus?: boolean;
}

/**
 * 渲染一个纯文字动作按钮。
 *
 * @param props 见 {@link LinkButtonProps}；children 必填。
 * @returns 原生 `<button>`，class 固定为 `btn btn--link tap-target`。
 */
export function LinkButton({
  children,
  onClick,
  tone = "accent",
  iconRight,
  disabled = false,
  type = "button",
  ariaLabel,
  testId,
  autoFocus = false,
}: LinkButtonProps) {
  return (
    <button
      type={type}
      className="btn btn--link tap-target"
      onClick={onClick}
      disabled={disabled}
      aria-label={ariaLabel}
      data-variant="link"
      data-tone={tone}
      data-testid={testId}
      data-autofocus={autoFocus ? "" : undefined}
    >
      {children}
      {iconRight && <Icon name={iconRight} size={15} strokeWidth={2.2} />}
    </button>
  );
}
