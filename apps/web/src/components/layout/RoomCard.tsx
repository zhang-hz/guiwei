/**
 * RoomCard：房间插画 + 名称 + 柜子数的可点卡片。
 *
 * 消费者：首页「房间」网格、空间页「房间」网格。调用方只给房间域名数据
 * （tint/tintSoft 来自房间色，glyph 来自等距插画），不在这里判断页面或路由。
 * 视觉在 L1 `styles/content-blocks.css` 的 `.room-card` 块。
 */
import type { CSSProperties, ReactNode } from "react";

export interface RoomCardProps {
  name: string;
  /** 次要说明（柜子数、备注等），单行截断，省略时由 title 提供全文。 */
  meta: string;
  /** 房间主色，CSS 变量 `--tint`（来自领域数据，不是页面视觉决策）。 */
  tint: string;
  /** 房间浅色，CSS 变量 `--tint-soft`。 */
  tintSoft: string;
  glyph: ReactNode;
  onClick: () => void;
  className?: string;
  testId?: string;
}

export function RoomCard({
  name,
  meta,
  tint,
  tintSoft,
  glyph,
  onClick,
  className = "",
  testId,
}: RoomCardProps) {
  return (
    <button
      className={`room-card ${className}`.trim()}
      type="button"
      style={{ ["--tint" as string]: tint, ["--tint-soft" as string]: tintSoft } as CSSProperties}
      onClick={onClick}
      data-testid={testId}
    >
      <span className="room-card__glyph">{glyph}</span>
      <span className="room-card__name" title={name}>
        {name}
      </span>
      <span className="room-card__meta" title={meta}>
        {meta}
      </span>
    </button>
  );
}
