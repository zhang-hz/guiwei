/**
 * ListPage：列表/网格页的薄模板（标题 + 工具行 + 内容 + 七态槽位）。
 *
 * 职责：固定「PageHeader → Toolbar → 内容」的骨架与状态位，页面只填内容与工具栏；
 * 状态文案由页面传入的 PageState（app/states）承担，模板不复制七态文案。
 *
 * 边界：不做数据获取、不做空/错文案；不提供 className/style 逃生口。
 * 内容差异用页面自己的网格容器表达，模板不猜测列数。
 *
 * 依赖方向：components/patterns → components/layout；不导入 app/screens/features。
 */
import type { ReactNode } from "react";

import { PageHeader } from "../layout/PageHeader";
import { Toolbar } from "../layout/Toolbar";

import type { PatternState } from "./types";

export interface ListPageProps {
  /** 页面标题。 */
  title: ReactNode;
  /** 标题上方的语义说明（日期/家庭名/检索范围）。 */
  caption?: ReactNode;
  /** 标题下方的补充说明；不放长正文。 */
  description?: ReactNode;
  /** 页头右侧动作槽（1–2 个控件）。 */
  actions?: ReactNode;
  /** 页头密度；与 PageHeader 一致。 */
  density?: "regular" | "compact";
  /** 导航之下的工具行内容（搜索/筛选/计数）；不传则不渲染工具行。 */
  toolbar?: ReactNode;
  /** 工具行无障碍名称；传 toolbar 时必填。 */
  toolbarLabel?: string;
  /** 页面七态；默认 ready。 */
  state?: PatternState;
  /** 非 ready 时渲染的状态视图（页面传 `<PageState …/>`）。 */
  stateContent?: ReactNode;
  /** ready 态内容区。 */
  children: ReactNode;
  /** 稳定选择器（测试与自动化用）。 */
  testId?: string;
}

/**
 * 渲染列表页骨架。
 *
 * @param props 见 {@link ListPageProps}。
 * @returns 页头 + 可选工具行 + 内容/状态槽。
 */
export function ListPage({
  title,
  caption,
  description,
  actions,
  density = "regular",
  toolbar,
  toolbarLabel,
  state = "ready",
  stateContent,
  children,
  testId,
}: ListPageProps) {
  return (
    <div data-page-template="list" data-testid={testId}>
      <PageHeader
        title={title}
        caption={caption}
        description={description}
        actions={actions}
        density={density}
      />
      {toolbar && <Toolbar label={toolbarLabel ?? "筛选"}>{toolbar}</Toolbar>}
      {state === "ready" ? children : stateContent}
    </div>
  );
}
