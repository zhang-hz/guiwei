/**
 * EntryCard：可点的「图标 + 标题/说明 + 尾部动作」信息卡。
 *
 * 归属：首页特性组件（当前唯一消费方为 `screens/Home.tsx` 的模型库入口）；
 * 因为只有单页消费，按「框架内部禁止单页 DIY」约束不进 `components/layout` 出口。
 *
 * 视觉在 styles/content-blocks.css；页面只决定放在哪一行、跳到哪里。
 * `dataHref` 是可选的导航目标标注：自动化与 e2e 用它核对跳转目标，
 * 不让页面为测试再包一层按钮。
 */
import type { ReactNode } from "react";

export interface EntryCardProps {
  icon: ReactNode;
  title: string;
  caption: string;
  arrow?: ReactNode;
  onClick: () => void;
  className?: string;
  testId?: string;
  /** 导航目标（只读标注；点击行为仍由 onClick 决定）。 */
  dataHref?: string;
}

export function EntryCard({
  icon,
  title,
  caption,
  arrow,
  onClick,
  className = "",
  testId,
  dataHref,
}: EntryCardProps) {
  return (
    <button
      className={`entry-card ${className}`.trim()}
      type="button"
      onClick={onClick}
      data-testid={testId}
      data-href={dataHref}
    >
      <span className="entry-card__icon">{icon}</span>
      <span className="entry-card__body">
        <span className="entry-card__title">{title}</span>
        <span className="entry-card__hint">{caption}</span>
      </span>
      {arrow && <span className="entry-card__arrow">{arrow}</span>}
    </button>
  );
}
