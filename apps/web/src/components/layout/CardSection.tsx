/**
 * CardSection：标题 + 卡片区块；替代「section-header + settings-card」的手工拼装。
 *
 * 可折叠变体把标题行变成按钮：折叠时只保留标题与一句摘要，正文卸载而不是视觉隐藏；
 * 这样低频区块不会把页面拉成长表单，也不会在折叠时继续挂载查询与表单状态。
 * 折叠状态可由调用方控制（open/onOpenChange），用于「概览主操作 → 展开并滚动到区块」。
 */
import { useId, useState, type ReactNode } from "react";

import { Icon } from "../../lib/icons";

export type CardSectionDensity = "regular" | "compact";

export interface CardSectionProps {
  title: string;
  hint?: string;
  action?: ReactNode;
  /**
   * `card`：标题在卡片外、正文单独成卡（页面区块的默认形态）；
   * `plain`：无卡片表面，标题与正文都直接落在页面上；
   * `panel`：标题、正文与操作共用同一张卡片表面，标题与内容共享水平内边距。
   * 概览这类「一张摘要卡」用 `panel`，避免标题在卡外、正文在卡内造成的左侧错位观感。
   */
  variant?: "card" | "plain" | "panel";
  /**
   * 通用密度档：compact 收紧区内间距与相邻区块间距，用于信息密集的列表/详情。
   * 至少被 Find 与物品详情复用；不得新增以页面名命名的档位。
   */
  density?: CardSectionDensity;
  children: ReactNode;
  testId?: string;
  /** 页面内锚点；概览主操作滚动到区块时使用。 */
  id?: string;
  /** 是否折叠：标题行变为可展开按钮，正文按需渲染。 */
  collapsible?: boolean;
  /** 受控展开状态；与 defaultOpen 二选一。 */
  open?: boolean;
  /** 非受控初始展开状态；默认展开，避免既有调用方行为变化。 */
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** 折叠时的摘要；未提供时退回 hint。展开时显示 hint。 */
  summary?: ReactNode;
}

export function CardSection({
  title,
  hint,
  action,
  variant = "card",
  density = "regular",
  children,
  testId,
  id,
  collapsible = false,
  open,
  defaultOpen = true,
  onOpenChange,
  summary,
}: CardSectionProps) {
  const bodyId = useId();
  const [uncontrolledOpen, setUncontrolledOpen] = useState(defaultOpen);
  const expanded = open === undefined ? uncontrolledOpen : open;
  const body = <div className="card-section__body">{children}</div>;

  const toggle = () => {
    const next = !expanded;
    if (open === undefined) setUncontrolledOpen(next);
    onOpenChange?.(next);
  };

  if (!collapsible) {
    return (
      <section
        className="card-section"
        data-variant={variant}
        data-density={density}
        data-testid={testId}
        id={id}
      >
        {/*
         * 标题与计数/说明成组靠左：标题与 hint 是同一信息（「成员」+「4 位成员」），
         * 不能用 space-between 把计数推到卡片中央，否则读者会把它当成第三段标题。
         */}
        <header className="card-section__head">
          <div className="card-section__heading">
            <h2 className="card-section__title">{title}</h2>
            {hint && <span className="card-section__hint">{hint}</span>}
          </div>
          {action}
        </header>
        {body}
      </section>
    );
  }

  const subtitle = expanded ? hint : summary ?? hint;

  return (
    <section
      className="card-section"
      data-variant={variant}
      data-density={density}
      data-testid={testId}
      data-collapsible="1"
      data-open={expanded ? "1" : "0"}
      id={id}
    >
      <header className="card-section__head card-section__head--collapsible">
        <h2 className="card-section__title">
          <button
            type="button"
            className="card-section__toggle"
            aria-expanded={expanded}
            aria-controls={bodyId}
            onClick={toggle}
          >
            <span className="card-section__toggle-text">
              <span className="card-section__toggle-label">{title}</span>
              {subtitle && <span className="card-section__toggle-summary">{subtitle}</span>}
            </span>
            <span className="card-section__chevron" aria-hidden="true">
              <Icon name="chevronDown" size={18} strokeWidth={2} />
            </span>
          </button>
        </h2>
        {action}
      </header>
      {expanded && (
        <div className="card-section__body" id={bodyId}>
          {children}
        </div>
      )}
    </section>
  );
}
