/**
 * FamilySection：家庭页各区块的统一外壳。
 *
 * 只负责把 CardSection 的折叠状态、卡头动作、锚点与 testid 串起来；具体设置项与
 * 业务动作仍留在各自区块文件，避免页面根组件重新长成第二个表单。
 */
import type { ReactNode } from "react";

import { CardSection } from "../../../components/layout";

export interface FamilySectionProps {
  id: string;
  testId: string;
  title: string;
  hint: string;
  /** 卡头右侧的唯一动作（例如成员卡的「邀请家人」）。 */
  action?: ReactNode;
  summary?: ReactNode;
  variant?: "card" | "plain" | "panel";
  collapsible?: boolean;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  children: ReactNode;
}

export function FamilySection({
  id,
  testId,
  title,
  hint,
  action,
  summary,
  variant = "card",
  collapsible = false,
  open,
  onOpenChange,
  children,
}: FamilySectionProps) {
  return (
    <CardSection
      id={id}
      testId={testId}
      title={title}
      hint={hint}
      action={action}
      summary={summary}
      variant={variant}
      collapsible={collapsible}
      open={open}
      onOpenChange={onOpenChange}
    >
      {children}
    </CardSection>
  );
}
