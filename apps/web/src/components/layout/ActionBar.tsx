/**
 * ActionBar：页面/Sheet 的唯一操作区；inline 是内容末端，pinned 由脚手架浮动坞承载。
 *
 * 职责：主操作固定用 Button（primary + lg + block），次操作固定用 LinkButton
 * （neutral 文字动作），由组件统一尺寸、命中区与加载态；页面不再传入自己的
 * 按钮类名或高度。
 *
 * 边界：只负责操作区的结构与文案，不负责底部安全区/固定定位（由脚手架或
 * Sheet footer 承担）；不放第三个同权动作（同屏最多主 + 次）。
 *
 * 依赖方向：components/layout → components/ui → lib/icons；不得反向依赖页面。
 *
 * 关键不变量：同一操作区只有 53pt 主操作与 44pt 命中区的文字动作两档高度；
 * notice 是错误/离线原因，不是可选说明。
 */
import type { ReactNode } from "react";

import type { IconName } from "../../lib/icons";
import { Button } from "../ui/Button";
import { LinkButton } from "../ui/LinkButton";

export interface ActionBarProps {
  primary: {
    label: string;
    onClick: () => void;
    busy?: boolean;
    disabled?: boolean;
    busyLabel?: string;
    /** 主操作的语义图标；只描述动作，不引入页面视觉。 */
    icon?: IconName;
    /** 主操作色调；默认 primary，破坏性操作（删除/移除）用 danger。 */
    tone?: "primary" | "danger";
    /** 稳定选择器（测试与自动化截图用）。 */
    testId?: string;
  };
  secondary?: {
    label: string;
    onClick: () => void;
    disabled?: boolean;
    testId?: string;
    /** 确认层默认焦点放在「取消」上：浮层底座据此选择初始焦点。 */
    autoFocus?: boolean;
  };
  /** inline（默认）：内容流最后一块；pinned：由脚手架浮动坞（安全区之上）承载。 */
  variant?: "inline" | "pinned";
  /** 附加说明（错误、离线原因）。 */
  notice?: ReactNode;
  testId?: string;
}

export function ActionBar({
  primary,
  secondary,
  variant = "inline",
  notice,
  testId,
}: ActionBarProps) {
  return (
    <div className="action-bar" data-variant={variant} data-testid={testId}>
      {notice && <div className="action-bar__notice">{notice}</div>}
      <Button
        variant={primary.tone === "danger" ? "danger" : "primary"}
        size="lg"
        block
        loading={Boolean(primary.busy)}
        loadingLabel={primary.busyLabel}
        icon={primary.icon}
        onClick={primary.onClick}
        disabled={primary.disabled}
        testId={primary.testId}
      >
        {primary.label}
      </Button>
      {secondary && (
        <LinkButton
          tone="neutral"
          onClick={secondary.onClick}
          disabled={secondary.disabled}
          testId={secondary.testId}
          autoFocus={secondary.autoFocus}
        >
          {secondary.label}
        </LinkButton>
      )}
    </div>
  );
}
