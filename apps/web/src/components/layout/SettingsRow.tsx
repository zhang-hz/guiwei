/**
 * SettingsRow：标签 + 值/控件的设置行（regular），以及父开关下的子参数行（dependent）。
 *
 * regular 形态：标签永不换行，控件在右侧可收缩；这是「家庭时区」被挤成竖排的结构性修复。
 *
 * dependent 形态：把「父开关 → 子数值参数」的依赖关系表达为结构而不是顺序：
 * - 子行缩进并带左侧引导线，读者能看出它属于上一个开关；
 * - `layout="inline"`：标签左、控件右、单位后缀固定列（步进类参数）；
 * - `layout="stack"`：标签一行、控件整行（滑杆类参数，读数由控件自身在右上提供）；
 * - 说明/范围落在整行下方；父开关关闭时控件禁用且说明替换为禁用原因，值不丢；
 * - 校验错误替换说明并通过 `aria-describedby` 关联到控件，`role=alert` 播报。
 *
 * 边界：
 * - 不持有开关状态、不做校验、不写保存；父级通过 `disabled`/`disabledReason`/`error` 注入；
 * - 不渲染父开关（父行仍是 regular 形态），避免把「父子」压成一种行；
 * - 单位只在行尾显示，不写进 label；读屏单位由控件 `aria-valuetext` 提供。
 *
 * 依赖方向：components/layout → React + L1 `styles/layout-primitives.css` 的 `.settings-row` 体系；
 * 不导入页面/feature，也不新增组件私有 Module（dependent 变体的视觉仍属共享行体系）。
 *
 * 关键不变量：
 * - 子行禁用不等于隐藏——值保留、原因可读、重新开启后继续可编辑；
 * - 视觉只消费 token，不新增字号/间距档位。
 */
import { useId, type ReactNode } from "react";

/** 密度档：regular 为标准行高；compact 只收紧行高与上下内边距。 */
export type SettingsRowDensity = "regular" | "compact";

/** 行形态：regular 是设置行；dependent 是父开关下的子参数行。 */
export type SettingsRowVariant = "regular" | "dependent";

/** dependent 子参数行布局：inline 适合步进器；stack 适合滑杆等整行控件。 */
export type SettingsRowLayout = "inline" | "stack";

/** 控件渲染结果；dependent 行可传函数以拿到需绑定的 `aria-describedby` id。 */
export type SettingsRowControl = ReactNode | ((describedBy: string) => ReactNode);

export interface SettingsRowProps {
  /** 标签（不换行、不带单位）。 */
  label: string;
  /**
   * 行形态：regular（默认）或 dependent（父开关下子参数行）。
   * dependent 形态额外读取 layout/unit/disabled/disabledReason/error。
   */
  variant?: SettingsRowVariant;
  /**
   * 通用密度档：compact 用于表单型/信息密集页面（至少被新建柜子与物品编辑复用），
   * 只收紧行高，不改变标签与值的字号层级。
   */
  density?: SettingsRowDensity;
  /** 只读值；与 control 二选一或并用。 */
  value?: ReactNode;
  /**
   * 右侧控件（Switch、按钮、输入框）。
   * dependent 形态可传 `(describedBy) => ReactNode`，把说明/错误 id 绑到控件的 `aria-describedby`。
   */
  control?: SettingsRowControl;
  /** 辅助说明；也用于展示校验错误（配合 invalid）；dependent 形态下被禁用原因/错误替换。 */
  description?: string | null;
  /** 校验失败：说明文字切换为危险色。 */
  invalid?: boolean;
  /** dependent 布局档：inline（标签左/控件右/单位后缀）或 stack（控件整行）。 */
  layout?: SettingsRowLayout;
  /** dependent 单位后缀（天/%/次）；视觉上固定列显示，读屏由控件 `aria-valuetext` 提供。 */
  unit?: string;
  /** dependent 父开关关闭时的解释；提供时说明替换为该句，控件应同时禁用。 */
  disabledReason?: string | null;
  /** dependent 校验错误；替换说明并 `role=alert`。 */
  error?: string | null;
  /** dependent 是否禁用（父开关关闭或只读权限）。 */
  disabled?: boolean;
  testId?: string;
}

/**
 * 渲染设置行（regular 或 dependent 子参数行）。
 *
 * @param props 见 {@link SettingsRowProps}。
 * @returns 设置行容器；dependent 形态输出缩进子行（标签/控件/单位/说明）。
 */
export function SettingsRow({
  label,
  variant = "regular",
  value,
  control,
  description,
  invalid = false,
  density = "regular",
  layout = "inline",
  unit,
  disabledReason,
  error,
  disabled = false,
  testId,
}: SettingsRowProps) {
  const helpId = useId();
  const dependent = variant === "dependent";
  const resolvedControl =
    typeof control === "function" ? control(helpId) : control;
  const dependentHelp = error ?? disabledReason ?? description;
  const helpText = dependent ? dependentHelp : description;
  const helpTone = error ? "error" : disabledReason ? "disabled" : "hint";

  return (
    <div
      className="settings-row"
      data-variant={dependent ? "dependent" : undefined}
      data-layout={dependent ? layout : undefined}
      data-density={density}
      data-invalid={invalid || Boolean(error) ? "1" : "0"}
      data-disabled={dependent && disabled ? "1" : "0"}
      data-testid={testId}
    >
      <span className="settings-row__label">{label}</span>
      <span className="settings-row__content">
        {value !== undefined && <span className="settings-row__value">{value}</span>}
        {resolvedControl}
      </span>
      {dependent && unit !== undefined && <span className="settings-row__unit">{unit}</span>}
      {helpText !== undefined && helpText !== null && (
        <p
          className="settings-row__description"
          id={dependent ? helpId : undefined}
          role={error ? "alert" : undefined}
          data-tone={dependent ? helpTone : undefined}
        >
          {helpText}
        </p>
      )}
    </div>
  );
}
