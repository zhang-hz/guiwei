/**
 * 布局原语出口。
 *
 * 页面只从这里导入布局结构，不各自拼 flex/grid；结构样式在
 * styles/layout-primitives.css，可复用内容块视觉在 styles/content-blocks.css。
 *
 * 确认层的公共入口是 `components/patterns/ConfirmFlow`：`layout/ConfirmDialog` 只是它
 * 内部组合的确认表面，不从本出口暴露，避免页面绕过流程模板直接拼确认层。
 */
import "../../styles/layout-primitives.css";

export { ActionBar, type ActionBarProps } from "./ActionBar";
export {
  ActionDock,
  type ActionDockFormProps,
  type ActionDockFloatProps,
  type ActionDockPrimary,
  type ActionDockProps,
  type ActionDockSecondary,
  type ActionDockTextSecondary,
  type ActionDockTone,
} from "./ActionDock";
export { Badge, type BadgeProps, type BadgeTone } from "./Badge";
export { Banner, type BannerProps, type BannerRole } from "./Banner";
export { Chip, type ChipProps, type ChipTone } from "./Chip";
export { SectionHeader, type SectionHeaderProps } from "./SectionHeader";
export { Segmented, type SegmentedAlign, type SegmentedOption, type SegmentedProps } from "./Segmented";
export { StatePanel, type StatePanelKind, type StatePanelProps } from "./StatePanel";
export { ActionTile, type ActionTileProps, type ActionTileTone } from "./ActionTile";
export { CardSection, type CardSectionProps } from "./CardSection";
export { ChipsScroller, type ChipsScrollerProps } from "./ChipsScroller";
export { FormField, type FormFieldProps } from "./FormField";
export {
  FieldGroup,
  FormGrid,
  type FieldGroupProps,
  type FormGridProps,
  type FormGridColumns,
} from "./FieldGroup";
export {
  FormOutline,
  type FormOutlineItem,
  type FormOutlineProps,
} from "./FormOutline";
export { ListRow, type ListRowProps } from "./ListRow";
export { MediaCard, type MediaCardProps } from "./MediaCard";
export {
  MediaStage,
  type MediaStageProps,
  type MediaStageRatio,
} from "./MediaStage";
export {
  NotificationBell,
  type NotificationBellProps,
  type NotificationPanelState,
  type NotificationPreviewItem,
} from "./NotificationBell";
export { NumberStepper, type NumberStepperProps } from "./NumberStepper";
export { PageHeader, type PageHeaderDensity, type PageHeaderProps } from "./PageHeader";
export { ReminderRow, type ReminderRowProps } from "./ReminderRow";
export { RoomCard, type RoomCardProps } from "./RoomCard";
export {
  SettingsRow,
  type SettingsRowControl,
  type SettingsRowDensity,
  type SettingsRowLayout,
  type SettingsRowProps,
  type SettingsRowVariant,
} from "./SettingsRow";
export {
  SetupGuide,
  type SetupGuideProps,
  type SetupGuideStep,
} from "./SetupGuide";
export {
  Sheet,
  type SheetDetent,
  type SheetFooterVariant,
  type SheetProps,
} from "./Sheet";
export {
  SheetSection,
  type SheetSectionProps,
} from "./SheetSection";
export {
  Stack,
  type StackAlign,
  type StackDirection,
  type StackGap,
  type StackJustify,
  type StackProps,
  type StackTag,
} from "./Stack";
export { StatBlock, type StatBlockProps, type StatItem } from "./StatBlock";
export {
  ScreenScaffold,
  type ScaffoldKind,
  type ScaffoldMeasure,
  type ScaffoldNavSize,
  type ScreenScaffoldProps,
} from "./ScreenScaffold";
export {
  SelectField,
  type SelectFieldOption,
  type SelectFieldProps,
} from "./SelectField";
export {
  SliderField,
  type SliderFieldProps,
} from "./SliderField";
export { Toolbar, ToolbarRow, type ToolbarProps } from "./Toolbar";
