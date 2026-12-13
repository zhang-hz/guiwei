/**
 * 表单原语统一出口。
 *
 * 职责：把表单字段/受控控件的公共入口收敛到一处——字段容器（FormField）、
 * 文本输入（Input/Textarea/SearchField）、选择（SelectField/SliderField/NumberStepper）、
 * 勾选（Checkbox/Radio/Switch）与领域控件（ColorPicker/TagEditor/…）。
 *
 * 边界：这里是纯再导出入口，不引入新的样式文件；视觉分别由共享控件层与各组件
 * 私有 CSS Module 承担。页面只从这里导入表单原语，不再内联拼 input 外观。
 *
 * 依赖方向：components/fields → components/layout、components/ui；不得反向依赖页面。
 */
export { Input, type InputProps, type InputType } from "./Input";
export { Textarea, type TextareaProps } from "./Textarea";
export { SearchField, type SearchFieldProps } from "./SearchField";
export { Checkbox, type CheckboxProps } from "./Checkbox";
export { Radio, type RadioProps } from "./Radio";
export { Switch, type SwitchProps } from "./Switch";

export {
  ColorPicker,
  type ColorPickerProps,
  type ColorPreset,
  type ColorPresetInput,
} from "./ColorPicker";
export { DateField, type DateFieldProps } from "./DateField";
export { DimensionGroup, type DimensionGroupProps, type DimensionValue } from "./DimensionGroup";
export { PackagingEditor, type PackagingEditorProps } from "./PackagingEditor";
export { QuantityStepper, type QuantityStepperProps } from "./QuantityStepper";
export { SpecRows, type SpecRowValue, type SpecRowsProps } from "./SpecRows";
export { StatusField, type StatusFieldProps, type StatusOption } from "./StatusField";
export { TagEditor, type TagEditorProps } from "./TagEditor";

export { FormField, type FormFieldProps } from "../layout/FormField";
export { SelectField, type SelectFieldOption, type SelectFieldProps } from "../layout/SelectField";
export { SliderField, type SliderFieldProps } from "../layout/SliderField";
export { NumberStepper, type NumberStepperProps } from "../layout/NumberStepper";
