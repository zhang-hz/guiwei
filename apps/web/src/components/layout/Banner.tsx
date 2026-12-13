/**
 * Banner：页面顶部的细条提示（离线只读/能力边界/反馈结果）。
 *
 * 职责：统一细条的结构（图标 + 标题 + 说明 + 单个动作）与语义角色，
 * 让页面与功能模块不再各自组合 `.state-banner*` 类名。
 *
 * 边界：不承担卡片内状态面板（用 StatePanel）与浮层提示（用 ToastHost）；不读取路由或数据层。
 *
 * 依赖方向：只依赖 React、共享图标与共享按钮组件；不导入 app/screens/features 模块。
 *
 * 视觉来源：共享控件层 `.state-banner*`；调用方只传语义内容，不直接书写细条类名。
 */
import type { ReactNode } from "react";

import { Icon, type IconName } from "../../lib/icons";

/** 细条的语义角色；role 决定读屏播报方式，与视觉色调解耦。 */
export type BannerRole = "status" | "alert" | "note";

export interface BannerProps {
  /** 标题（短语，如「离线 · 只读」「上传能力边界」）。 */
  title: string;
  /** 说明文字；与标题同一行展示，窄屏省略溢出。 */
  caption?: ReactNode;
  /** 前置图标；默认 warning 图标由调用方按语义传入。 */
  icon?: IconName;
  /** 单个低权重动作（如「重试联网」）；不提供多个动作。 */
  actionLabel?: string;
  /** 动作回调。 */
  onAction?: () => void;
  /** 读屏角色；默认 status（离线提示），告警用 alert，一般说明用 note。 */
  role?: BannerRole;
  /** 额外状态数据（如 `data-testid` 之外的来源标记）。 */
  testId?: string;
}

/**
 * 渲染一条细条提示。
 *
 * @param props 见 {@link BannerProps}。
 * @returns 细条 `<div>`；动作使用共享 `<button>` 视觉类，尺寸由细条统一。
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
    <div className="state-banner" role={role} data-testid={testId}>
      {icon && <Icon name={icon} size={14} strokeWidth={2} />}
      <span className="state-banner__title">{title}</span>
      {caption && <span className="state-banner__caption">{caption}</span>}
      {actionLabel && (
        <button className="state-banner__action" type="button" onClick={onAction}>
          {actionLabel}
        </button>
      )}
    </div>
  );
}
