/**
 * StatBlock：数值 + 标签的统计块。
 *
 * 单一视觉实现：四列、顶部细分隔线，数字在上、标签在下；概览/设置类页面
 * 直接消费（Family 首屏、Spaces 概览），不再为单个页面保留第二套 tile 视觉。
 */
import type { ReactNode } from "react";

export interface StatItem {
  key: string;
  label: string;
  value?: ReactNode;
}

export interface StatBlockProps {
  items: readonly StatItem[];
  testId?: string;
  className?: string;
}

export function StatBlock({ items, testId, className = "" }: StatBlockProps) {
  return (
    <dl className={`stat-block ${className}`.trim()} data-testid={testId}>
      {items.map((item) => (
        <div key={item.key} className="stat-block__item">
          <dt className="stat-block__label">{item.label}</dt>
          <dd className="stat-block__value">{item.value ?? "—"}</dd>
        </div>
      ))}
    </dl>
  );
}
