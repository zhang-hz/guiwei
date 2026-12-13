/**
 * 媒体模块领域错误。
 *
 * 职责：把上传/存储/鉴权/配额失败映射为共享稳定错误码与 HTTP 状态；
 * API 错误处理器按 `{statusCode, code, detail}` 结构统一映射为 Problem+JSON（不依赖本类）。
 *
 * 权威文档：`docs/architecture/implementation/data-and-api.md` §6.2（Problem+JSON）、§8（错误码注册表）、
 * `docs/architecture/backend/media-and-models.md` §6（失败与降级）。
 *
 * 约束：`detail` 只含可安全展示的中文摘要，不含磁盘路径、fileId 泄露信息或供应商原文。
 */
import { ERROR_CATALOG, type ErrorCode } from '@guiwei/shared';

/**
 * 媒体域错误。
 *
 * @remarks 状态码由错误码注册表决定，禁止在调用处自定义状态；`code` 必须是注册表已登记取值。
 */
export class MediaError extends Error {
  /** 稳定错误码。 */
  public readonly code: ErrorCode;
  /** 与注册表一致的 HTTP 状态码。 */
  public readonly statusCode: number;
  /** 可安全展示的中文详情。 */
  public readonly detail: string;

  /**
   * @param code 稳定错误码。
   * @param detail 中文详情；不得包含敏感数据。
   */
  public constructor(code: ErrorCode, detail: string) {
    super(`${code}: ${detail}`);
    this.name = 'MediaError';
    this.code = code;
    this.statusCode = ERROR_CATALOG[code].httpStatus;
    this.detail = detail;
  }
}

/** 判断任意值为媒体域错误。 */
export function isMediaError(value: unknown): value is MediaError {
  return value instanceof MediaError;
}

/**
 * 资源不存在（含跨家庭/跨用户，统一 404 不泄露存在性）。
 *
 * @param detail 中文细节。
 * @returns 404 `NOT_FOUND`。
 */
export function notFound(detail = '资源不存在或不可访问'): MediaError {
  return new MediaError('NOT_FOUND', detail);
}

/**
 * 格式不受支持（含 HEIC/HEIF 与声明 MIME 不符）。
 *
 * @param detail 中文细节；建议给出可转换格式提示。
 * @returns 415 `UNSUPPORTED_FORMAT`。
 */
export function unsupportedFormat(detail: string): MediaError {
  return new MediaError('UNSUPPORTED_FORMAT', detail);
}

/**
 * 上传会话状态非法（已完成/已取消/已过期/非本人）。
 *
 * @param detail 中文细节。
 * @returns 409 `UPLOAD_STATE_INVALID`。
 */
export function uploadStateInvalid(detail: string): MediaError {
  return new MediaError('UPLOAD_STATE_INVALID', detail);
}

/**
 * 家庭媒体配额不足。
 *
 * @param detail 中文细节。
 * @returns 429 `QUOTA_EXCEEDED`。
 */
export function quotaExceeded(detail: string): MediaError {
  return new MediaError('QUOTA_EXCEEDED', detail);
}

/**
 * 磁盘水位达到写入阈值。
 *
 * @param detail 中文细节。
 * @returns 507 `STORAGE_FULL`。
 */
export function storageFull(detail: string): MediaError {
  return new MediaError('STORAGE_FULL', detail);
}

/**
 * 请求体超过大小上限。
 *
 * @param detail 中文细节。
 * @returns 413 `PAYLOAD_TOO_LARGE`。
 */
export function payloadTooLarge(detail: string): MediaError {
  return new MediaError('PAYLOAD_TOO_LARGE', detail);
}

/**
 * 资源冲突（如跨家庭相同内容）。
 *
 * @param detail 中文细节；不得包含另一家庭的 fileId。
 * @returns 409 `CONFLICT`。
 */
export function mediaConflict(detail: string): MediaError {
  return new MediaError('CONFLICT', detail);
}

/**
 * 角色/权限不足。
 *
 * @param detail 中文细节。
 * @returns 403 `FORBIDDEN`。
 */
export function mediaForbidden(detail = '当前角色不允许该操作'): MediaError {
  return new MediaError('FORBIDDEN', detail);
}
