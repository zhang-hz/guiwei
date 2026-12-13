import type { ReactNode } from "react";
import type { IconName } from "../lib/icons";
import { Icon } from "../lib/icons";
import type { Member } from "../data/model";

/**
 * 旧聚合入口的兼容出口：SectionHeader / Chip 由 components/layout 实现，这里保留再导出。
 *
 * 新代码直接从 `components/layout` 导入；Avatar/AvatarStack/IconCircle/EmptyState/MetaRow
 * 等仍被页面直接消费的小件继续由此导出。
 * 依赖方向：components/Bits → components/layout（单向），不得反向依赖页面。
 */
export { SectionHeader, type SectionHeaderProps } from "./layout/SectionHeader";
export { Chip, type ChipProps, type ChipTone } from "./layout/Chip";



/**
 * 头像首字母字号：只允许角色字号 token，避免运行期出现 13px 等非角色档位。
 *
 * 尺寸分档以「头像本身能否容纳 14px 首字母」为准：≥36 用 label（14），否则 caption（12）。
 *
 * @param size 头像边长（pt）。
 * @returns CSS 字号值（`var(--text-label)` 或 `var(--text-caption)`）。
 */
export function avatarInitialFontSize(size: number): string {
  return size >= 36 ? "var(--text-label)" : "var(--text-caption)";
}

export function Avatar({
  member,
  size = 36,
  className,
}: {
  member: Member;
  size?: number;
  className?: string;
}) {
  return (
    <span
      className={`avatar ${className ?? ""}`}
      style={{
        width: size,
        height: size,
        background: `linear-gradient(150deg, ${member.color}, color-mix(in oklab, ${member.color} 68%, #2b1d12))`,
        // 头像首字母是装饰性比例字号，但字号档位必须来自七档角色 token（12/14），
        // 不产生 10/11/13px 等中间档；大头像用 label、叠放/小头像用 caption。
        fontSize: avatarInitialFontSize(size),
      }}
      title={member.name}
    >
      {member.initial}
    </span>
  );
}

export function AvatarStack({ members, size = 30 }: { members: Member[]; size?: number }) {
  return (
    <span className="avatar-stack">
      {members.slice(0, 4).map((member, index) => (
        <span key={member.id} style={{ marginLeft: index === 0 ? 0 : -size * 0.3 }}>
          <Avatar member={member} size={size} />
        </span>
      ))}
    </span>
  );
}

export function IconCircle({
  icon,
  label,
  onClick,
  tone = "plain",
  size = 40,
}: {
  icon: IconName;
  label: string;
  onClick?: () => void;
  tone?: "plain" | "glass" | "accent";
  size?: number;
}) {
  const cls = tone === "glass" ? "icon-circle glass glass-interactive" : "icon-circle";
  return (
    <button
      className={`${cls} icon-circle--${tone}`}
      style={{ width: size, height: size }}
      onClick={onClick}
      aria-label={label}
    >
      <Icon name={icon} size={size * 0.46} strokeWidth={1.9} />
    </button>
  );
}

export function EmptyState({
  icon,
  title,
  caption,
  action,
}: {
  icon: IconName;
  title: string;
  caption?: string;
  action?: ReactNode;
}) {
  return (
    <div className="empty-state">
      <div className="empty-state__glyph">
        <Icon name={icon} size={30} strokeWidth={1.5} />
      </div>
      <div className="empty-state__title">{title}</div>
      {caption && <div className="empty-state__caption">{caption}</div>}
      {action}
    </div>
  );
}

export function MetaRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="meta-row">
      <span className="meta-row__label">{label}</span>
      <span className="meta-row__value">{children}</span>
    </div>
  );
}
