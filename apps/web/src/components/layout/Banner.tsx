/**
 * Banner：页面顶部的细条提示（离线只读/能力边界/反馈结果）。
 *
 * 职责：统一细条的结构（图标 + 标题 + 说明 + 单个动作）与语义角色，
 * 让页面与功能模块不再各自组合细条提示的视觉类名。
 *
 * 边界：不承担卡片内状态面板（用 StatePanel）与浮层提示（用 ToastHost）；不读取路由或数据层。
 *
 * 依赖方向：只依赖 React、共享图标与共享按钮组件；不导入 app/screens/features 模块。
 *
 * 视觉来源：组件私有 `Banner.module.css`（统一提示底色，不按 role 着色）；
 * 调用方只传语义内容，不直接书写细条类名。
 */
import type { ReactNode } from "react";

import { Icon, type IconName } from "../../lib/icons";
import { LinkButton } from "../ui/LinkButton";
import styles from "./Banner.module.css";

/** 细条的语义角色；只决定读屏语义，不参与视觉着色。 */
export type BannerRole = "status" | "alert" | "note";

export interface BannerProps {
  /** 标题（短语，如「离线 · 只读」「上传能力边界」）。 */
  title: string;
  /** 说明文字；与标题同一行展示，窄屏允许换行。 */
  caption?: ReactNode;
  /** 前置图标；默认 warning 图标由调用方按语义传入。 */
  icon?: IconName;
  /** 单个低权重动作（如「重试联网」）；不提供多个动作。 */
  actionLabel?: string;
  /** 动作回调。 */
  onAction?: () => void;
  /** 读屏语义；默认 status（离线提示），告警用 alert，一般说明用 note。 */
  role?: BannerRole;
  /** 额外状态数据（如 `data-testid` 之外的来源标记）。 */
  testId?: string;
}

/**
 * 渲染一条细条提示。
 *
 * @param props 见 {@link BannerProps}。
 * @returns 细条 `<div>`；图标、标题、说明与共享 `LinkButton` 动作按语义角色排列。
 */
export function Banner({
  title,
  caption,
  icon,
  actionLabel,
  onAction,
  role = "status",
  testId,
}: BannerProps) {
  return (
    <div className={styles.root} role={role} data-testid={testId}>
      {icon && (
        <Icon name={icon} size={14} strokeWidth={2} className={styles.icon} />
      )}
      <span className={styles.title}>{title}</span>
      {caption && <span className={styles.caption}>{caption}</span>}
      {actionLabel && (
        <span className={styles.action}>
          <LinkButton onClick={onAction}>{actionLabel}</LinkButton>
        </span>
      )}
    </div>
  );
}
