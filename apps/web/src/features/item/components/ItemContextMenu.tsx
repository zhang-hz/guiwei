/**
 * 物品长按/右键上下文菜单。
 *
 * 触发：在物品主视觉上长按 480ms，或在页面任意位置右键（桌面）；菜单同时提供
 * 顶栏「更多」入口，避免长按不可发现。动作复用详情页已有的编辑/移动/待归位/收藏/
 * 3D 深链/恢复/删除能力。
 *
 * 边界：只读、离线、已删除时入口仍可见但禁用，并给出原因（不隐藏能力）；
 * 已删除物品以「恢复」替代「移入回收站」，删除始终二次确认。
 */
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";

import { Icon } from "../../../lib/icons";
import { itemContextActions, type ItemContextAction } from "../detail-model";
import styles from "../../../components/screens/ItemActions.module.css";
import "../item-actions.css";

/** 长按判定时长（毫秒）。 */
const LONG_PRESS_MS = 480;
/** 手指/指针移动超过该距离视为滚动，取消长按。 */
const MOVE_TOLERANCE_PX = 10;

/** 菜单位置（视口坐标）。 */
export interface ContextMenuPosition {
  x: number;
  y: number;
}

/** 长按/右键菜单状态与事件处理器。 */
export function useItemContextMenu() {
  const [position, setPosition] = useState<ContextMenuPosition | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const origin = useRef<{ x: number; y: number } | null>(null);

  const cancel = useCallback(() => {
    if (timer.current !== null) {
      clearTimeout(timer.current);
      timer.current = null;
    }
    origin.current = null;
  }, []);

  useEffect(() => cancel, [cancel]);

  const openAt = useCallback((x: number, y: number) => {
    // 视口内夹取：完整菜单（编辑/移动/待归位/收藏/3D/删除 + 取消）约 420px 高；
    // 预留高度避免底部动作被裁切，超出时由面板自身滚动。
    if (typeof window === "undefined") {
      setPosition({ x, y });
      return;
    }
    setPosition({
      x: Math.max(8, Math.min(x, window.innerWidth - 248)),
      y: Math.max(8, Math.min(y, window.innerHeight - 440)),
    });
  }, []);

  const onPointerDown = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      if (event.pointerType === "mouse" && event.button !== 0) return;
      cancel();
      origin.current = { x: event.clientX, y: event.clientY };
      const { clientX, clientY } = event;
      timer.current = setTimeout(() => {
        timer.current = null;
        openAt(clientX, clientY);
      }, LONG_PRESS_MS);
    },
    [cancel, openAt],
  );

  const onPointerMove = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      const start = origin.current;
      if (!start) return;
      if (Math.abs(event.clientX - start.x) > MOVE_TOLERANCE_PX || Math.abs(event.clientY - start.y) > MOVE_TOLERANCE_PX) {
        cancel();
      }
    },
    [cancel],
  );

  const onContextMenu = useCallback(
    (event: ReactMouseEvent<HTMLElement>) => {
      event.preventDefault();
      cancel();
      openAt(event.clientX, event.clientY);
    },
    [cancel, openAt],
  );

  return {
    position,
    openAt,
    close: () => setPosition(null),
    /** 绑定到长按区域（主视觉）：移动超过阈值即取消，避免滚动时误触。 */
    pointerHandlers: {
      onPointerDown,
      onPointerUp: cancel,
      onPointerLeave: cancel,
      onPointerMove,
      onPointerCancel: cancel,
    },
    /** 桌面右键绑定到整页：长按仍只限主视觉，右键在页面任意位置都可打开。 */
    contextMenuHandler: onContextMenu,
  };
}

/** 菜单图标：动作 id 与图标一一对应，避免在 JSX 里堆三元表达式。 */
function actionIcon(id: ItemContextAction["id"]): "pencil" | "move" | "box" | "star" | "cube" | "history" | "trash" {
  switch (id) {
    case "edit":
      return "pencil";
    case "move":
      return "move";
    case "inbox":
      return "box";
    case "favorite":
      return "star";
    case "view3d":
      return "cube";
    case "restore":
      return "history";
    case "delete":
      return "trash";
  }
}

/** 菜单视图（纯展示）。 */
export function ItemContextMenu({
  open,
  position,
  itemName,
  canWrite,
  online,
  deleted,
  isFavorite,
  hasScene,
  inbox = false,
  confirmDelete = false,
  onAction,
  onConfirmDelete,
  onCancelDelete,
  onClose,
}: {
  open: boolean;
  position: ContextMenuPosition | null;
  itemName: string;
  canWrite: boolean;
  online: boolean;
  deleted: boolean;
  isFavorite: boolean;
  /** 是否有可用于 3D 深链的柜体位置。 */
  hasScene: boolean;
  /** 物品是否已在待归位：菜单把「移动」改为「归位到…」并禁用重复的标记待归位。 */
  inbox?: boolean;
  /** 删除动作的二次确认（危险操作不静默执行）。 */
  confirmDelete?: boolean;
  onAction: (action: ItemContextAction["id"]) => void;
  onConfirmDelete: () => void;
  onCancelDelete: () => void;
  onClose: () => void;
}) {
  if (!open || !position) return null;
  const actions = itemContextActions({ canWrite, online, deleted, isFavorite, hasScene, inbox });
  return (
    <div
      className="item-menu"
      role="presentation"
      data-testid="item-context-menu"
      onContextMenu={(event) => {
        event.preventDefault();
        event.stopPropagation();
      }}
    >
      <button
        type="button"
        className={`${styles.menuScrim} item-menu__scrim`}
        aria-label="关闭操作菜单"
        data-testid="item-menu-scrim"
        onClick={onClose}
      />
      <div
        className={`${styles.menuPanel} item-menu__panel glass glass--thick`}
        role="menu"
        aria-label={`${itemName} 的操作`}
        style={{ left: position.x, top: position.y }}
      >
        <div className={`${styles.menuTitle} item-menu__title`}>{itemName}</div>
        {confirmDelete ? (
          <div className="item-menu__confirm" data-testid="item-menu-confirm">
            <p className={styles.menuConfirmText}>移入回收站后 30 天内可恢复；照片与历史会一并保留。</p>
            <div className="item-menu__confirm-actions">
              <button
                type="button"
                className="btn btn--ghost btn--sm"
                data-testid="item-menu-delete-cancel"
                onClick={onCancelDelete}
              >
                取消
              </button>
              <button
                type="button"
                className="btn btn--primary btn--sm"
                data-testid="item-menu-delete-confirm"
                data-confirm="1"
                onClick={onConfirmDelete}
              >
                确认移入回收站
              </button>
            </div>
          </div>
        ) : (
          actions.map((action) => (
          <button
            key={action.id}
            type="button"
            role="menuitem"
            className={`${styles.menuItem} item-menu__item${action.danger ? ` ${styles.menuItemDanger}` : ""}`}
            data-testid={`item-menu-${action.id}`}
            disabled={action.disabled}
            onClick={() => onAction(action.id)}
          >
            <span className={`${styles.menuIcon} item-menu__icon`} aria-hidden="true">
              <Icon name={actionIcon(action.id)} size={16} strokeWidth={2} />
            </span>
            <span className="item-menu__body">
              <span className={styles.menuLabel}>{action.label}</span>
              <span className={styles.menuCaption}>{action.reason ?? action.caption}</span>
            </span>
          </button>
          ))
        )}
        <button
          type="button"
          className={`${styles.menuCancel} item-menu__cancel`}
          data-testid="item-menu-cancel"
          onClick={onClose}
        >
          取消
        </button>
      </div>
    </div>
  );
}
