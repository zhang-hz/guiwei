/**
 * iPad 竖屏壳层的顶部标签栏。
 *
 * 遵循 iPad 应用把主导航放在顶部的范式，竖屏不使用侧边栏；横屏由 `WideSidebar`
 * 消费同一份 `PRIMARY_NAV`。添加按钮是平台输入入口，使用 `usePlatformNavigate`
 * 进入共享添加页，保证平板壳层不会落回手机设备框。
 */
import { NavLink } from "react-router-dom";
import { motion } from "motion/react";

import { Icon } from "../../lib/icons";
import { navForSurface, SHELL_ENTRIES, type NavItem } from "../navigation";
import { usePlatformNavigate } from "../usePlatformNavigate";

export function TabletTopBar({
  items = navForSurface("tablet-topbar"),
  showAdd = true,
}: {
  items?: readonly NavItem[];
  /** 添加入口按角色声明显隐：viewer 不渲染写入口（页面另有权限态兜底）。 */
  showAdd?: boolean;
}) {
  const platformNavigate = usePlatformNavigate();
  return (
    <nav className="tablet-tabbar glass" aria-label="主导航">
      <div className="tablet-tabbar__links">
        {items.map((tab) => (
          <NavLink
            key={tab.id}
            to={tab.to}
            end={tab.end}
            className="tablet-tab"
          >
            {({ isActive }) => (
              <>
                {isActive && (
                  <motion.span
                    layoutId="tablet-tab-pill"
                    className="tablet-tab__pill"
                    transition={{ type: "spring", stiffness: 420, damping: 34, mass: 0.8 }}
                  />
                )}
                <span className="tablet-tab__icon">
                  <Icon name={tab.icon} size={19} strokeWidth={isActive ? 2.1 : 1.8} />
                </span>
                <span className="tablet-tab__label">{tab.label}</span>
              </>
            )}
          </NavLink>
        ))}
      </div>
      {showAdd && (
        <button
          className="tablet-tabbar__add"
          onClick={() => platformNavigate(SHELL_ENTRIES.add.to)}
          aria-label={SHELL_ENTRIES.add.label}
          title={SHELL_ENTRIES.add.label}
        >
          <Icon name={SHELL_ENTRIES.add.icon} size={20} strokeWidth={2.2} />
        </button>
      )}
    </nav>
  );
}
