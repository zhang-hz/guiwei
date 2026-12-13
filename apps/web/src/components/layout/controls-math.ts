/**
 * 受控数值/选择控件的纯计算。
 *
 * 与组件文件分开：这里是可单测的收敛规则（区间、步长、检索匹配），
 * 组件只负责渲染与事件，避免同一套换算在 NumberStepper / SliderField 里各写一份。
 */

/** 检索匹配所需的最小形状；与 SelectFieldOption 结构兼容，避免反向依赖组件文件。 */
export interface SearchableOption {
  value: string;
  label: string;
  hint?: string;
  keywords?: string;
}

/** 收敛到 [min, max] 并落在步长网格上（按钮与键盘步进使用）。 */
export function clampStepperValue(value: number, min: number, max: number, step: number): number {
  if (!Number.isFinite(value)) return min;
  const snapped = Math.round((value - min) / step) * step + min;
  return Math.min(max, Math.max(min, snapped));
}

/** 收敛到区间内并落在步长网格上（滑杆拖拽与键盘使用）。 */
export function clampSliderValue(value: number, min: number, max: number, step: number): number {
  if (!Number.isFinite(value)) return min;
  const snapped = Math.round((value - min) / step) * step + min;
  return Math.min(max, Math.max(min, snapped));
}

/** 选项匹配：值、显示名、副文案与检索词都参与，忽略大小写与空白。 */
export function matchesSelectQuery(option: SearchableOption, query: string): boolean {
  const needle = query.trim().toLowerCase();
  if (needle.length === 0) return true;
  return [option.value, option.label, option.hint ?? "", option.keywords ?? ""].some((text) =>
    text.toLowerCase().includes(needle),
  );
}
