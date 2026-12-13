/**
 * NotificationBell：页头通知入口 + 通知面板（手机底部 Sheet / 平板与 PC 页头锚定浮层）。
 *
 * 职责：渲染「铃铛 + 未读 badge」入口，以及按需弹出的最近通知预览（未读、全部已读、
 * 全部清空二次确认、空态、加载、错误、离线、免打扰入口、查看全部）。组件只呈现与上报意图，
 * 不查询数据、不导航、不发写请求——数据与命令由壳层适配器注入。
 *
 * 边界：
 * - 不承载通知中心页面内容（历史/筛选/提醒规则仍在 `/notifications`）；
 * - 不做自动弹出：面板只在用户点击铃铛/徽标时出现；
 * - 不渲染常驻通知条；关闭后数据仍在通知中心，未读计数不因关闭面板而变化。
 *
 * 依赖方向：components/layout → React + 共享图标 + 共享行/按钮 + 组件私有 Module；
 * 不导入 platform/app/features。
 *
 * 关键不变量：
 * - 同一页只允许一个未读计数入口：本组件是未读 badge 的唯一主展示面；
 * - 触发器 44×44 命中区，带 `aria-haspopup="dialog"`、`aria-expanded` 与含未读数的名称；
 * - 打开时焦点进入面板，Esc/外点/关闭按钮可退出，关闭后焦点归还铃铛；
 * - 手机走 Sheet（模态语义），平板/PC 走页头锚定浮层（非模态、不锁滚动）；
 * - 「全部清空」是不可逆动作：面板按钮只打开共享确认层（默认焦点在取消），确认后才调用注入命令，
 *   失败时确认层保持打开并内联说明，不关闭面板、不弹阻塞 Toast。
 */
import { useEffect, useId, useRef, useState, type ReactNode } from "react";

import { Icon, type IconName } from "../../lib/icons";
import { IconButton } from "../ui/IconButton";
import { LinkButton } from "../ui/LinkButton";
import { ConfirmDialog } from "./ConfirmDialog";
import { ListRow } from "./ListRow";
import { Sheet } from "./Sheet";
import { Stack } from "./Stack";
import styles from "./NotificationBell.module.css";

/** 通知面板可见状态；与七态词汇对齐（loading/ready/empty/error/offline）。 */
export type NotificationPanelState = "loading" | "ready" | "empty" | "error" | "offline";

/** 通知面板的单条预览（视图模型，由壳层把 DTO 映射为文案/图标）。 */
export interface NotificationPreviewItem {
  id: string;
  title: string;
  /** 类型 + 相对时间的一句话元信息。 */
  meta: string;
  icon: IconName;
  unread: boolean;
  /** 同对象聚合条数徽标（如「×2」）；单条不显示。 */
  count?: number;
  /** 行尾动作（任务失败行的「重试」等）；缺省显示进入箭头。 */
  action?: ReactNode;
}

/** 通知入口/面板的受控属性；数据与写命令由壳层适配器注入。 */
export interface NotificationBellProps {
  /** 未读数；唯一来源是首页聚合的 `notifications.unreadCount`。 */
  unread: number;
  items: readonly NotificationPreviewItem[];
  state: NotificationPanelState;
  /** 错误态原因（一句话，不展示状态码/堆栈）。 */
  errorText?: string;
  /** 被个人偏好静音的条数；>0 时给一句说明。 */
  mutedCount?: number;
  /** 预览条数上限（用于把「未读总数」与「预览条数」同屏说清，避免读成少了一条）。 */
  previewLimit?: number;
  /** 写失败行内说明（面板内 banner；失败不再用全局 Toast，避免浮层叠在 Sheet 上）。 */
  writeError?: string | null;
  /** 写成功行内确认（全部已读/行内重试成功等；模态内不用全局 Toast）。 */
  writeNotice?: string | null;
  /** 写失败后的重试动作（全部已读等）。 */
  onRetryWrite?: () => void;
  /** 写请求进行中（全部已读等）。 */
  busy?: boolean;
  /** 离线时面板只读：保留缓存列表，禁用全部已读/清空。 */
  online?: boolean;
  /**
   * 全部清空命令（注入方负责 mutation 与缓存失效）。
   *
   * @returns 成功可返回 void 或 Promise；reject 时确认层保持打开并内联失败说明。
   */
  onClearAll?: () => void | Promise<void>;
  /** 清空失败的映射文案（由注入方把错误映射成可读短句；null 表示重试中/无错误）。 */
  clearError?: string | null;
  /** 面板形态：手机底部 Sheet；平板/PC 页头锚定浮层。 */
  surface?: "sheet" | "popover";
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** 打开单条：标记已读并进入目标（目标缺失时由壳层回落到通知中心）。 */
  onOpenItem: (item: NotificationPreviewItem) => void;
  onMarkAllRead: () => void;
  onViewAll: () => void;
  onOpenPreferences: () => void;
  onRetry: () => void;
  testId?: string;
}

/** 面板正文（两种形态共用；外层的关闭语义由 Sheet 或浮层各自提供）。 */
function PanelBody({
  unread,
  items,
  state,
  errorText,
  mutedCount = 0,
  previewLimit = 6,
  busy = false,
  online = true,
  writeError = null,
  writeNotice = null,
  onOpenItem,
  onMarkAllRead,
  onViewAll,
  onRetry,
  onRetryWrite,
  onRequestClear,
  testId,
}: Omit<NotificationBellProps, "open" | "onOpenChange" | "surface" | "onOpenPreferences"> & {
  /** 打开「全部清空」确认层（由包装层持有确认状态）。 */
  onRequestClear: () => void;
}) {
  // 未读数与预览条数同屏时要说清口径：否则「7 条未读」下面只有 6 行会被读成丢了一条。
  const shown = Math.min(items.length, previewLimit);
  const title =
    unread > 0
      ? shown < unread
        ? `${unread} 条未读 · 显示最近 ${shown} 条`
        : `${unread} 条未读`
      : "没有未读提醒";
  // 页脚只留浏览入口；通知设置（免打扰/类型静音）走页头齿轮，语义与浏览不同级。
  const footer = (
    <div className={styles.footActions}>
      <LinkButton tone="accent" onClick={onViewAll} testId={`${testId}-view-all`}>
        查看全部
      </LinkButton>
    </div>
  );

  return (
    <div className={styles.body} data-testid={`${testId}-panel`} data-state={state}>
      <div className={styles.actions}>
        <span className={styles.unreadText}>{title}</span>
        <Stack direction="horizontal" gap="tight" align="center">
          {unread > 0 && (
            <LinkButton
              tone="accent"
              onClick={onMarkAllRead}
              disabled={busy || !online}
              testId={`${testId}-mark-all`}
            >
              全部已读
            </LinkButton>
          )}
          {items.length > 0 && (
            <LinkButton
              tone="danger"
              onClick={onRequestClear}
              disabled={busy || !online}
              testId={`${testId}-clear`}
            >
              全部清空
            </LinkButton>
          )}
        </Stack>
      </div>

      {writeError !== null && (
        <div className={styles.errorBox} role="alert" data-testid={`${testId}-write-error`}>
          <span>{writeError}</span>
          {onRetryWrite && (
            <LinkButton tone="accent" onClick={onRetryWrite} testId={`${testId}-write-retry`}>
              重试
            </LinkButton>
          )}
        </div>
      )}

      {writeError === null && writeNotice !== null && (
        <div className={styles.noticeBox} role="status" data-testid={`${testId}-write-notice`}>
          <span>{writeNotice}</span>
        </div>
      )}

      {/* 离线且有缓存列表时才承诺「可回看」；无缓存时只说明当前为空，避免两句互相矛盾。 */}
      {!online && items.length > 0 && (
        <p className={styles.note}>离线 · 只读：可回看上次同步的提醒，恢复网络后才能标为已读。</p>
      )}

      {state === "loading" && (
        <div className={styles.skeletonList} aria-busy="true" aria-label="正在加载提醒">
          {[0, 1, 2].map((row) => (
            <div key={row} className={styles.skeletonRow} />
          ))}
        </div>
      )}

      {state === "error" && (
        <div className={styles.errorBox} role="alert">
          <span>{errorText ?? "提醒暂时取不到，稍后重试。"}</span>
          <LinkButton tone="accent" onClick={onRetry} testId={`${testId}-retry`}>
            重试
          </LinkButton>
        </div>
      )}

      {(state === "ready" || state === "offline") && items.length > 0 && (
        <div className={styles.list} data-testid={`${testId}-list`}>
          {items.map((item) => (
            <ListRow
              key={item.id}
              className={`${styles.row} ${item.unread ? styles.rowUnread : ""}`.trim()}
              role="button"
              tabIndex={0}
              aria-label={item.unread ? `${item.title}，未读` : item.title}
              leading={
                <span className={styles.rowIcon} aria-hidden="true">
                  <Icon name={item.icon} size={16} strokeWidth={1.9} />
                </span>
              }
              title={
                <>
                  {item.unread && <span className={styles.unreadDot} aria-hidden="true" />}
                  {item.title}
                </>
              }
              caption={item.meta}
              trailing={
                <span className={styles.rowTrailing}>
                  {item.count !== undefined && item.count > 1 && (
                    <span className={styles.countBadge} aria-label={`同对象 ${item.count} 条`}>
                      ×{item.count}
                    </span>
                  )}
                  {item.action ?? <Icon name="chevronRight" size={15} strokeWidth={2} />}
                </span>
              }
              onClick={() => onOpenItem(item)}
              onKeyDown={(event) => {
                // 行内动作（重试/更多）自己处理键盘：只有行本身获得焦点时才触发行跳转。
                if (event.target !== event.currentTarget) return;
                if (event.key !== "Enter" && event.key !== " ") return;
                event.preventDefault();
                onOpenItem(item);
              }}
              testId={`${testId}-item-${item.id}`}
            />
          ))}
        </div>
      )}

      {state === "offline" && items.length === 0 && (
        <p className={styles.note}>当前离线，没有可显示的提醒；联网后会自动刷新。</p>
      )}

      {state === "empty" && (
        <div className={styles.empty}>
          <Icon name="bell" size={22} strokeWidth={1.8} />
          <p className={styles.emptyTitle}>没有需要处理的提醒</p>
          <p className={styles.emptyCaption}>低库存、临期或任务完成时会出现在这里。</p>
        </div>
      )}

      {mutedCount > 0 && (
        <p className={styles.note}>你静音了 {mutedCount} 条此类提醒，只影响你自己的展示。</p>
      )}

      {footer}
    </div>
  );
}

/**
 * 渲染通知入口与面板。
 *
 * @param props 见 {@link NotificationBellProps}；`enableOpenFocus` 由内部弹层行为使用。
 * @returns 铃铛触发器；面板在打开时按 `surface` 渲染为 Sheet 或浮层。
 */
export function NotificationBell({
  surface = "popover",
  open,
  onOpenChange,
  onOpenPreferences,
  testId = "notification-bell",
  ...panelProps
}: NotificationBellProps): ReactNode {
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const panelId = useId();
  const { unread } = panelProps;

  // 清空确认层只属于当前面板会话：面板关闭即收起，下次打开不残留未确认的删除意图。
  const [clearOpen, setClearOpen] = useState(false);
  useEffect(() => {
    if (!open) setClearOpen(false);
  }, [open]);

  const close = (restoreFocus = true) => {
    setClearOpen(false);
    onOpenChange(false);
    if (restoreFocus) triggerRef.current?.focus({ preventScroll: true });
  };

  const requestClear = () => setClearOpen(true);
  const confirmClear = async () => {
    if (panelProps.onClearAll === undefined) {
      setClearOpen(false);
      return;
    }
    // reject 时确认层保持打开并内联失败说明；成功由本组件收起确认层。
    await panelProps.onClearAll();
    setClearOpen(false);
  };

  const clearConfirm = (
    <ConfirmDialog
      open={clearOpen}
      title="清空全部通知？"
      description="清空后，当前家庭中你能看到的全部提醒（含已读）都会被永久删除，无法恢复。"
      confirmLabel="清空通知"
      cancelLabel="取消"
      tone="danger"
      error={panelProps.clearError ?? undefined}
      portalTarget=".app"
      testId={`${testId}-clear-confirm`}
      onConfirm={confirmClear}
      onCancel={() => setClearOpen(false)}
    />
  );

  // 浮层形态：外点/Esc 关闭，打开后焦点进入面板；Sheet 形态由 Sheet 的共享行为接管。
  useEffect(() => {
    if (!open || surface !== "popover") return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (panelRef.current?.contains(target) || triggerRef.current?.contains(target)) return;
      onOpenChange(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      onOpenChange(false);
      triggerRef.current?.focus({ preventScroll: true });
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown, true);
    };
  }, [open, surface, onOpenChange]);

  useEffect(() => {
    if (!open || surface !== "popover") return;
    // 面板内第一项可聚焦元素；没有可聚焦项时聚焦面板本身（读屏仍能读到标题与正文）。
    const target =
      panelRef.current?.querySelector<HTMLElement>("button:not(:disabled), [tabindex='0']") ??
      panelRef.current;
    target?.focus({ preventScroll: true });
  }, [open, surface]);

  const label = unread > 0 ? `通知，${unread} 条未读` : "通知";
  const trigger = (
    <button
      ref={triggerRef}
      type="button"
      className={`${styles.trigger} tap-target`}
      aria-label={label}
      aria-haspopup="dialog"
      aria-expanded={open}
      aria-controls={open ? panelId : undefined}
      data-testid={`${testId}-trigger`}
      onClick={() => onOpenChange(!open)}
    >
      <Icon name="bell" size={19} strokeWidth={1.9} />
      {unread > 0 && (
        <span className={styles.badge} aria-hidden="true">
          {unread > 99 ? "99+" : unread}
        </span>
      )}
    </button>
  );

  if (surface === "sheet") {
    return (
      <div className={styles.root}>
        {trigger}
        <Sheet
          open={open}
          onClose={() => close()}
          title="通知"
          testId={`${testId}-sheet`}
          closeTestId={`${testId}-close`}
          headerAction={
            <IconButton
              label="通知设置"
              icon="sliders"
              size="sm"
              tone="ghost"
              onClick={onOpenPreferences}
              testId={`${testId}-preferences`}
            />
          }
        >
          <PanelBody {...panelProps} testId={testId} onRequestClear={requestClear} />
        </Sheet>
        {clearConfirm}
      </div>
    );
  }

  return (
    <div className={styles.root}>
      {trigger}
      {open && (
        <div
          ref={panelRef}
          id={panelId}
          className={`${styles.panel} glass glass--thick glass--bar`}
          role="dialog"
          aria-label="通知"
          tabIndex={-1}
          data-testid={`${testId}-panel-wrap`}
        >
          <div className={styles.panelHead}>
            <span className={styles.panelTitle}>通知</span>
            <IconButton
              label="通知设置"
              icon="sliders"
              size="sm"
              tone="ghost"
              onClick={onOpenPreferences}
              testId={`${testId}-preferences`}
            />
          </div>
          <PanelBody {...panelProps} testId={testId} onRequestClear={requestClear} />
        </div>
      )}
      {clearConfirm}
    </div>
  );
}
