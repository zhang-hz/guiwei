import type { MouseEvent, ReactNode } from "react";
import { Icon } from "../lib/icons";

export function NavBar({
  title,
  subtitle,
  onBack,
  right,
  floating = true,
}: {
  title?: string;
  subtitle?: string;
  onBack?: () => void;
  right?: ReactNode;
  floating?: boolean;
}) {
  return (
    <header className={`navbar ${floating ? "navbar--floating" : ""}`}>
      <button className="nav-circle glass glass-interactive" onClick={onBack} aria-label="返回">
        <Icon name="chevronLeft" size={21} strokeWidth={2.1} />
      </button>
      <div className="navbar__titles">
        {title && <div className="navbar__title">{title}</div>}
        {subtitle && <div className="navbar__subtitle">{subtitle}</div>}
      </div>
      <div className="navbar__right">{right}</div>
    </header>
  );
}

export function NavCircle({
  icon,
  label,
  onClick,
  active = false,
}: {
  icon: Parameters<typeof Icon>[0]["name"];
  label: string;
  /** 需要锚定浮层（如上下文菜单）时可读取事件目标位置。 */
  onClick?: (event: MouseEvent<HTMLButtonElement>) => void;
  active?: boolean;
}) {
  return (
    <button
      className="nav-circle glass glass-interactive"
      aria-current={active ? "page" : undefined}
      onClick={onClick}
      aria-label={label}
    >
      <Icon name={icon} size={20} strokeWidth={2} />
    </button>
  );
}
