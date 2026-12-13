/**
 * ShellFab：壳层固定添加入口（FAB）。
 *
 * 显隐由路由表 `shellEntry` 声明 + 角色可见性决定，组件本身不读取当前路径；
 * 文案、图标、目标都来自 `SHELL_ENTRIES` 的单一导航声明。
 */
import { useNavigate } from "react-router-dom";

import { Icon } from "../../lib/icons";
import type { ShellEntry } from "../../platform/navigation";

export function ShellFab({ entry }: { entry: ShellEntry }) {
  const navigate = useNavigate();
  return (
    <button
      className="shell-fab glass glass--accent glass--bar"
      onClick={() => navigate(entry.to)}
      aria-label={entry.label}
    >
      <Icon name={entry.icon} size={21} strokeWidth={2.4} />
      <span>{entry.label}</span>
    </button>
  );
}
