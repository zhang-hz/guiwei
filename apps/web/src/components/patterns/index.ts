/**
 * 页面模式（Pattern）出口。
 *
 * 职责：六个薄模板与确认流程的唯一入口。模板只固定「骨架 + 必备状态 + 动作位置」，
 * 内容区全部由页面 slot 填充；七态文案仍来自 app/states/page-state-copy。
 *
 * 边界：模板不包含数据获取、路由跳转、业务校验；新页面必须先选模板再写内容。
 * 依赖方向：components/patterns → components/layout、components/ui；
 * 不导入 app/screens/features，避免模板与具体页面耦合。
 */
export { AdminView, type AdminViewProps } from "./AdminView";
export {
  ConfirmFlow,
  useConfirmFlow,
  type ConfirmFlowController,
  type ConfirmFlowPhase,
  type ConfirmFlowProps,
} from "./ConfirmFlow";
export { DetailPage, type DetailPageProps } from "./DetailPage";
export { FormPage, type FormPageProps } from "./FormPage";
export { ListPage, type ListPageProps } from "./ListPage";
export { SettingsPage, type SettingsPageProps } from "./SettingsPage";
export type { PatternState } from "./types";
