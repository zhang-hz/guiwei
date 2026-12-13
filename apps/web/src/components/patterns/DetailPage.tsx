/**
 * DetailPage：详情页的薄模板（页头 + 身份块 + 分区内容 + 可选操作区 + 七态槽位）。
 *
 * 职责：固定「返回导航 + 标题 + 分区 + 主操作」的位置，页面只填内容；
 * not-found 复用 error 态，冲突/权限态由页面传入 PageState。
 *
 * 边界：不决定主操作是否唯一（页面保证一屏一个 primary）；危险操作必须走 ConfirmFlow；
 * 不提供 className/style 逃生口，布局差异用页面容器表达。
 *
 * 依赖方向：components/patterns → components/layout；不导入 app/screens/features。
 */
import type { ReactNode } from "react";

import { ActionBar } from "../layout/ActionBar";
import { PageHeader } from "../layout/PageHeader";

import type { PatternState } from "./types";

export interface DetailPageProps {
  /** 详情实体名称（标题）。 */
  title: ReactNode;
  /** 标题上方的语义说明（位置路径/编号）。 */
  caption?: ReactNode;
  /** 标题下方的补充说明。 */
  description?: ReactNode;
  /** 页头右侧动作槽（1 个动作，最多 2 个控件）。 */
  actions?: ReactNode;
  /** 页面七态；默认 ready。 */
  state?: PatternState;
  /** 非 ready 时渲染的状态视图（页面传 `<PageState …/>`）。 */
  stateContent?: ReactNode;
  /** 身份块之后的各分区内容。 */
  children: ReactNode;
  /** 页面底部主操作（唯一主操作 + 次操作由 ActionBar 约束）。 */
  actionBar?: {
    primary: { label: string; onClick: () => void; busy?: boolean; disabled?: boolean; testId?: string };
    secondary?: { label: string; onClick: () => void; disabled?: boolean; testId?: string };
  };
  /** 稳定选择器（测试与自动化用）。 */
  testId?: string;
}

/**
 * 渲染详情页骨架。
 *
 * @param props 见 {@link DetailPageProps}。
 * @returns 页头 + 内容/状态槽 + 可选操作区。
 */
export function DetailPage({
  title,
  caption,
  description,
  actions,
  state = "ready",
  stateContent,
  children,
  actionBar,
  testId,
}: DetailPageProps) {
  return (
    <div data-page-template="detail" data-testid={testId}>
      <PageHeader
        title={title}
        caption={caption}
        description={description}
        actions={actions}
        headingLevel={2}
      />
      {state === "ready" ? children : stateContent}
      {actionBar && (
        <ActionBar
          primary={{ ...actionBar.primary, busyLabel: "处理中…" }}
          secondary={actionBar.secondary}
          variant="pinned"
        />
      )}
    </div>
  );
}
