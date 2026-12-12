/**
 * 纯 JSON 值判定（Kit 内部共享谓词）。
 *
 * 职责：为 canonical JSON 序列化与 IR 规范化提供同一个“普通对象”判定。
 *
 * 边界：只判断非 null、非数组的 object；不递归、不校验原型链。
 */

/**
 * 判断值是否为普通 JSON 对象（非 null、非数组）。
 *
 * @param value 任意值。
 * @returns 是普通对象时为 true。
 */
export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
