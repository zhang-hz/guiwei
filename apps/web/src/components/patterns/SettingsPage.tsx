/**
 * SettingsPage：设置页的薄模板（页头 + 分区页签 + SettingsRow 分组 + 七态槽位）。
 *
 * 职责：固定「页头 → 分区导航 → 设置分组」骨架；每区独立保存与未保存确认由页面
 * 用 SettingsRow/Segmented 与路由拦截实现，模板不做持久化。
 *
 * 边界：不提供 className/style 逃生口；分区内容用 children 的 CardSection 组织。
 * 依赖方向：components/patterns → components/layout；不导入 app/screens/features。
 */
import type { ReactNode } from "react";

import { PageHeader } from "../layout/PageHeader";

import type { PatternState } from "./types";

export interface SettingsPageProps {
  /** 页面标题。 */
  title: ReactNode;
  /** 标题上方说明（账号/家庭名）。 */
  caption?: ReactNode;
  /** 标题下方说明。 */
  description?: ReactNode;
  /** 分区导航（Segmented/SettingsTabs 由页面提供）。 */
  tabs?: ReactNode;
  /** 页面七态；默认 ready。 */
  state?: PatternState;
  /** 非 ready 时渲染的状态视图（页面传 `<PageState …/>`）。 */
  stateContent?: ReactNode;
  /** 各设置分组（CardSection + SettingsRow）。 */
  children: ReactNode;
  /** 稳定选择器（测试与自动化用）。 */
  testId?: string;
}

/**
 * 渲染设置页骨架。
 *
 * @param props 见 {@link SettingsPageProps}。
 * @returns 页头 + 分区导航 + 内容/状态槽。
 */
export function SettingsPage({
  title,
  caption,
  description,
  tabs,
  state = "ready",
  stateContent,
  children,
  testId,
}: SettingsPageProps) {
  return (
    <div data-page-template="settings" data-testid={testId}>
      <PageHeader title={title} caption={caption} description={description} headingLevel={2} />
      {tabs}
      {state === "ready" ? children : stateContent}
    </div>
  );
}
