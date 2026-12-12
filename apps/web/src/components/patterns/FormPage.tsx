/**
 * FormPage：表单/表单式流程页的薄模板（脚手架 + 分组字段 + 底部操作区 + 七态槽位）。
 *
 * 职责：固定 pushed/auth 形态的页面骨架、操作区位置与状态位；字段分组由页面用
 * FormField/字段原语填充，保存/取消的禁用原因与校验文案由页面提供。
 *
 * 边界：不做校验与保存；未保存离开确认由页面在路由层拦截；不提供 className 逃生口。
 *
 * 依赖方向：components/patterns → components/layout；不导入 app/screens/features。
 */
import type { ReactNode } from "react";

import { ScreenScaffold } from "../layout/ScreenScaffold";

import type { PatternState } from "./types";

export interface FormPageProps {
  /** 导航标题。 */
  title: string;
  /** 导航副标题（步骤/上下文）。 */
  subtitle?: string;
  /** 返回动作。 */
  onBack?: () => void;
  /** 导航右侧动作（1–2 个 44×44 控件）。 */
  navRight?: ReactNode;
  /** 页面表面基调；仅随阶段变化的取景流程需要（固定深色路由由壳层路由登记表声明）。 */
  surface?: "paper" | "camera" | "scan";
  /** 页面七态；默认 ready。 */
  state?: PatternState;
  /** 非 ready 时渲染的状态视图（页面传 `<PageState …/>`）。 */
  stateContent?: ReactNode;
  /** 底部浮动操作组（通常 ActionBar；渲染在安全区之上的透明浮动坞，页面保证主按钮=保存）。 */
  actionBar?: ReactNode;
  /** 表单分组内容。 */
  children: ReactNode;
  /** 稳定选择器（测试与自动化用）。 */
  testId?: string;
}

/**
 * 渲染表单页骨架。
 *
 * @param props 见 {@link FormPageProps}。
 * @returns ScreenScaffold（导航 + 内容 + 底部浮动操作 + 状态槽）。
 */
export function FormPage({
  title,
  subtitle,
  onBack,
  navRight,
  surface = "paper",
  state = "ready",
  stateContent,
  actionBar,
  children,
  testId,
}: FormPageProps) {
  return (
    <div data-page-template="form" data-testid={testId}>
      <ScreenScaffold
        kind="pushed"
        title={title}
        subtitle={subtitle}
        onBack={onBack}
        navRight={navRight}
        surface={surface}
        actionBar={actionBar}
        state={state === "ready" ? null : stateContent}
      >
        {children}
      </ScreenScaffold>
    </div>
  );
}
