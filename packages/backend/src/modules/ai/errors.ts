/**
 * AI 运行时领域错误：成员未授予、配额/限流耗尽、AI 不可用与照片不可读。
 *
 * 职责：把 AI 失败映射为共享稳定错误码的 Problem+JSON（API 错误处理器按
 * `{statusCode,code,detail}` 识别），并提供 Provider 失败/结构化输出非法的统一映射入口。
 * 运行时 AI 只有两种合法结果：真实结果或明确错误；因此这里不存在「降级成功」的返回形状。
 *
 * 错误码选择（不新增共享错误码，保持契约封闭）：
 * - AI 关闭/未配置视觉/Provider 失败/超时/输出非法 → 503 `AI_UNAVAILABLE`；
 * - Provider 限流 → 429 `RATE_LIMITED`（带 `retryAfter`）；
 * - 月度配额耗尽 → 429 `QUOTA_EXCEEDED`；
 * - 成员未授予 → 403 `FORBIDDEN`；
 * - 识别照片不存在/不可读 → 404 `NOT_FOUND`。
 *
 * @remarks 契约建议的 `AI_PROVIDER_FAILED`/`AI_OUTPUT_INVALID` 尚未登记；新增错误码属于共享
 * 契约变更，需 contracts 协同与用户批准，当前用 `detail` 区分原因且不改变错误码语义。
 */
import { ERROR_CATALOG, type ErrorCode } from '@guiwei/shared';

import type { AiProviderFailure } from './types.js';

/** AI 域错误。 */
export class AiDomainError extends Error {
  public readonly code: ErrorCode;
  public readonly statusCode: number;
  public readonly detail: string;
  /** Problem 扩展字段（如限流的 `retryAfter` 秒数）。 */
  public readonly extension: Readonly<Record<string, unknown>>;

  /**
   * @param code 共享错误码。
   * @param detail 中文详情。
   * @param extension Problem 扩展字段（可选）。
   */
  public constructor(code: ErrorCode, detail: string, extension: Readonly<Record<string, unknown>> = {}) {
    super(`${code}: ${detail}`);
    this.name = 'AiDomainError';
    this.code = code;
    this.statusCode = ERROR_CATALOG[code].httpStatus;
    this.detail = detail;
    this.extension = extension;
  }
}

/** 成员未获 AI 授予（403）。 */
export function aiForbidden(): AiDomainError {
  return new AiDomainError('FORBIDDEN', '当前成员未获管理员授予 AI 能力');
}

/** 能力月度配额耗尽（429）。 */
export function aiQuotaExceeded(capability: string): AiDomainError {
  return new AiDomainError('QUOTA_EXCEEDED', `AI 能力「${capability}」本月额度已用完`);
}

/**
 * AI 能力不可用（503）。
 *
 * @param detail 缺失能力/失败阶段的可读说明（不含密钥与上游正文）。
 * @returns 503 `AI_UNAVAILABLE`。
 */
export function aiUnavailable(detail = 'AI 能力暂不可用'): AiDomainError {
  return new AiDomainError('AI_UNAVAILABLE', detail);
}

/**
 * AI Provider 限流（429）。
 *
 * @param retryAfterSeconds 建议退避秒数（至少 1）。
 * @returns 带 `retryAfter` 扩展的 429 `RATE_LIMITED`。
 */
export function aiRateLimited(retryAfterSeconds = 60): AiDomainError {
  return new AiDomainError('RATE_LIMITED', 'AI 请求过于频繁，请稍后重试', {
    retryAfter: Math.max(1, Math.ceil(retryAfterSeconds)),
  });
}

/**
 * 识别所需照片不存在或不可读（404）。
 *
 * @returns 404 `NOT_FOUND`；不暴露媒体存储内部信息。
 */
export function aiImageUnreadable(): AiDomainError {
  return new AiDomainError('NOT_FOUND', 'AI 识别所需的照片不存在或不可读');
}

/**
 * Provider 失败 → 稳定错误码。
 *
 * @param failure Provider 失败结果（分类来自 Harness 网关）。
 * @returns 429 `RATE_LIMITED` 或 503 `AI_UNAVAILABLE`；不携带上游正文。
 */
export function providerFailureError(failure: AiProviderFailure): AiDomainError {
  if (failure.kind === 'rate_limited') {
    return aiRateLimited();
  }
  if (failure.kind === 'invalid_response') {
    return aiUnavailable('AI 模型输出不符合契约（输出非法）');
  }
  return aiUnavailable('AI Provider 调用失败或超时');
}

/**
 * 结构化输出非法 → 503。
 *
 * @param stage `json` 解析失败、`schema` 结构不符合契约、`empty-answer` 模型未生成有效答案。
 * @returns 503 `AI_UNAVAILABLE`。
 */
export function outputInvalidError(stage: 'json' | 'schema' | 'empty-answer'): AiDomainError {
  const detail =
    stage === 'json'
      ? 'AI 输出不是合法 JSON，未返回结果'
      : stage === 'schema'
        ? 'AI 输出不符合结构契约，未返回结果'
        : 'AI 未生成有效答案，未返回结果';
  return aiUnavailable(detail);
}
