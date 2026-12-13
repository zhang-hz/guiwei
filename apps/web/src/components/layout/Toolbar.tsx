/** Toolbar：导航之下、滚动区之上的固定工具行（筛选、搜索、分段）。 */
import type { ReactNode } from "react";

export interface ToolbarProps {
  label: string;
  children: ReactNode;
  testId?: string;
}

export function Toolbar({ label, children, testId }: ToolbarProps) {
  return (
    <div className="toolbar" role="toolbar" aria-label={label} data-testid={testId}>
      {children}
    </div>
  );
}

/** 工具行内的一行；多行工具内容用多个 ToolbarRow，而不是在行内写 flex 包裹。 */
export function ToolbarRow({ children }: { children: ReactNode }) {
  return <div className="toolbar__row">{children}</div>;
}
