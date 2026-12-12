/**
 * 按钮系统出口：Button / IconButton / LinkButton / TableRowAction / RowButton / ChipButton。
 *
 * 职责：为客户端与管理台提供同一套受控按钮 API；页面与 feature 只从这里
 * 导入按钮组件，不再直接拼 `.btn*` 类或自定义高度。
 *
 * 边界：视觉与尺寸 token 仍归 styles/tokens.css 与 styles/controls.css 所有；
 * 本出口不引入新的样式文件，也不做页面级布局。
 *
 * 依赖方向：components/ui → components/layout（仅被其消费）→ pages；
 * styles/ 不得反向导入本模块。
 *
 * 关键不变量：按钮组件名与导出类型稳定；页面不绕过本出口自行拼按钮类或原生 `<button>`。
 */
export { Button, type ButtonProps, type ButtonSize, type ButtonVariant } from "./Button";
export {
  IconButton,
  type IconButtonProps,
  type IconButtonSize,
  type IconButtonTone,
} from "./IconButton";
export {
  LinkButton,
  type LinkButtonProps,
  type LinkButtonTone,
} from "./LinkButton";
export {
  TableRowAction,
  type TableRowActionProps,
  type TableRowActionTone,
} from "./TableRowAction";
export { RowButton, type RowButtonLayout, type RowButtonProps } from "./RowButton";
export { ChipButton, type ChipButtonProps, type ChipButtonTone } from "./ChipButton";
