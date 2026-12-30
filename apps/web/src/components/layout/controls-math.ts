/**
 * 受控数值/选择控件的纯计算。
 *
 * 与组件文件分开：这里是可单测的收敛规则（区间、步长、整数草稿、检索匹配），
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

/**
 * 清洗整数输入草稿：只保留十进制数字；`allowNegative` 为真时保留前导负号。
 *
 * 空串与仅负号是合法中间态，原样返回；不钳制、不补零、不吸附步长，
 * 避免用户在键入过程中被受控值或边界重写。
 *
 * @param raw 输入框的原始字符串。
 * @param allowNegative 是否允许负数（由字段的 `min < 0` 决定）。
 * @returns 可继续编辑的整数草稿；非法字符被丢弃。
 */
export function sanitizeIntegerDraft(raw: string, allowNegative: boolean): string {
  const negative = allowNegative && raw.trimStart().startsWith("-");
  const digits = raw.replace(/\D/gu, "");
  if (digits.length === 0) return negative ? "-" : "";
  return negative ? `-${digits}` : digits;
}

/**
 * 解析整数草稿：只接受可选负号加纯十进制数字的有限整数。
 *
 * 空串、仅负号、小数/指数写法和非有限值都按“非法草稿”处理。
 *
 * @param raw 整数草稿或字段原始值。
 * @returns 解析后的有限整数；不符合时返回 `null`。
 */
export function parseIntegerDraft(raw: string): number | null {
  const text = raw.trim();
  if (!/^-?\d+$/u.test(text)) return null;
  const value = Number(text);
  return Number.isFinite(value) && Number.isInteger(value) ? value : null;
}

/**
 * 提交整数草稿：空串/非法草稿回落 `fallback`，有限整数按 [min, max] 收敛。
 *
 * 只收敛区间、不吸附步长；步进按钮与方向键仍走 {@link clampStepperValue}。
 *
 * @param raw 当前草稿。
 * @param fallback 当前受控值，空串或非法草稿时用于回显。
 * @param min 允许的最小整数。
 * @param max 允许的最大整数。
 * @returns 应提交并回显的整数。
 */
export function resolveIntegerDraft(
  raw: string,
  fallback: number,
  min: number,
  max: number,
): number {
  const parsed = parseIntegerDraft(raw);
  if (parsed === null) return fallback;
  return Math.min(max, Math.max(min, parsed));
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
