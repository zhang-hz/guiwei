/**
 * iPad 横屏 / PC 应用的持久侧边栏。
 *
 * 职责：导航表面与平台输入（快捷跳转），不承载业务规则与数据查询。
 * - 导航项、顺序、角色可见性全部来自 `PRIMARY_NAV` 与 `SHELL_ENTRIES`；
 * - 所有跳转走 `usePlatformNavigate`，从桌面/平板壳层进入共享页面时固定当前设备档；
 * - 统计与成员摘要通过 `summary` 注入；未就绪时隐藏对应区域，不显示占位假数字。
 *
 * 键盘快捷键属于宽屏输入方式：⌘K / `/` 进入找物，`G` 前缀序列跳转主导航与添加页。
 * 只在宽屏壳层启用，不影响手机端输入。
 */
import { useEffect } from "react";
import { NavLink } from "react-router-dom";
import type { ApiRole } from "@guiwei/shared";

import { Icon, Logo } from "../../lib/icons";
import { avatarInitialFontSize } from "../../components/Bits";
import {
  isShellEntryVisible,
  navForSurface,
  PRIMARY_NAV,
  SIDEBAR_ACTION_ENTRIES,
  SIDEBAR_FOOTER_ENTRIES,
  SHELL_ENTRIES,
  type NavId,
  type NavItem,
  type ShellEntry,
} from "../navigation";
import { usePlatformNavigate } from "../usePlatformNavigate";
import type { ShellMemberSummary, ShellSidebarSummary } from "./shell-summary";

/**
 * 「G 之后按一下」的键位映射。
 *
 * 这里只声明「哪个键对应哪个导航 id」，目的地仍从 `PRIMARY_NAV` 读取：
 * 新增/调整导航项时不需要在壳层再抄一份路由字符串。
 */
const NAV_SHORTCUT_KEYS: Readonly<Record<NavId, string>> = {
  home: "h",
  spaces: "s",
  find: "f",
  models: "d",
  family: "m",
};

const GO_SHORTCUTS: Readonly<Record<string, string>> = {
  ...Object.fromEntries(
    PRIMARY_NAV.map((item) => [NAV_SHORTCUT_KEYS[item.id], item.to]),
  ),
  a: SHELL_ENTRIES.add.to,
};

/** 焦点在输入控件内时不拦截按键，保证搜索/表单的正常输入。 */
function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return Boolean(target.closest("input, textarea, select, [contenteditable='true']"));
}

/** 侧栏统计文案；数值由汇总注入，语义键来自导航声明。 */
function metaLabel(item: NavItem, summary: ShellSidebarSummary): string | null {
  switch (item.metaKey) {
    case "items":
      return `${summary.itemCount} 件`;
    case "cabinets":
      return `${summary.cabinetCount} 柜`;
    case "pending":
      return summary.inboxCount > 0 ? `待归位 ${summary.inboxCount}` : "无待归位";
    case "members":
      return `${summary.memberCount} 人`;
    default:
      return null;
  }
}

export function WideSidebar({
  role,
  summary,
  items = navForSurface("sidebar", role),
}: {
  role: ApiRole | null;
  summary?: ShellSidebarSummary | null;
  items?: readonly NavItem[];
}) {
  const platformNavigate = usePlatformNavigate();

  useEffect(() => {
    let pendingGo = false;
    let goTimer: number | undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      if (isTypingTarget(event.target)) return;
      const key = event.key.toLowerCase();
      if ((event.metaKey || event.ctrlKey) && key === "k") {
        event.preventDefault();
        platformNavigate(SHELL_ENTRIES.search.to);
        return;
      }
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (key === "/") {
        event.preventDefault();
        platformNavigate(SHELL_ENTRIES.search.to);
        return;
      }
      if (key === "g") {
        pendingGo = true;
        window.clearTimeout(goTimer);
        goTimer = window.setTimeout(() => {
          pendingGo = false;
        }, 900);
        return;
      }
      if (pendingGo) {
        pendingGo = false;
        window.clearTimeout(goTimer);
        const destination = GO_SHORTCUTS[key];
        if (destination) {
          event.preventDefault();
          platformNavigate(destination);
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.clearTimeout(goTimer);
    };
  }, [platformNavigate]);

  const visibleActions = SIDEBAR_ACTION_ENTRIES.filter((entry) =>
    isShellEntryVisible(entry, role),
  );
  const visibleFooter = SIDEBAR_FOOTER_ENTRIES.filter((entry) =>
    isShellEntryVisible(entry, role),
  );

  return (
    <aside className="app-sidebar" aria-label="主导航">
      <button
        className="app-sidebar__brand"
        onClick={() => platformNavigate("/")}
        title="归位 · 回首页"
      >
        <Logo size={38} />
        <span className="app-sidebar__brand-copy">
          <span className="app-sidebar__brand-name">归位</span>
          <span className="app-sidebar__brand-tag">GUIWEI · 家庭收纳</span>
        </span>
      </button>

      <nav className="app-sidebar__nav">
        <span className="app-sidebar__section-label">浏览</span>
        {items.map((tab) => (
          <NavLink
            key={tab.id}
            to={tab.to}
            end={tab.end}
            title={tab.label}
            className="app-sidebar__link"
          >
            {({ isActive }) => (
              <>
                <span className="app-sidebar__icon">
                  <Icon name={tab.icon} size={20} strokeWidth={isActive ? 2.1 : 1.8} />
                </span>
                <span className="app-sidebar__label">{tab.label}</span>
                {summary && (
                  <span className="app-sidebar__meta">{metaLabel(tab, summary) ?? ""}</span>
                )}
              </>
            )}
          </NavLink>
        ))}
      </nav>

      <div className="app-sidebar__actions">
        {visibleActions.map((entry) => (
          <SidebarAction key={entry.id} entry={entry} onNavigate={platformNavigate} />
        ))}
      </div>

      <div className="app-sidebar__grow" />

      {summary && (
        <div className="app-sidebar__members">
          <span className="app-sidebar__section-label">成员</span>
          <button
            className="app-sidebar__member"
            onClick={() => platformNavigate("/family")}
            title="家庭成员"
          >
            <span className="app-sidebar__member-stack">
              <MemberStack members={summary.members} size={25} />
            </span>
            {summary.members[0] && (
              <span className="app-sidebar__member-single">
                <MemberAvatar member={summary.members[0]} size={30} />
              </span>
            )}
            <span className="app-sidebar__member-copy">
              <span className="app-sidebar__member-name">{summary.familyName}</span>
              <span className="app-sidebar__member-meta">
                {summary.memberCount} 位成员
              </span>
            </span>
          </button>
        </div>
      )}

      <div className="app-sidebar__shortcuts">
        <span className="app-sidebar__section-label">快捷键</span>
        <div className="app-sidebar__shortcut">
          <kbd>⌘K</kbd>
          <span>搜索</span>
        </div>
        <div className="app-sidebar__shortcut">
          <kbd>G</kbd>
          <kbd>H</kbd>
          <span>首页</span>
        </div>
        <div className="app-sidebar__shortcut">
          <kbd>G</kbd>
          <kbd>S</kbd>
          <span>空间</span>
        </div>
      </div>

      <div className="app-sidebar__foot">
        {visibleFooter.map((entry) => (
          <button
            key={entry.id}
            className="app-sidebar__foot-link"
            onClick={() => platformNavigate(entry.to)}
            title={entry.label}
          >
            <Icon name={entry.icon} size={17} strokeWidth={1.9} />
            <span className="app-sidebar__label">{entry.label}</span>
            {entry.id === "manage" && <span className="app-sidebar__meta">PC</span>}
          </button>
        ))}
      </div>
    </aside>
  );
}

/** 操作入口按钮：添加使用实心强调样式，搜索使用玻璃样式，与既有视觉一致。 */
function SidebarAction({
  entry,
  onNavigate,
}: {
  entry: ShellEntry;
  onNavigate: (to: string) => void;
}) {
  const isAdd = entry.id === "add";
  return (
    <button
      className={isAdd ? "app-sidebar__add" : "app-sidebar__search"}
      onClick={() => onNavigate(entry.to)}
      title={entry.label}
    >
      <Icon name={entry.icon} size={isAdd ? 19 : 18} strokeWidth={isAdd ? 2.4 : 2} />
      <span className="app-sidebar__label">{entry.label}</span>
      {isAdd ? (
        <kbd className="app-sidebar__kbd">G A</kbd>
      ) : (
        <kbd className="app-sidebar__kbd">/</kbd>
      )}
    </button>
  );
}

/** 单个成员头像：只渲染摘要字段，样式复用既有头像 token。 */
function MemberAvatar({ member, size }: { member: ShellMemberSummary; size: number }) {
  return (
    <span
      className="avatar"
      style={{
        width: size,
        height: size,
        background: `linear-gradient(150deg, ${member.color}, color-mix(in oklab, ${member.color} 68%, #2b1d12))`,
        fontSize: avatarInitialFontSize(size),
      }}
      title={member.displayName}
    >
      {member.initial}
    </span>
  );
}

/** 成员头像叠放：最多展示 4 位，避免侧栏宽度随成员数增长。 */
function MemberStack({
  members,
  size,
}: {
  members: readonly ShellMemberSummary[];
  size: number;
}) {
  return (
    <span className="avatar-stack">
      {members.slice(0, 4).map((member, index) => (
        <span key={member.id} style={{ marginLeft: index === 0 ? 0 : -size * 0.3 }}>
          <MemberAvatar member={member} size={size} />
        </span>
      ))}
    </span>
  );
}
