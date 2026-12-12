/**
 * 展示层数字/单位格式化（客户端唯一实现）。
 *
 * 职责：按《UI 文案与术语规范》的数字矩阵把原始数值渲染为用户可读文本：
 * - 计数：千分位、整数（`1,234`）；
 * - 金额：`¥1,234.50`（服务端以「分」存储，这里只做展示换算）；
 * - 百分比：一位小数（`40.0%`，与图形同一分母）；
 * - 尺寸：`16.0 × 12.0 × 15.0 cm`（存储单位厘米，展示带单位）；
 * - 容量：`12 件位`（统一「件位」）。
 *
 * 边界：不做业务取整（例如低库存阈值），不改变存储单位；不依赖 React。
 *
 * 依赖方向：仅标准库 `Intl`；可被任意组件/页面导入，不得反向依赖页面或数据层。
 *
 * 关键不变量：非法/缺失数值返回「—」而不是 `NaN`；同一数值在各页面输出一致；
 * 千分位与小数位由本模块统一，页面不得自行 `toFixed`/`toLocaleString`。
 */

/** 数字格式化器缓存：同一 locale/精度只创建一次，避免长列表每行构造 Intl 实例。 */
const numberFormatters = new Map<string, Intl.NumberFormat>();

/** 取指定精度的格式化器（按 locale + 精度缓存）。 */
function numberFormatter(locale: string, minimumFractionDigits: number): Intl.NumberFormat {
  const key = `${locale}:${minimumFractionDigits}`;
  let formatter = numberFormatters.get(key);
  if (!formatter) {
    formatter = new Intl.NumberFormat(locale, {
      minimumFractionDigits,
      maximumFractionDigits: minimumFractionDigits,
    });
    numberFormatters.set(key, formatter);
  }
  return formatter;
}

/** 是否为可展示的有限数字。 */
function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

/**
 * 计数：千分位整数，例如 `1,234`。
 *
 * @param value 计数；负数按原样展示（差值场景）。
 * @returns 可读计数；非法值返回「—」。
 */
export function formatCount(value: number | null | undefined): string {
  if (!isFiniteNumber(value)) return "—";
  return numberFormatter("zh-CN", 0).format(value);
}

/**
 * 金额：服务端以「分」存储，展示为 `¥1,234.50`。
 *
 * @param cents 金额（分，整数）。
 * @returns 带货币符号的两位小数；非法值返回「—」。
 */
export function formatMoneyCents(cents: number | null | undefined): string {
  if (!isFiniteNumber(cents)) return "—";
  return `¥${numberFormatter("zh-CN", 2).format(cents / 100)}`;
}

/**
 * 百分比：一位小数，例如 `40.0%`。
 *
 * @param ratio 0–1 的占比（不是 0–100）；超出范围按原值展示，由调用方保证分母一致。
 * @returns 百分比文本；非法值返回「—」。
 */
export function formatPercent(ratio: number | null | undefined): string {
  if (!isFiniteNumber(ratio)) return "—";
  return `${(ratio * 100).toFixed(1)}%`;
}

/**
 * 尺寸：`16.0 × 12.0 × 15.0 cm`（存储单位为厘米）。
 *
 * @param width 宽（厘米）。
 * @param height 高（厘米）。
 * @param depth 深（厘米）。
 * @returns 统一格式的尺寸文本；任一非法时返回「—」。
 */
export function formatDimensionsCm(
  width: number | null | undefined,
  height: number | null | undefined,
  depth: number | null | undefined,
): string {
  if (!isFiniteNumber(width) || !isFiniteNumber(height) || !isFiniteNumber(depth)) {
    return "—";
  }
  return `${width.toFixed(1)} × ${height.toFixed(1)} × ${depth.toFixed(1)} cm`;
}

/**
 * 容量：`12 件位`（物理单位统一为「件位」）。
 *
 * @param value 件位数。
 * @returns 带单位的容量文本；非法值返回「—」。
 */
export function formatCapacity(value: number | null | undefined): string {
  if (!isFiniteNumber(value)) return "—";
  return `${formatCount(value)} 件位`;
}
