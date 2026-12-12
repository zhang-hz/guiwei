/**
 * 媒体模块内部小工具：唯一约束判定、UUID 校验与安全数字转换。
 *
 * 职责：集中处理数据库错误码与输入形态判断，避免在 service 中散布字符串比较。
 *
 * 权威文档：`docs/architecture/implementation/backend.md` §6.1–§6.3；
 * `docs/architecture/backend/media-and-models.md` §5（上传校验链）。
 */

/** PostgreSQL 唯一约束冲突错误码。 */
const UNIQUE_VIOLATION = '23505';

/**
 * 判断错误是否为唯一约束冲突。
 *
 * @param error 任意错误值。
 * @returns SQLSTATE 为 `23505` 时返回 true。
 */
export function isUniqueViolation(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) {
    return false;
  }
  return (error as { code?: unknown }).code === UNIQUE_VIOLATION;
}

/** UUID 正则（v4 不限，接受标准 8-4-4-4-12 十六进制）。 */
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * 判断字符串是否为 UUID。
 *
 * @param value 待判断值。
 * @returns 为标准 UUID 形态时返回 true。
 */
export function isUuid(value: string): boolean {
  return UUID_PATTERN.test(value);
}

/**
 * 把 pg 的 bigint 字符串安全转为 number。
 *
 * @param value number 或十进制字符串。
 * @returns 安全整数；非法返回 0（调用方应仅用于数据库已知列）。
 */
export function toSafeNumber(value: string | number | null | undefined): number {
  if (typeof value === 'number') {
    return value;
  }
  if (typeof value === 'string') {
    const parsed = Number.parseInt(value, 10);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
}
