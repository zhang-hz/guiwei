/**
 * 管理域业务错误：可映射为 Problem+JSON 的错误形状。
 *
 * 职责：让 admin service 在不依赖 API 层的前提下抛出稳定错误码（`{statusCode, code, detail}`，
 * 由 API 错误插件统一映射）；跨家庭/不存在统一 404，非法状态 409，参数/文件内容非法 422。
 *
 * 权威文档：`docs/architecture/implementation/data-and-api.md` §8（错误码注册表）、§7.16（管理端点）。
 *
 * 维护归属：管理与运维。
 */

/** 管理域业务错误。 */
export class AdminDomainError extends Error {
  /** 稳定错误码。 */
  public readonly code: string;
  /** HTTP 状态码。 */
  public readonly statusCode: number;
  /** 可展示中文详情。 */
  public readonly detail: string;
  /** Problem 扩展字段。 */
  public readonly extension: Readonly<Record<string, unknown>>;

  /**
   * @param code 稳定错误码。
   * @param detail 中文详情。
   * @param statusCode HTTP 状态码（默认 409）。
   * @param extension Problem 扩展字段。
   */
  public constructor(
    code: string,
    detail: string,
    statusCode = 409,
    extension: Readonly<Record<string, unknown>> = {},
  ) {
    super(`${code}: ${detail}`);
    this.name = 'AdminDomainError';
    this.code = code;
    this.statusCode = statusCode;
    this.detail = detail;
    this.extension = extension;
  }
}

/** 判断任意值为管理域错误。 */
export function isAdminDomainError(value: unknown): value is AdminDomainError {
  return value instanceof AdminDomainError;
}

/** 资源不存在或不属于当前家庭（统一 404）。 */
export function adminNotFound(what: string): AdminDomainError {
  return new AdminDomainError('NOT_FOUND', `${what}不存在`, 404);
}

/** 非法游标（与筛选组合不匹配/损坏）。 */
export function invalidAdminCursor(): AdminDomainError {
  return new AdminDomainError('INVALID_CURSOR', '游标非法', 400);
}

/** 状态不允许该操作（如任务非 dead 重试、导出未就绪下载）。 */
export function adminStateConflict(detail: string): AdminDomainError {
  return new AdminDomainError('CONFLICT', detail, 409);
}

/** 参数/文件内容非法（CSV 缺列、哈希不一致等）。 */
export function adminValidationFailed(detail: string): AdminDomainError {
  return new AdminDomainError('VALIDATION_FAILED', detail, 422);
}
