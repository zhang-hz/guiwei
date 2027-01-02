/**
 * ActionTile：图标 + 标签的行动瓦片（拍照添加、扫商品条码、新建柜子等）。
 *
 * 只接受语义色 tone；颜色/圆角/阴影在 L1 content-blocks.css，页面不写视觉。
 */
import type { ButtonHTMLAttributes, ReactNode } from "react";

export type ActionTileTone = "accent" | "sage" | "ochre" | "slate";

export interface ActionTileProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  tone: ActionTileTone;
  icon: ReactNode;
  children: ReactNode;
  /** 稳定选择器（测试与自动化用）；映射为 `data-testid`。 */
  testId?: string;
}

export function ActionTile({
  tone,
  icon,
  children,
  className = "",
  testId,
  ...rest
}: ActionTileProps) {
  return (
    <button
      className={`tile ${className}`.trim()}
      type="button"
      data-testid={testId}
      {...rest}
    >
      <span className={`tile__icon tile__icon--${tone}`}>{icon}</span>
      <span>{children}</span>
    </button>
  );
}
