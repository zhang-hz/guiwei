/**
 * 通知域业务错误：可映射为 Problem+JSON 的错误形状。
 *
 * 职责：让 notify service 在不依赖 API 层的前提下抛出稳定错误码（`{statusCode, code, detail}`，
 * 由 API 错误插件统一映射）；跨家庭与不存在统一 404，不泄露存在性。
 *
 * 权威文档：`docs/architecture/implementation/data-and-api.md` §8（错误码注册表）、§7.13（通知端点）。
 *
 * 维护归属：通知与提醒。
 */

/** 通知域业务错误。 */
export class NotifyDomainError extends Error {
  /** 稳定错误码（共享注册表取值）。 */
  public readonly code: string;
  /** HTTP 状态码。 */
  public readonly statusCode: number;
  /** 可展示中文详情。 */
  public readonly detail: string;
  /** Problem 扩展字段（当前为空；保留给 409/404 详情）。 */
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
    this.name = 'NotifyDomainError';
    this.code = code;
    this.statusCode = statusCode;
    this.detail = detail;
    this.extension = extension;
  }
}

/** 判断任意值为通知域错误。 */
export function isNotifyDomainError(value: unknown): value is NotifyDomainError {
  return value instanceof NotifyDomainError;
}

/** 通知/提醒不存在或不属于当前家庭（统一 404）。 */
export function notifyNotFound(what: string): NotifyDomainError {
  return new NotifyDomainError('NOT_FOUND', `${what}不存在`, 404);
}

/** 游标非法（与筛选组合不匹配/损坏）。 */
export function invalidNotifyCursor(): NotifyDomainError {
  return new NotifyDomainError('INVALID_CURSOR', '游标非法', 400);
}
