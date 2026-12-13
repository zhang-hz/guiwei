/**
 * 房间管理列表行的行首色点与行内动作（排序 / 编辑）。
 *
 * 职责：渲染房间列表行的两个页面私有视觉件——带房间色调与图标的 34pt 色点，
 * 以及可拖拽排序行内的上移/下移与编辑动作。色点视觉在本组件 Module 内；排序
 * 图标动作的视觉是共享控件（`styles/controls.css` 的 `.room-order-btn`，房间与
 * 柜体格位详情两处消费），编辑文字动作用共享 `.member-row__action`。
 *
 * 边界：不持有排序状态——拖拽状态、版本冲突与权限由 `RoomsScreen` / 房间编辑
 * 面板负责；组件只按传入状态启用/禁用按钮。
 *
 * 依赖方向：components → lib/icons；不导入 screens、数据层或路由。
 *
 * 关键不变量：禁用原因通过 `aria-label` 与原生 `disabled` 表达；
 * `data-testid` 保持既有锚点不变（房间与柜体格位两处均依赖稳定的排序锚点）。
 */
import type { IconName } from "../../lib/icons";
import { Icon } from "../../lib/icons";

import styles from "./RoomRowParts.module.css";

/** 房间色点。 */
export interface RoomRowLeadingProps {
  /** 房间色调（来自房间定义，作为内联动态值）。 */
  color: string;
  /** 房间图形（来自房间定义）。 */
  icon: IconName;
}

/**
 * 渲染房间列表行的行首色点。
 *
 * @param props 见 {@link RoomRowLeadingProps}。
 * @returns 装饰性 `<span>`（`aria-hidden`），颜色只作为动态背景值内联。
 */
export function RoomRowLeading({ color, icon }: RoomRowLeadingProps) {
  return (
    <span className={styles.dot} style={{ background: color }} aria-hidden="true">
      <Icon name={icon} size={17} strokeWidth={1.9} />
    </span>
  );
}

/** 房间排序/编辑动作的受控属性。 */
export interface RoomRowActionsProps {
  /** 房间 id（稳定 testid）。 */
  roomId: string;
  /** 房间名（读屏文案）。 */
  roomName: string;
  /** 是否首行（上移禁用）。 */
  isFirst: boolean;
  /** 是否末行（下移禁用）。 */
  isLast: boolean;
  /** 排序请求进行中（两枚按钮同时禁用）。 */
  pending: boolean;
  /** 当前成员是否可写；只读成员只看到「只读」动作。 */
  canWrite: boolean;
  /** 上移。 */
  onMoveUp: () => void;
  /** 下移。 */
  onMoveDown: () => void;
  /** 打开编辑面板（只读成员点击后由页面给出只读说明）。 */
  onEdit: () => void;
}

/**
 * 渲染房间列表行尾部的排序与编辑动作。
 *
 * @param props 见 {@link RoomRowActionsProps}。
 * @returns 行内动作片段：上移、下移与编辑（只读时文案为「只读」）。
 */
export function RoomRowActions({
  roomId,
  roomName,
  isFirst,
  isLast,
  pending,
  canWrite,
  onMoveUp,
  onMoveDown,
  onEdit,
}: RoomRowActionsProps) {
  return (
    <>
      {canWrite && (
        <>
          <button
            type="button"
            className="room-order-btn"
            data-testid={`room-up-${roomId}`}
            aria-label={`上移 ${roomName}`}
            disabled={isFirst || pending}
            onClick={onMoveUp}
          >
            <Icon name="chevronUp" size={16} strokeWidth={2} />
          </button>
          <button
            type="button"
            className="room-order-btn"
            data-testid={`room-down-${roomId}`}
            aria-label={`下移 ${roomName}`}
            disabled={isLast || pending}
            onClick={onMoveDown}
          >
            <Icon name="chevronDown" size={16} strokeWidth={2} />
          </button>
        </>
      )}
      <button
        type="button"
        className="member-row__action"
        data-testid={`room-edit-${roomId}`}
        aria-label={canWrite ? `编辑 ${roomName}` : `${roomName} 只读`}
        onClick={onEdit}
      >
        {canWrite ? "编辑" : "只读"}
      </button>
    </>
  );
}
