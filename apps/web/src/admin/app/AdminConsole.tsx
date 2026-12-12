/**
 * 管理台壳层：深色侧栏 + 固定标题行 + 唯一滚动内容区 + 底部状态栏 + 桌面浮层。
 *
 * 定位：`/admin` 是同一 SPA 内的独立入口路由表面，挂在根 Provider（会话/查询/数据源/外观）
 * 与根 `SessionGate`/`RoleGuard` 之后；本壳层不渲染设备壳，也不重复会话与权限判断。
 *
 * 布局契约：
 * - 文档与 body 不滚动；`.adm-content[data-scroll-root]` 是唯一纵向滚动根；
 * - 标题行与状态栏固定，侧栏自身可滚动；
 * - Inspector 由视图渲染，portal 到 `.adm-inspector-slot`（第三列；<1280 自动变覆盖抽屉）；
 * - 命令面板/帮助/对话框 portal 到 `[data-admin-console]`，绝对定位覆盖整台，不用 fixed。
 *
 * 键盘契约：壳体只注册一次全局键盘（use-admin-hotkeys），视图通过 admin-runtime
 * 注册行控制器/命令/状态；输入框聚焦与输入法组合期间不劫持单键快捷键。
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";

import { Icon, Logo } from "../../lib/icons";
import { Segmented } from "../../components/Overlays";
import { Button } from "../../components/ui";
import { KeyCap } from "../../components/desktop/KeyCap";
import { CommandPalette } from "../../components/desktop/CommandPalette";
import { ShortcutHelp } from "../../components/desktop/ShortcutHelp";
import { ToastHost } from "../../components/desktop/ToastHost";
import { useSession } from "../../app/providers/SessionProvider";
import { useSurfaceTheme } from "../../app/shell/use-surface-theme";
import { usePlatformNavigate } from "../../platform/usePlatformNavigate";
import { useAdminStatsQuery } from "../../features/admin/queries";
import { ROLE_LABELS } from "../../features/family/model";
import {
  AdminRuntimeProvider,
  adminToast,
  findAdminCommand,
  useAdminCommands,
  useAdminRuntimeSnapshot,
  type AdminCommand,
} from "./admin-runtime";
import { ADMIN_DENSITY_LABELS, ADMIN_DENSITY_OPTIONS, useAdminDensity } from "./density";
import { applyAdminAppearance } from "./admin-preferences";
import {
  ADMIN_NAV_GROUPS,
  ADMIN_VIEWS,
  ADMIN_VIEWS_BY_ID,
  adminViewPath,
  matchAdminViewPath,
  viewsInGroup,
  type AdminViewMeta,
} from "./route-model";
import { ADMIN_SHORTCUT_GROUPS } from "./shortcuts";
import { formatClock as formatClockText } from "../../lib/datetime";
import { useOnlineStatus } from "../../lib/use-online-status";
import { useAdminHotkeys } from "./use-admin-hotkeys";
import "../../styles/layout-primitives.css";
import "../styles/base.css";
import "../styles/shell.css";

/** 状态栏与侧栏共用的小时:分钟文案；唯一实现在 `lib/datetime`。 */
function formatClock(timestamp: number): string {
  return formatClockText(new Date(timestamp));
}

/**
 * 窄窗口提示的生效条件：粗指针设备（手机/平板）且窗口宽度小于桌面档。
 *
 * 管理台是 PC 键鼠工作台，手机/平板上用提示页说明需要桌面设备；而 PC 浏览器
 * 缩放 200%（CSS 视口 ≈720）属于「细指针 + 窄窗口」，必须正常渲染 4 列表格，
 * 不能用整页提示阻断（spec §13.4/§13.6）。因此判定键是输入方式而不是纯宽度。
 */
const NARROW_DESKTOP_QUERY = "(pointer: coarse) and (max-width: 1023px)";

/** 订阅「粗指针 + 窄窗口」媒体查询；jsdom/SSR 无 matchMedia 时按 false（不阻断）。 */
function useNarrowDesktopGate(): boolean {
  const [matches, setMatches] = useState(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
    return window.matchMedia(NARROW_DESKTOP_QUERY).matches;
  });
  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const media = window.matchMedia(NARROW_DESKTOP_QUERY);
    const sync = () => setMatches(media.matches);
    sync();
    media.addEventListener("change", sync);
    return () => media.removeEventListener("change", sync);
  }, []);
  return matches;
}

// 在线状态只保留 `lib/use-online-status` 一个实现（状态栏据此展示「离线 · 只读」）。
/** 侧栏导航项的状态徽标：只表达可行动数量（低库存），0 不渲染。 */
function useNavCounts(): (view: AdminViewMeta) => number | null {
  const statsQuery = useAdminStatsQuery();
  const lowStock = statsQuery.data?.counts.lowStock ?? 0;
  return (view) => {
    if (view.id === "low-stock" && lowStock > 0) return lowStock;
    return null;
  };
}

/** 侧栏与状态栏共用的成员展示信息。 */
function useMemberSummary() {
  const { session } = useSession();
  const displayName = session?.user.displayName?.trim() || "管理员";
  const familyRole = session?.family?.role ?? null;
  return {
    displayName,
    initial: Array.from(displayName)[0] ?? "归",
    roleLabel: familyRole ? ROLE_LABELS[familyRole] : "",
    familyName: session?.family?.name?.trim() || "家庭空间",
  };
}

/** 侧栏：品牌 / 家庭工作区卡 / 四组导航 / 用户卡与返回客户端。 */
function AdminSidebar({
  countFor,
  inert,
}: {
  countFor: (view: AdminViewMeta) => number | null;
  /** <1024 时最小宽度提示页覆盖工作台，侧栏对辅助技术/键盘隐藏。 */
  inert?: boolean;
}) {
  // 跨壳层（管理台 → 客户端）跳转必须走平台导航，避免落回错误设备档。
  const navigateClient = usePlatformNavigate();
  const member = useMemberSummary();

  return (
    <aside className="adm-sidebar" aria-label="管理台导航" inert={inert || undefined}>
      <div className="adm-brand">
        <Logo size={34} className="adm-brand__mark" />
        <div className="adm-brand__copy">
          <strong className="adm-brand__title">归位</strong>
          <span className="adm-brand__caption u-clamp-1">GUIWEI · 管理控制台</span>
        </div>
      </div>

      <button
        type="button"
        className="adm-workspace"
        data-testid="admin-workspace"
        title="查看当前家庭信息（管理台只包含一个家庭空间）"
        onClick={() =>
          adminToast.info(
            `当前家庭：${member.familyName}`,
            `${member.displayName}${member.roleLabel ? `（${member.roleLabel}）` : ""} · 全部空间`,
          )
        }
      >
        <span className="adm-workspace__avatar" aria-hidden="true">
          {Array.from(member.familyName)[0] ?? "家"}
        </span>
        <span className="adm-workspace__text">
          <b className="u-clamp-1" title={member.familyName}>{member.familyName}</b>
          <span className="u-clamp-1">{member.roleLabel ? `${member.roleLabel} · 全部空间` : "全部空间"}</span>
        </span>
        <Icon name="chevronDown" size={14} strokeWidth={1.9} />
      </button>

      <nav className="adm-nav" data-testid="admin-nav">
        {ADMIN_NAV_GROUPS.map((group) => (
          <div className="adm-nav__group" key={group.id} data-testid={`admin-nav-group-${group.id}`}>
            <span className="adm-nav__group-label">{group.label}</span>
            {viewsInGroup(group.id).map((view) => {
              const count = countFor(view);
              return (
                <NavLink
                  key={view.id}
                  to={adminViewPath(view)}
                  end={view.path === ""}
                  className="adm-nav__item"
                  data-testid={`admin-nav-${view.id}`}
                >
                  <Icon name={view.icon} size={17} strokeWidth={1.9} />
                  <span className="adm-nav__label u-clamp-1">{view.label}</span>
                  {count !== null ? (
                    <span className="adm-nav__badge" data-tone="warn">
                      {count > 99 ? "99+" : count}
                    </span>
                  ) : null}
                </NavLink>
              );
            })}
          </div>
        ))}
      </nav>

      <div className="adm-sidebar__foot">
        <div className="adm-sidebar__hints" aria-label="键盘快捷键">
          <span>
            <KeyCap>⌘K</KeyCap> 命令
          </span>
          <span>
            <KeyCap>J</KeyCap>
            <KeyCap>K</KeyCap> 选行
          </span>
          <span>
            <KeyCap>?</KeyCap> 快捷键
          </span>
        </div>

        <div className="adm-account">
          <span className="adm-account__avatar" aria-hidden="true">
            {member.initial}
          </span>
          <span className="adm-account__text">
            <b className="u-clamp-1" title={member.displayName}>{member.displayName}</b>
            <span className="u-clamp-1">{member.roleLabel ? `${member.roleLabel} · 已登录` : "已登录"}</span>
          </span>
          <button
            type="button"
            className="adm-account__exit"
            onClick={() => navigateClient("/")}
            title="返回客户端（整页离开管理台）"
            data-testid="admin-back-to-client"
          >
            <Icon name="external" size={14} strokeWidth={1.9} />
            <span>返回客户端</span>
          </button>
        </div>
        <p className="adm-sidebar__version">管理台 · PC 键鼠</p>
      </div>
    </aside>
  );
}

/** G 序列等待态：把隐式前缀键状态显示出来，并列出可接视图键。 */
function AdminSequenceHint() {
  const keys = ADMIN_VIEWS.filter((view) => view.sequence !== "")
    .map((view) => view.sequence.toUpperCase())
    .join(" ");
  return (
    <span className="adm-sequence-hint" role="status" aria-live="polite" data-testid="admin-sequence-hint">
      <KeyCap>G</KeyCap>
      <span>等待视图键</span>
      <span className="adm-sequence-hint__keys">{keys}</span>
    </span>
  );
}

/** 壳层内部实现：在 AdminRuntimeProvider 内读取运行时快照。 */
function AdminConsoleShell() {
  // 管理台是固定纸面表面：与设备壳共用同一个表面同步点（根节点 data-surface + theme-color），
  // 离开取景页进入管理台时把页面外底色恢复为纸面，避免残留上一屏的深色条带。
  useSurfaceTheme("paper");
  const location = useLocation();
  const navigate = useNavigate();
  // 管理台内部视图切换用 react-router；离开管理台回客户端必须走平台导航。
  const navigateClient = usePlatformNavigate();
  const activeView = matchAdminViewPath(location.pathname) ?? ADMIN_VIEWS_BY_ID.overview;
  const member = useMemberSummary();
  const countFor = useNavCounts();
  const statsQuery = useAdminStatsQuery();
  const online = useOnlineStatus();
  const { density, setDensity } = useAdminDensity();
  const runtime = useAdminRuntimeSnapshot();
  const commands = useAdminCommands();
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const contentRef = useRef<HTMLElement | null>(null);
  const titleRef = useRef<HTMLHeadingElement | null>(null);
  const previousViewIdRef = useRef(activeView.id);
  const [clock, setClock] = useState(() => formatClock(Date.now()));
  // 最小宽度提示页需要展示当前窗口宽度；只在窄窗口有意义，但 resize 监听成本极低。
  const [viewportWidth, setViewportWidth] = useState(() =>
    typeof window === "undefined" ? 1024 : window.innerWidth,
  );

  const { sequence } = useAdminHotkeys({
    rows: runtime.rows,
    commands,
    paletteOpen,
    helpOpen,
    onTogglePalette: () => setPaletteOpen((open) => !open),
    onClosePalette: () => setPaletteOpen(false),
    onOpenHelp: () => setHelpOpen(true),
    onCloseHelp: () => setHelpOpen(false),
    onNavigateView: (view) => navigate(adminViewPath(ADMIN_VIEWS_BY_ID[view])),
  });

  // 本机外观偏好只在进入管理台时应用一次；设置页修改后由偏好模块即时写 dataset。
  useEffect(() => {
    applyAdminAppearance();
  }, []);

  // 标题、滚动与焦点：视图切换回顶并把焦点交给视图标题；文档标题随视图更新。
  useEffect(() => {
    const content = contentRef.current;
    if (content) content.scrollTop = 0;
    const changed = previousViewIdRef.current !== activeView.id;
    previousViewIdRef.current = activeView.id;
    document.title = `管理台 · ${activeView.title} · 归位`;
    if (changed) titleRef.current?.focus({ preventScroll: true });
  }, [activeView.id, activeView.title]);

  // 状态栏时钟：分钟级刷新即可，不驱动其它渲染。
  useEffect(() => {
    const timer = window.setInterval(() => setClock(formatClock(Date.now())), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  // 窄窗口提示页展示当前窗口宽度，避免用户不知道还差多少；resize 监听成本极低。
  useEffect(() => {
    const onResize = () => setViewportWidth(window.innerWidth);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  const groupLabel =
    ADMIN_NAV_GROUPS.find((group) => group.id === activeView.group)?.label ?? "";
  const exportCommand = findAdminCommand(commands, "export");
  const selectedCount = runtime.status?.selectedCount ?? runtime.rows?.selectedCount ?? 0;
  const countText =
    runtime.status?.count ?? (runtime.rows ? `共 ${runtime.rows.rowCount} 行` : null);

  // 同步状态：视图未上报时按查询状态与浏览器在线状态推断，避免状态栏空白。
  const syncState: "synced" | "syncing" | "failed" | "offline" =
    runtime.status?.sync ??
    (!online ? "offline" : statsQuery.isFetching ? "syncing" : "synced");
  const syncLabel =
    syncState === "synced"
      ? "已同步"
      : syncState === "syncing"
        ? "同步中"
        : syncState === "failed"
          ? "同步失败"
          : "离线 · 只读";
  const syncedAt =
    runtime.status?.syncedAt ??
    (syncState === "synced" && statsQuery.dataUpdatedAt
      ? formatClock(statsQuery.dataUpdatedAt)
      : null);

  // 壳层全局命令：帮助、密度切换、返回客户端；与视图命令一起进入命令面板。
  const globalCommands = useMemo<AdminCommand[]>(() => {
    const densityValues = ["compact", "standard", "comfortable"] as const;
    const nextDensity =
      densityValues[(densityValues.indexOf(density) + 1) % densityValues.length] ??
      "standard";
    return [
      {
        id: "open-help",
        label: "查看键盘快捷键",
        group: "全局",
        icon: "sliders",
        keys: ["?"],
        run: () => setHelpOpen(true),
      },
      {
        id: "cycle-density",
        label: `切换表格密度（当前：${ADMIN_DENSITY_LABELS[density]}）`,
        group: "全局",
        icon: "list",
        keywords: "密度 compact standard comfortable",
        run: () => setDensity(nextDensity),
      },
      {
        id: "back-to-client",
        label: "返回客户端",
        group: "全局",
        icon: "external",
        run: () => navigateClient("/"),
      },
    ];
  }, [density, navigateClient, setDensity]);

  const paletteCommands = useMemo(
    () => [...commands, ...globalCommands],
    [commands, globalCommands],
  );

  // 粗指针 + 窄窗口：提示页覆盖工作台，底层主区设为 inert，避免 Tab 落到被遮住的控件。
  // PC 缩放（细指针 + 窄视口）不触发，走正常 4 列布局 + 表格容器内横滚。
  const narrowViewport = useNarrowDesktopGate();

  return (
    <div
      className="adm-console"
      data-admin-console
      data-view={activeView.id}
      data-admin-view={activeView.id}
      data-route-key={location.key}
      data-testid="admin-console"
    >
        <AdminSidebar countFor={countFor} inert={narrowViewport} />

        <div className="adm-main" inert={narrowViewport || undefined}>
          <header className="adm-header" data-testid="admin-header">
            <div className="adm-header__lead">
              <nav className="adm-breadcrumb" aria-label="面包屑" data-testid="admin-breadcrumb">
                <button
                  type="button"
                  className="adm-breadcrumb__link"
                  onClick={() => navigate("/admin")}
                >
                  管理台
                </button>
                <span className="adm-breadcrumb__sep" aria-hidden="true">
                  /
                </span>
                <span>{groupLabel}</span>
                <span className="adm-breadcrumb__sep" aria-hidden="true">
                  /
                </span>
                <span aria-current="page">{activeView.label}</span>
              </nav>

              <div className="adm-header__titleline">
                <h1
                  ref={titleRef}
                  className="adm-header__title"
                  data-testid="admin-view-title"
                  tabIndex={-1}
                >
                  {activeView.title}
                </h1>
                {sequence ? <AdminSequenceHint /> : null}
              </div>
              <p className="adm-header__caption" title={activeView.caption}>
                {activeView.caption}
              </p>
              {countText ? (
                <p className="adm-header__count" data-testid="admin-view-count">
                  {countText}
                </p>
              ) : null}
            </div>

            {/* 头部动作边界：只保留全局动作（命令/密度/帮助/导出）。
                批量与视图主操作属于视图工具栏（设计 06 §3.3/§4），壳层不重复提供入口。 */}
            <div className="adm-header__actions">
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setPaletteOpen(true)}
                title="打开命令面板（⌘K / Ctrl+K）"
                ariaHasPopup="dialog"
                ariaExpanded={paletteOpen}
                testId="admin-command-open"
              >
                <Icon name="search" size={15} strokeWidth={1.9} />
                命令
                <KeyCap>⌘K</KeyCap>
              </Button>

              <div className="adm-header__action adm-density" data-testid="admin-density">
                <span className="adm-density__label">密度</span>
                <Segmented
                  options={[...ADMIN_DENSITY_OPTIONS]}
                  value={density}
                  onChange={setDensity}
                />
              </div>

              <Button
                variant="ghost"
                size="sm"
                onClick={() => setHelpOpen(true)}
                title="键盘快捷键帮助（?）"
                ariaHasPopup="dialog"
                ariaExpanded={helpOpen}
                testId="admin-toolbar-help"
              >
                <span className="adm-header__help-mark" aria-hidden="true">
                  ?
                </span>
                快捷键
              </Button>

              {activeView.exportable === false ? null : (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => exportCommand?.run()}
                  disabled={!exportCommand}
                  title={
                    exportCommand
                      ? "导出当前筛选（⌘E / Ctrl+E）"
                      : "当前视图没有可导出的内容"
                  }
                  testId="admin-export"
                >
                  <Icon name="download" size={15} strokeWidth={1.9} />
                  导出数据包
                  <KeyCap>⌘E</KeyCap>
                </Button>
              )}
            </div>
          </header>

          <main
            className="adm-content"
            data-scroll-root
            data-testid="admin-content"
            ref={contentRef}
          >
            <Outlet />
          </main>

          <footer
            className="adm-statusbar"
            data-state={
              syncState === "offline" ? "offline" : syncState === "failed" ? "failed" : "online"
            }
            data-testid="admin-statusbar"
          >
            <span className="adm-statusbar__hints">
              <KeyCap>J</KeyCap>
              <KeyCap>K</KeyCap> 选行
              <span className="adm-statusbar__dot" aria-hidden="true">
                ·
              </span>
              <KeyCap>Space</KeyCap> 勾选
              <span className="adm-statusbar__dot" aria-hidden="true">
                ·
              </span>
              <KeyCap>Enter</KeyCap> 打开
              <span className="adm-statusbar__dot" aria-hidden="true">
                ·
              </span>
              <KeyCap>?</KeyCap> 快捷键
            </span>

            <span className="adm-statusbar__count" aria-live="polite" data-testid="admin-status-count">
              {countText ?? activeView.caption}
              {selectedCount > 0 ? ` · 已选 ${selectedCount}` : ""}
              {runtime.status?.loading ? " · 加载中" : ""}
            </span>

            <span className="adm-statusbar__meta">
              <span
                className="adm-statusbar__sync"
                data-state={syncState}
                data-testid="admin-status-sync"
                title={runtime.status?.hint ?? "数据同步状态"}
              >
                <span className="adm-statusbar__sync-dot" aria-hidden="true" />
                {syncLabel}
                {syncedAt ? ` · ${syncedAt}` : ""}
              </span>
              <span className="adm-statusbar__member">
                {member.displayName}
                {member.roleLabel ? ` · ${member.roleLabel}` : ""}
              </span>
              <span className="adm-statusbar__clock" aria-label="当前时间">
                {clock}
              </span>
            </span>
          </footer>
        </div>

        {/* Inspector 挂载列：视图用 DesktopInspector portal 到这里，空时通过 CSS 收起列。 */}
        <div className="adm-inspector-slot" data-admin-inspector-slot />

        <CommandPalette
          open={paletteOpen}
          commands={paletteCommands}
          onClose={() => setPaletteOpen(false)}
        />
        <ShortcutHelp
          open={helpOpen}
          groups={ADMIN_SHORTCUT_GROUPS}
          onClose={() => setHelpOpen(false)}
        />
        <ToastHost />

        {/* 粗指针窄窗口提示：手机/平板不提供管理台移动布局；PC 窗口缩放（细指针）不出现。 */}
        <div
          className="adm-width-gate"
          role="dialog"
          aria-modal="true"
          aria-labelledby="adm-width-gate-title"
          data-testid="admin-desktop-required"
        >
          <div className="adm-width-gate__card">
            <span className="adm-width-gate__mark" aria-hidden="true">
              归位
            </span>
            <h2 className="adm-width-gate__title" id="adm-width-gate-title">
              管理台需要桌面浏览器
            </h2>
            <p className="adm-width-gate__description">
              当前窗口宽度{" "}
              <span className="adm-width-gate__width">{viewportWidth}px</span>
              ，管理台按 PC 键鼠操作设计，需要 1024px 以上的桌面窗口。请改用桌面设备访问，或在桌面浏览器放大窗口。
            </p>
            <div className="adm-width-gate__actions">
              <Button
                variant="primary"
                onClick={() => navigateClient("/")}
                testId="admin-desktop-required-back"
              >
                返回客户端
              </Button>
            </div>
          </div>
        </div>
    </div>
  );
}

/** 管理台壳层入口：运行时 Provider 包在壳层外层，视图切换不重建 store。 */
export function AdminConsole() {
  return (
    <AdminRuntimeProvider>
      <AdminConsoleShell />
    </AdminRuntimeProvider>
  );
}
