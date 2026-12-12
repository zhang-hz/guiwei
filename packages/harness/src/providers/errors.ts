/**
 * Provider 适配器错误：结构化分类与可重试性判定。
 *
 * 职责：把各 Provider 的协议差异（HTTP 状态、网络异常、内容拒绝）归一为稳定分类；
 * 错误结构只保留分类、状态码、重试等待与请求 ID，**不保留上游原始响应正文与密钥**。
 *
 * 权威文档：`docs/architecture/implementation/model-and-ai.md` §9.2「路由与降级规则」、
 * §11.1「失败分类（统一分类码）」。
 *
 * 约束：
 * - 适配器不得把 transport 抛出的原始错误 message 直接透传；统一经 {@link sanitizeErrorMessage}。
 * - 内容拒绝（`refusal`）与非法响应（`invalid_response`）不可盲目重试，不触发静默降级。
 *
 * 维护归属：AI Harness 与网关（backend-platform）。
 */
import type { AiFailureCode } from '../contracts/failure.js';
import { createFailure } from '../contracts/failure.js';
import type { RunFailure } from '../contracts/failure.js';
import type { JsonValue } from '../schema/json-schema.js';

/** Provider 调用错误分类。 */
export type ProviderErrorKind =
  | 'timeout'
  | 'network'
  | 'rate_limited'
  | 'server_error'
  | 'auth_error'
  | 'client_error'
  | 'refusal'
  | 'invalid_response'
  | 'canceled';

/** 各分类的默认可重试性：只重试网络/超时/限流/5xx。 */
const RETRYABLE_KINDS: ReadonlySet<ProviderErrorKind> = new Set<ProviderErrorKind>([
  'timeout',
  'network',
  'rate_limited',
  'server_error',
]);

/** 错误摘要最大长度：错误信息只用于排查，不放正文。 */
const MAX_ERROR_MESSAGE_CHARS = 300;

/**
 * 清理错误摘要中的疑似密钥并限长。
 *
 * @param message 原始摘要。
 * @param maxChars 最大字符数，默认 300。
 * @returns 移除 `sk-…`、`Bearer …` 等疑似凭据模式、压缩空白后的短摘要。
 */
export function sanitizeErrorMessage(message: string, maxChars = MAX_ERROR_MESSAGE_CHARS): string {
  const withoutSecrets = message
    .replace(/sk-[A-Za-z0-9_-]{6,}/g, '[REDACTED]')
    .replace(/Bearer\s+[A-Za-z0-9._~+/-]{8,}=*/gi, 'Bearer [REDACTED]')
    .replace(/\s+/g, ' ')
    .trim();
  return withoutSecrets.length <= maxChars ? withoutSecrets : `${withoutSecrets.slice(0, maxChars)}…`;
}

/** Provider 适配器错误的可选元数据。 */
export interface ProviderErrorOptions {
  /** HTTP 状态码；传输层异常省略。 */
  readonly statusCode?: number;
  /** 建议重试等待，毫秒；来自 429/503 的 `Retry-After`。 */
  readonly retryAfterMs?: number;
  /** 覆盖默认重试性；仅在协议语义明确时使用。 */
  readonly retryable?: boolean;
  /** Provider 请求 ID；用于排查，不含正文。 */
  readonly providerRequestId?: string;
  /** 机器可读补充信息（如 `finishReason`、`fieldPaths`）。 */
  readonly details?: JsonValue;
}

/**
 * 结构化 Provider 错误。
 *
 * @remarks 只允许适配器抛出该类；网关按 {@link ProviderError.kind} 与 `retryable` 决定重试/回退。
 */
export class ProviderError extends Error {
  /** 错误分类。 */
  public readonly kind: ProviderErrorKind;
  /** 是否允许网关重试。 */
  public readonly retryable: boolean;
  /** HTTP 状态码；传输层异常为 `undefined`。 */
  public readonly statusCode?: number;
  /** 建议重试等待，毫秒。 */
  public readonly retryAfterMs?: number;
  /** Provider 请求 ID。 */
  public readonly providerRequestId?: string;
  /** 机器可读补充信息。 */
  public readonly details?: JsonValue;

  /**
   * @param kind 错误分类。
   * @param message 中文短摘要（会经 {@link sanitizeErrorMessage} 清理）。
   * @param options 可选元数据。
   */
  public constructor(kind: ProviderErrorKind, message: string, options: ProviderErrorOptions = {}) {
    super(sanitizeErrorMessage(message));
    this.name = 'ProviderError';
    this.kind = kind;
    this.retryable = options.retryable ?? RETRYABLE_KINDS.has(kind);
    this.statusCode = options.statusCode;
    this.retryAfterMs = options.retryAfterMs;
    this.providerRequestId = options.providerRequestId;
    this.details = options.details;
  }

  /**
   * 把 Provider 错误映射为统一失败分类。
   *
   * @param provider 出错的 Provider 标识。
   * @returns 结构化 {@link RunFailure}；不含上游原文。
   */
  public toFailure(provider?: string): RunFailure {
    return createFailure(kindToFailureCode(this.kind), this.message, {
      retryable: this.retryable,
      ...(this.statusCode === undefined && this.providerRequestId === undefined
        ? {}
        : {
            details: {
              ...(provider === undefined ? {} : { provider }),
              ...(this.statusCode === undefined ? {} : { httpStatus: this.statusCode }),
              ...(this.providerRequestId === undefined ? {} : { providerRequestId: this.providerRequestId }),
              kind: this.kind,
            },
          }),
    });
  }
}

/**
 * Provider 错误分类 → 统一失败分类码。
 *
 * @param kind Provider 错误分类。
 * @returns 统一失败分类码；内容拒绝映射 `provider_refusal`，非法响应映射 `schema_invalid`。
 */
export function kindToFailureCode(kind: ProviderErrorKind): AiFailureCode {
  switch (kind) {
    case 'timeout':
      return 'provider_timeout';
    case 'network':
    case 'server_error':
    case 'client_error':
    case 'auth_error':
      return 'provider_error';
    case 'rate_limited':
      return 'rate_limited';
    case 'refusal':
      return 'provider_refusal';
    case 'invalid_response':
      return 'schema_invalid';
    case 'canceled':
      return 'canceled';
  }
}

/**
 * 判断任意值是否为 {@link ProviderError}。
 *
 * @param value 待判断值。
 * @returns 是 ProviderError 实例时返回 `true`。
 */
export function isProviderError(value: unknown): value is ProviderError {
  return value instanceof ProviderError;
}
