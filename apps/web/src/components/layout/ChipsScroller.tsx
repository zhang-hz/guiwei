/** ChipsScroller：横向选项的唯一样式入口；选项 ≥5 或宽度不定时使用。 */
import type { ReactNode } from "react";

export interface ChipsScrollerProps {
  /** 无障碍标签，例如「容量默认件位」。 */
  label: string;
  children: ReactNode;
  /** 边缘渐隐底色：页面背景用 page，卡片内用 card。 */
  fade?: "page" | "card";
  testId?: string;
}

export function ChipsScroller({
  label,
  children,
  fade = "page",
  testId,
}: ChipsScrollerProps) {
  return (
    <div
      className="chips-scroller"
      data-fade={fade}
      role="group"
      aria-label={label}
      data-testid={testId}
    >
      <div className="chips-scroller__track" tabIndex={0}>
        {children}
      </div>
    </div>
  );
}
