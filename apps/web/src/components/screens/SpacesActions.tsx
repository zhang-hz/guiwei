/**
 * 空间页的可交互视觉块（房间分组动作、柜体卡快捷动作、新建柜子卡、工具列表行）。
 *
 * 职责：把空间页中带自有视觉的可点元素收进组件——房间分组标题行（柜子计数 + 模型
 * 入口）、柜体卡下方的「收纳盒 / 模型」快捷动作、新建柜子卡，以及「工具」区的快捷
 * 列表行。视觉在对应 CSS Module 内；新建柜子卡与工具行复用共享内容块类。
 *
 * 边界：不做数据查询与导航决策——计数、权限与回调都由 `SpacesScreen` 传入；
 * 不渲染媒体卡/房间卡（共享 MediaCard/RoomCard 由页面直接组合）。
 *
 * 依赖方向：components → lib/icons；不导入 screens 或数据层。
 *
 * 关键不变量：
 * - 模型入口与柜体主卡是兄弟节点（按钮不得嵌套按钮）；
 * - 每个动作都带 `aria-label` 或可见文案；禁用态保留在页面上并解释原因；
 * - `data-testid` 保持既有锚点不变。
 */
import type { ReactNode } from "react";

import { Icon } from "../../lib/icons";

import styles from "./SpacesActions.module.css";

/** 房间分组标题行：柜子计数 + 房间模型入口。 */
export interface SpacesRoomHeadActionsProps {
  /** 房间 id，用于生成稳定 testid。 */
  roomId: string;
  /** 房间名（读屏文案用）。 */
  roomName: string;
  /** 该房间的柜子数量（分组事实，不是入口）。 */
  cabinetCount: number;
  /** 打开空间模型面板。 */
  onOpenModel: () => void;
}

/**
 * 渲染房间分组标题行动作区。
 *
 * @param props 见 {@link SpacesRoomHeadActionsProps}。
 * @returns 计数文本与模型按钮的横向动作组。
 */
export function SpacesRoomHeadActions({ roomId, roomName, cabinetCount, onOpenModel }: SpacesRoomHeadActionsProps) {
  return (
    <div className={styles.roomHeadActions}>
      <span className={styles.roomHeadCount}>{cabinetCount} 个柜子</span>
      <button
        type="button"
        className={`${styles.roomModel} tap-target`}
        onClick={onOpenModel}
        aria-label={`查看${roomName}的模型说明`}
        data-testid={`spaces-room-model-${roomId}`}
      >
        <Icon name="cube" size={12} strokeWidth={2} />
        模型
      </button>
    </div>
  );
}

/** 柜体卡下方的两个快捷动作。 */
export interface SpacesCabinetActionsProps {
  /** 柜体 id，用于生成稳定 testid。 */
  cabinetId: string;
  /** 柜体名（读屏文案用）。 */
  cabinetName: string;
  /** 当前成员是否可创建收纳盒。 */
  canWrite: boolean;
  /** 打开新建收纳盒面板。 */
  onAddContainer: () => void;
  /** 打开空间模型面板。 */
  onOpenModel: () => void;
}

/**
 * 渲染柜体卡的快捷动作行（收纳盒 / 模型）。
 *
 * @param props 见 {@link SpacesCabinetActionsProps}。
 * @returns 并排的两个紧凑动作按钮；只读成员仍可见，点击由面板解释权限。
 */
export function SpacesCabinetActions({
  cabinetId,
  cabinetName,
  canWrite,
  onAddContainer,
  onOpenModel,
}: SpacesCabinetActionsProps) {
  return (
    <div className={styles.cabinetActions}>
      <button
        type="button"
        className={`${styles.cabinetAction} tap-target`}
        onClick={onAddContainer}
        aria-label={canWrite ? `给${cabinetName}添加收纳盒` : `给${cabinetName}添加收纳盒（只读成员不能创建）`}
        title={canWrite ? undefined : "只读成员不能创建收纳盒"}
        data-testid={`spaces-cabinet-add-container-${cabinetId}`}
      >
        <Icon name="box" size={12} strokeWidth={2} />
        收纳盒
      </button>
      <button
        type="button"
        className={`${styles.cabinetAction} tap-target`}
        onClick={onOpenModel}
        aria-label={`查看${cabinetName}的模型说明`}
        data-testid={`spaces-cabinet-model-${cabinetId}`}
      >
        <Icon name="cube" size={12} strokeWidth={2} />
        模型
      </button>
    </div>
  );
}

/**
 * 渲染「新建柜子」卡（复用共享 `.cabinet-card` 内容块视觉）。
 *
 * @param props onOpen 打开柜子定义器。
 * @returns 语义为按钮的整卡入口。
 */
export function SpacesAddCabinetCard({ onOpen }: { onOpen: () => void }) {
  return (
    <button className="cabinet-card cabinet-card--add" type="button" onClick={onOpen}>
      <span className="cabinet-card__add-icon">
        <Icon name="plus" size={22} strokeWidth={1.9} />
      </span>
      <span className="cabinet-card__name">新建柜子</span>
      <span className="cabinet-card__meta">从模板开始</span>
    </button>
  );
}

/** 「工具」区快捷列表行的受控属性。 */
export interface SpacesToolRowsProps {
  /** 待归位数；0 显示「没有待归位的物品」。 */
  inbox: number;
  /** 当前成员是否可写（新增物品/模型相关入口）。 */
  canWrite: boolean;
  /** 当前成员是否管理员（回收站入口）。 */
  canManage: boolean;
  /** 打开待归位收件箱。 */
  onInbox: () => void;
  /** 打开提醒中心。 */
  onNotifications: () => void;
  /** 打开回收站。 */
  onTrash: () => void;
  /** 打开扫码录入（商品条码）。 */
  onScan: () => void;
  /** 打开标签扫码找位置（与扫商品条码并列的第三入口）。 */
  onScanLabel: () => void;
  /** 打开模型生成。 */
  onImport: () => void;
}

/** 工具区一行的公共结构（共享 `.list-row` 视觉）。 */
function SpacesToolRow({
  icon,
  strokeWidth,
  title,
  caption,
  accentIcon = false,
  disabled = false,
  href,
  testId,
  trailing,
  onClick,
}: {
  icon: "box" | "bell" | "trash" | "grid" | "qr" | "cube" | "scan";
  strokeWidth: number;
  title: string;
  caption: string;
  accentIcon?: boolean;
  disabled?: boolean;
  href?: string;
  testId?: string;
  trailing?: ReactNode;
  onClick: () => void;
}) {
  return (
    <button
      className="list-row list-row--tap"
      type="button"
      disabled={disabled}
      data-href={href}
      data-testid={testId}
      onClick={onClick}
    >
      <span className={accentIcon ? "list-row__icon list-row__icon--accent" : "list-row__icon"}>
        <Icon name={icon} size={17} strokeWidth={strokeWidth} />
      </span>
      <span className="list-row__body">
        <span className="list-row__title">{title}</span>
        <span className="list-row__caption">{caption}</span>
      </span>
      {trailing ?? (
        <span className="list-row__chevron">
          <Icon name="chevronRight" size={16} strokeWidth={2} />
        </span>
      )}
    </button>
  );
}

/**
 * 渲染「工具」区快捷列表。
 *
 * @param props 见 {@link SpacesToolRowsProps}。
 * @returns 共享 `.list-group` 内的六个列表行；禁用项保留在原位并说明原因。
 */
export function SpacesToolRows({
  inbox,
  canWrite,
  canManage,
  onInbox,
  onNotifications,
  onTrash,
  onScan,
  onScanLabel,
  onImport,
}: SpacesToolRowsProps) {
  return (
    <div className="list-group">
      <SpacesToolRow
        icon="box"
        strokeWidth={2}
        title="待归位收件箱"
        caption={inbox > 0 ? `${inbox} 件物品或收纳盒还没有位置` : "没有待归位的物品"}
        accentIcon
        onClick={onInbox}
        trailing={
          <span className="list-row__trailing">
            {inbox}
            <span className="list-row__chevron">
              <Icon name="chevronRight" size={16} strokeWidth={2} />
            </span>
          </span>
        }
      />
      <SpacesToolRow
        icon="bell"
        strokeWidth={1.9}
        title="提醒中心"
        caption="低库存、临期与待归位提醒"
        onClick={onNotifications}
      />
      <SpacesToolRow
        icon="trash"
        strokeWidth={1.9}
        title="回收站"
        caption={canManage ? "删除的物品保留 30 天" : "仅家庭管理员可使用"}
        disabled={!canManage}
        onClick={onTrash}
      />
      <SpacesToolRow
        icon="scan"
        strokeWidth={1.9}
        title="扫标签找位置"
        caption="扫物品或收纳盒上的标签，找回它的位置"
        testId="spaces-scan-label-tool"
        onClick={onScanLabel}
      />
      <SpacesToolRow
        icon="qr"
        strokeWidth={1.9}
        title="扫商品条码"
        caption={canWrite ? "扫码回填商品信息" : "你是只读成员，不能添加物品"}
        disabled={!canWrite}
        onClick={onScan}
      />
      <SpacesToolRow
        icon="cube"
        strokeWidth={1.9}
        title="模型生成"
        caption={canWrite ? "用照片/文本生成家庭模型，可绑定到物品" : "你是只读成员，不能生成模型"}
        disabled={!canWrite}
        href="/import"
        testId="spaces-model-tool"
        onClick={onImport}
      />
    </div>
  );
}
