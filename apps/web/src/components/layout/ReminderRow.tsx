/**
 * ReminderRow：色点 + 标题/说明的提醒行，可选尾部控件。
 *
 * 消费者：首页「提醒」摘要（整行可点，跳提醒目标）、提醒中心「提醒规则」与
 * 「提醒偏好」（行内是开关，整行不可点）。两处共用同一行结构与视觉，
 * 页面只负责数据映射和尾部动作。视觉在 L1 `styles/content-blocks.css`。
 */
import type { ReactNode } from "react";

export interface ReminderRowProps {
  title: ReactNode;
  caption: ReactNode;
  /** 说明文字行数：默认 1 行省略；长说明（偏好/规则）用 2 行。 */
  captionLines?: 1 | 2;
  /** 说明的完整文本（说明被省略时提供 title，读屏与悬停都能拿到全文）。 */
  captionTitle?: string;
  /** 提供时整行是按钮；不提供时渲染为只读/带尾部控件的行。 */
  onClick?: () => void;
  /** 尾部控件槽（开关等）；视觉与命中区由控件自身提供。 */
  trailing?: ReactNode;
  className?: string;
  testId?: string;
}

export function ReminderRow({
  title,
  caption,
  captionLines = 1,
  captionTitle,
  onClick,
  trailing,
  className = "",
  testId,
}: ReminderRowProps) {
  const content = (
    <>
      <span className="reminder-row__dot" aria-hidden="true" />
      <span className="reminder-row__body">
        <span className="reminder-row__title" title={typeof title === "string" ? title : undefined}>
          {title}
        </span>
        <span
          className={`reminder-row__caption ${captionLines === 2 ? "u-clamp-2" : "u-clamp-1"}`}
          title={captionTitle ?? (typeof caption === "string" ? caption : undefined)}
        >
          {caption}
        </span>
      </span>
      {trailing && <span className="reminder-row__trailing">{trailing}</span>}
    </>
  );

  if (onClick) {
    return (
      <button
        className={`reminder-row ${className}`.trim()}
        type="button"
        onClick={onClick}
        data-testid={testId}
      >
        {content}
      </button>
    );
  }

  return (
    <div className={`reminder-row ${className}`.trim()} data-testid={testId}>
      {content}
    </div>
  );
}
