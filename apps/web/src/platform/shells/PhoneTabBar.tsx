/**
 * iPhone 壳层的底部 TabBar。
 *
 * 设计约束：
 * - 导航项、顺序与可见性全部来自 `PRIMARY_NAV`（经 `navForSurface("tabbar")` 过滤），
 *   本组件不持有路由字符串；
 * - 只负责导航表面与激活态指示，不承载业务状态；页面滚动位置由浏览器与页面自身保持；
 * - 玻璃底板沿用既有 `.tabbar`/`.tab` 设计 token，切换动效使用共享 motion 弹簧参数。
 */
import { NavLink } from "react-router-dom";
import { motion } from "motion/react";

import { Icon } from "../../lib/icons";
import { EASE_OUT_POINTS } from "../../lib/motion";
import { navForSurface, type NavItem } from "../navigation";

export function PhoneTabBar({ items = navForSurface("tabbar") }: { items?: readonly NavItem[] }) {
  return (
    <nav className="tabbar" aria-label="主导航">
      <div className="tabbar__glass glass">
        {items.map((tab) => (
          <NavLink
            key={tab.id}
            to={tab.to}
            end={tab.end}
            className="tab"
          >
            {({ isActive }) => (
              <>
                {isActive && (
                  <motion.span
                    layoutId="tab-pill"
                    className="tab__pill"
                    transition={{ duration: 0.16, ease: EASE_OUT_POINTS }}
                  />
                )}
                <span className="tab__icon">
                  <Icon name={tab.icon} size={24} strokeWidth={isActive ? 2 : 1.8} />
                </span>
                <span className="tab__label">{tab.label}</span>
              </>
            )}
          </NavLink>
        ))}
      </div>
    </nav>
  );
}
