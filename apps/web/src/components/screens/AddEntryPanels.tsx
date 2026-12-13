/**
 * 添加物品入口页的展示型视觉块。
 *
 * 职责：拍摄主卡（{@link AddCaptureCard}）、快捷动作行（{@link AddQuickRow}）与
 * 最近录入（{@link AddRecentStrip}）的结构与视觉；视觉全部在
 * `AddEntryPanels.module.css`，页面只决定出现顺序。
 *
 * 边界：不读取数据、不判定 AI 可用性、不做导航——文案/图标状态与回调由页面传入；
 * 三个动作按钮沿用共享 ActionTile，本组件只提供行容器。
 *
 * 依赖方向：components → lib/icons；不导入 screens 或数据层。
 *
 * 关键不变量：拍摄主卡是整卡按钮（`data-testid=add-capture-entry` 保持既有锚点），
 * 内部不再嵌套其它可点元素。
 */
import type { ReactNode } from "react";

import { Icon } from "../../lib/icons";

import styles from "./AddEntryPanels.module.css";

/** 拍摄主卡入参。 */
export interface AddCaptureCardProps {
  /** 卡片说明：按当前 AI 可用性给出真实预期（是否尝试识别）。 */
  caption: string;
  /** 打开相机阶段。 */
  onClick: () => void;
}

/**
 * 渲染入口的拍摄主卡。
 *
 * @param props 见 {@link AddCaptureCardProps}。
 * @returns 整卡 `<button>`：环形相机图标 + 标题 + 说明 + 主行动胶囊。
 */
export function AddCaptureCard({ caption, onClick }: AddCaptureCardProps) {
  return (
    <button className={styles.captureCard} onClick={onClick} data-testid="add-capture-entry">
      <span className={styles.captureRing}>
        <span className={styles.captureIcon}>
          <Icon name="camera" size={30} strokeWidth={1.7} />
        </span>
      </span>
      <span className={styles.captureTitle}>拍一张照片</span>
      <span className={styles.captureCaption}>{caption}</span>
      <span className={styles.captureCta}>
        <Icon name="camera" size={14} strokeWidth={2} />
        打开相机
      </span>
    </button>
  );
}

/**
 * 渲染入口的快捷动作行。
 *
 * @param props children 为共享 ActionTile 组成的三个入口。
 * @returns 等宽三列的横向容器。
 */
export function AddQuickRow({ children }: { children: ReactNode }) {
  return <div className={styles.quickRow}>{children}</div>;
}

/**
 * 渲染「最近录入」区。
 *
 * @param props children 为最近物品的 chip 列表（页面按查询结果生成）。
 * @returns 分组标题 + 自动换行的 chip 行。
 */
export function AddRecentStrip({ children }: { children: ReactNode }) {
  return (
    <div className={styles.recent} data-testid="add-recent">
      <div className={styles.recentTitle}>最近录入</div>
      <div className={styles.recentChips}>{children}</div>
    </div>
  );
}
