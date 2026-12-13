/**
 * Badge：状态徽标的唯一公共入口。
 *
 * 职责：把状态徽标的 tone 收敛为有限枚举，DOM 输出 `data-tone` 与共享 `.badge*` 视觉类，
 * 让库存/模型/成员等状态映射集中在数据层，页面不再手拼 `badge badge--warn`；可选状态点
 * 只做语义强调，状态本身仍由文字承担。
 *
 * 边界：只承载状态与固定短属性（在库/待审核/系统作用域），不放可点击动作；用户可编辑的
 * 分类与标签用只读 Chip（Tag 语义），可筛选/切换的标签用 Chip，不用 Badge 代替。
 *
 * 依赖方向：只依赖 React；不导入页面/feature 模块。
 *
 * 视觉来源：共享层 `.badge*` 与 `.badge__dot`；调用方只传 tone/dot，不直接书写徽标类名。
 * 字号角色来自 `--type-badge`（客户端 12/14、管理台按上下文 token 整体缩放），组件不覆盖。
 */
import type { ReactNode } from "react";

/** 状态色调；neutral 是默认浅底，success/warning/danger 对应库存与风险语义。 */
export type BadgeTone = "neutral" | "accent" | "success" | "warning" | "danger" | "muted";

/** tone → 共享视觉类；neutral 只用基类，不额外叠类。 */
const TONE_CLASS: Record<BadgeTone, string> = {
  neutral: "",
  accent: "badge--accent",
  success: "badge--green",
  warning: "badge--warn",
  danger: "badge--danger",
  muted: "badge--muted",
};

export interface BadgeProps {
  /** 状态文案（短语，2–4 字最佳）；状态必须可读，不能只靠颜色。 */
  children: ReactNode;
  /** 状态色调；默认 neutral。 */
  tone?: BadgeTone;
  /** 在文字前渲染状态点；颜色跟随 tone 的文字色，仅作强调，不替代状态文字。 */
  dot?: boolean;
  /** 稳定选择器（测试与自动化用）。 */
  testId?: string;
}

/**
 * 渲染一个状态徽标。
 *
 * @param props 见 {@link BadgeProps}。
 * @returns `<span>`，视觉完全来自共享 `.badge*` 类；状态点带 `aria-hidden`，读屏只读文字。
 */
export function Badge({ children, tone = "neutral", dot = false, testId }: BadgeProps) {
  const toneClass = TONE_CLASS[tone];
  return (
    <span
      className={toneClass ? `badge ${toneClass}` : "badge"}
      data-tone={tone}
      data-testid={testId}
    >
      {dot && <span className="badge__dot" aria-hidden="true" />}
      {children}
    </span>
  );
}
