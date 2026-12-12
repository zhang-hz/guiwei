/**
 * Chip：可筛选/可切换标签的唯一公共入口（三层页签中的 Chips 层）。
 *
 * 职责：统一筛选/切换标签的选中语义（`aria-pressed`）与共享 `.chip*` 视觉；
 * 页面不再手拼 `chip` 类或用 `.is-active` 表达选中。`readOnly` 变体承载只读 Tag 语义：
 * 渲染 `<span>`，不可聚焦、无 `aria-pressed`、无点击，用于分类/标签的只读展示。
 *
 * 边界：不承担导航页签（用 Segmented/TabBar），不承载长文案；`readOnly` 之外不提供
 * 纯展示态——需要只读展示时显式传 `readOnly`，不用 disabled button 代替。不提供
 * className/style 逃生口。
 *
 * 依赖方向：只依赖 React 与共享图标；不导入页面/feature 模块。
 *
 * 视觉来源：共享控件层 `.chip*`；选中态选择器消费 `aria-pressed`，只读态消费
 * `.chip--readonly`，页面不直接书写这些类名。
 */
import type { ReactNode } from "react";

import { Icon, type IconName } from "../../lib/icons";

/** 标签色调；plain 默认浅底，tinted 用于已选/次级强调，accent 用于强筛选。 */
export type ChipTone = "plain" | "tinted" | "accent";

export interface ChipProps {
  /** 标签文案。 */
  children: ReactNode;
  /** 前置图标。 */
  icon?: IconName;
  /** 语义色调；默认 plain。 */
  tone?: ChipTone;
  /**
   * 只读模式（Tag 语义）：渲染 `<span>`，不可聚焦、无 `aria-pressed`、忽略 `onClick`。
   * 分类/标签的只读展示必须使用此模式，不用 disabled button。
   */
  readOnly?: boolean;
  /** 点击回调；交互态必填（只读态请用 `readOnly`）。 */
  onClick?: () => void;
  /** 选中态；透传为原生 `aria-pressed`，靠语义而非 `.is-active` 类表达。 */
  active?: boolean;
  /** 禁用态；与「只读展示」区分（禁用是暂不可操作，只读是本来就不承载动作）。 */
  disabled?: boolean;
  /** 补充说明（浏览器原生提示）。 */
  title?: string;
  /** 稳定选择器（测试与自动化用）。 */
  testId?: string;
}

/**
 * 渲染一个筛选/切换标签（默认）或只读标签（`readOnly`）。
 *
 * @param props 见 {@link ChipProps}。
 * @returns 交互态是原生 `<button>`，选中态由 `aria-pressed` 承载；只读态是 `<span>`。
 */
export function Chip({
  children,
  icon,
  tone = "plain",
  readOnly = false,
  onClick,
  active = false,
  disabled,
  title,
  testId,
}: ChipProps) {
  const iconNode = icon && <Icon name={icon} size={13} strokeWidth={2} />;

  if (readOnly) {
    return (
      <span
        className={`chip chip--${tone} chip--readonly`}
        data-readonly="true"
        title={title}
        data-testid={testId}
      >
        {iconNode}
        {children}
      </span>
    );
  }

  const isDisabled = disabled ?? !onClick;
  return (
    <button
      type="button"
      className={`chip chip--${tone}`}
      onClick={onClick}
      disabled={isDisabled}
      title={title}
      aria-pressed={active}
      data-testid={testId}
    >
      {iconNode}
      {children}
    </button>
  );
}
