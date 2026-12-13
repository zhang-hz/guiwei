/**
 * Segmented：视图内切换的唯一公共入口（三层页签中的 Segmented 层）。
 *
 * 职责：统一 tablist 语义、`aria-selected` 选中态与共享 `.segmented*` 视觉；
 * 页面不再手拼页签或用 `.is-active` 表达选中。宽度策略由 `align` 表达：默认收在
 * 内容宽，避免被 flex/grid 容器拉成整行空药丸；只有需要占满容器时才传 `stretch`。
 *
 * 边界：只做「同一视图内的互斥切换」，导航页签由壳层 TabBar 承担；
 * 过滤标签用 Chip；不提供 className/style 逃生口。
 *
 * 依赖方向：只依赖 React、共享图标与共享材质类（`.glass`）；不导入页面/feature 模块。
 *
 * 视觉来源：共享控件层 `.segmented*`；选中态选择器消费 `aria-selected`，宽度策略消费
 * `data-align`，页面不直接书写这些类名。
 */
import { useRef, type KeyboardEvent } from "react";

import { Icon, type IconName } from "../../lib/icons";

/** 宽度策略：start 收在内容宽（默认），stretch 占满容器并均分项宽。 */
export type SegmentedAlign = "start" | "stretch";

/** 单个分段选项。 */
export interface SegmentedOption<T extends string> {
  value: T;
  label: string;
  icon?: IconName;
}

export interface SegmentedProps<T extends string> {
  options: readonly SegmentedOption<T>[];
  /** 当前选中值（受控）。 */
  value: T;
  /** 选中变化回调。 */
  onChange: (value: T) => void;
  /** 宽度策略；默认 `start`，不被容器拉成整行空药丸。 */
  align?: SegmentedAlign;
  /** 为每个选项生成 `${prefix}-${value}` 的稳定选择器。 */
  testIdPrefix?: string;
  /** 页签组的无障碍名称；页面不得再自绘 tablist。 */
  ariaLabel?: string;
}

/**
 * 渲染分段切换控件。
 *
 * @param props 见 {@link SegmentedProps}。
 * @returns 带 `role="tablist"` 的容器与 `role="tab"` 按钮；选中态只用 `aria-selected`。
 */
export function Segmented<T extends string>({
  options,
  value,
  onChange,
  align = "start",
  testIdPrefix,
  ariaLabel,
}: SegmentedProps<T>) {
  const buttonsRef = useRef<Record<string, HTMLButtonElement | null>>({});
  const activeIndex = Math.max(
    0,
    options.findIndex((option) => option.value === value),
  );

  /**
   * 页签组键盘契约：方向键在组内循环并同时切换内容（WAI-ARIA tabs 的自动激活模式），
   * Home/End 跳到首/末项。roving tabindex 保证 Tab 只停在当前项，不会逐个遍历。
   */
  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (options.length === 0) return;
    let nextIndex: number | null = null;
    if (event.key === "ArrowRight" || event.key === "ArrowDown") {
      nextIndex = (activeIndex + 1) % options.length;
    } else if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
      nextIndex = (activeIndex - 1 + options.length) % options.length;
    } else if (event.key === "Home") {
      nextIndex = 0;
    } else if (event.key === "End") {
      nextIndex = options.length - 1;
    }
    if (nextIndex === null) return;
    event.preventDefault();
    const next = options[nextIndex];
    if (!next) return;
    buttonsRef.current[next.value]?.focus();
    onChange(next.value);
  };

  return (
    <div
      className="segmented glass glass--thin"
      role="tablist"
      aria-label={ariaLabel}
      data-align={align}
      onKeyDown={handleKeyDown}
    >
      {options.map((option) => (
        <button
          key={option.value}
          ref={(element) => {
            buttonsRef.current[option.value] = element;
          }}
          type="button"
          role="tab"
          aria-selected={option.value === value}
          tabIndex={option.value === value ? 0 : -1}
          className="segmented__item"
          data-testid={testIdPrefix ? `${testIdPrefix}-${option.value}` : undefined}
          onClick={() => onChange(option.value)}
        >
          {option.icon && <Icon name={option.icon} size={15} strokeWidth={2} />}
          {option.label}
        </button>
      ))}
    </div>
  );
}
