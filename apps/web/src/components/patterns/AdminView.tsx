/**
 * AdminView：管理台视图的薄模板（header + 筛选 + 表格/内容 + Inspector/Dialog + 批量条槽位）。
 *
 * 职责：固定管理台视图的骨架与状态位；表格、Inspector、对话框、批量条全部由
 * 桌面组件与页面填充，模板不做数据获取。
 *
 * 边界：行内动作只允许 TableRowAction（28px）；危险操作走 ConfirmFlow；
 * 不提供 className/style 逃生口；宽度适配由 AdminConsole 壳层承担。
 *
 * 依赖方向：components/patterns → React；不导入 admin/app 或具体视图模块。
 */
import type { ReactNode } from "react";

import type { PatternState } from "./types";

export interface AdminViewProps {
  /** 视图标题/面包屑行。 */
  header: ReactNode;
  /** 工具栏（FilterBar/状态切换）。 */
  toolbar?: ReactNode;
  /** 主内容（DataTable/卡片网格）。 */
  children: ReactNode;
  /** 右侧 Inspector 或详情面板。 */
  inspector?: ReactNode;
  /** 批量操作条（有选择时由壳层布局承载）。 */
  bulkBar?: ReactNode;
  /** 视图状态；ready 之外由页面传 PageState 或骨架。 */
  state?: PatternState;
  /** 非 ready 时渲染的状态视图。 */
  stateContent?: ReactNode;
  /** 稳定选择器（测试与自动化用）。 */
  testId?: string;
}

/**
 * 渲染管理台视图骨架。
 *
 * @param props 见 {@link AdminViewProps}。
 * @returns header + toolbar + 内容/状态槽 + 可选 Inspector/批量条。
 */
export function AdminView({
  header,
  toolbar,
  children,
  inspector,
  bulkBar,
  state = "ready",
  stateContent,
  testId,
}: AdminViewProps) {
  return (
    <div data-page-template="admin-view" data-testid={testId}>
      {header}
      {toolbar}
      {bulkBar}
      {state === "ready" ? children : stateContent}
      {inspector}
    </div>
  );
}
