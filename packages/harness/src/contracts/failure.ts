/**
 * AI 执行失败分类与结构化错误。
 *
 * 职责：为 Provider 调用、工具执行、Run 生命周期提供**同一套失败分类码**与稳定错误结构，
 * 使 API/Worker 能按分类决定重试、切换回退或降级，而不是解析错误字符串。
 *
 * 权威文档：`docs/architecture/implementation/model-and-ai.md` §11.1「失败分类（统一分类码）」；
 * 概念边界见 `docs/architecture/backend/ai-usage.md` §12、`docs/architecture/backend/ai-harness.md` §13。
 *
 * 约束：
 * - 分类码是共享契约（`packages/shared/ai` 规划中）在本包的投影；共享枚举落地后必须替换本文件，
 *   不得在业务模块再复制一套分类码。
 * - 结构里只允许短摘要与机器可读字段：禁止上游原始响应、Prompt 全文、密钥、照片字节。
 * - 可重试性由分类决定，调用方不得自行猜测。
 *
 * 维护归属：AI Harness 与网关（backend-platform）。
 */
import type { JsonValue } from '../schema/json-schema.js';

/**
 * 全部 AI 执行失败分类码。
 *
 * @remarks 取值与实现级设计 §11.1 的分类表一一对应；`revision_limit` 用于生产 Run 的修订次数上限
 * （§4.2「修订有界」），其余码不得改语义或改名。新增分类必须先改共享契约与知识文档。
 */
export const AI_FAILURE_CODES = [
  'config_disabled',
  'permission_denied',
  'quota_exceeded',
  'rate_limited',
  'provider_timeout',
  'provider_error',
  'provider_refusal',
  'schema_invalid',
  'tool_failure',
  'validation_failed',
  'compile_failed',
  'render_failed',
  'review_rejected',
  'revision_limit',
  'gate_timeout',
  'publish_conflict',
  'determinism_failed',
  'budget_exceeded',
  'canceled',
] as const;

/** AI 执行失败分类码的 TypeScript 类型（由 {@link AI_FAILURE_CODES} 推导）。 */
export type AiFailureCode = (typeof AI_FAILURE_CODES)[number];

/** 默认可重试分类：网络/超时/限流/工具与渲染失败可重试，其余按业务语义不可盲目重试。 */
const RETRYABLE_CODES: ReadonlySet<AiFailureCode> = new Set<AiFailureCode>([
  'rate_limited',
  'provider_timeout',
  'provider_error',
  'tool_failure',
  'render_failed',
]);

/**
 * 判断失败分类默认可重试性。
 *
 * @param code 失败分类码。
 * @returns 该分类在 Provider/工具层面的默认可重试性；业务侧仍可按 Profile 收紧，但不得放宽内容拒绝等不可重试分类。
 */
export function isRetryableFailureCode(code: AiFailureCode): boolean {
  return RETRYABLE_CODES.has(code);
}

/**
 * 结构化失败。
 *
 * @remarks `message` 是面向运维/模型的中文短摘要（不含上游原文与敏感数据），`details` 只放机器可读标量或
 * 小的结构化摘要（如 `finishReason`、`httpStatus`、`retryAfterMs`、`fieldPaths`）。
 */
export interface RunFailure {
  /** 失败分类码；决定重试、回退与降级路径。 */
  readonly code: AiFailureCode;
  /** 中文短摘要；不得包含密钥、上游原始响应或 Prompt 全文。 */
  readonly message: string;
  /** 是否允许上层按策略重试；等于分类默认可重试性时可省略。 */
  readonly retryable: boolean;
  /** 失败发生阶段；由上层流程（authoring/rendering/…）注入，Harness 内核不解释取值。 */
  readonly stage?: string;
  /** 机器可读补充信息（短标量、字段路径、状态码）；不得承载正文。 */
  readonly details?: JsonValue;
}

/**
 * 由失败分类创建结构化失败。
 *
 * @param code 失败分类码。
 * @param message 中文短摘要；调用方负责确保不含敏感信息。
 * @param options 可选覆盖项：`retryable` 覆盖默认重试性，`stage` 标注阶段，`details` 携带机器可读补充。
 * @returns 冻结的结构化失败对象。
 */
export function createFailure(
  code: AiFailureCode,
  message: string,
  options?: { retryable?: boolean; stage?: string; details?: JsonValue },
): RunFailure {
  const failure: RunFailure = {
    code,
    message,
    retryable: options?.retryable ?? isRetryableFailureCode(code),
    ...(options?.stage === undefined ? {} : { stage: options.stage }),
    ...(options?.details === undefined ? {} : { details: options.details }),
  };
  return Object.freeze(failure);
}

/**
 * 判断未知值是否为结构化失败。
 *
 * @param value 待判断值。
 * @returns 具备字符串 `code` 且分类码已登记时返回 `true`。
 */
export function isRunFailure(value: unknown): value is RunFailure {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const candidate = value as { code?: unknown; message?: unknown; retryable?: unknown };
  return (
    typeof candidate.code === 'string' &&
    (AI_FAILURE_CODES as readonly string[]).includes(candidate.code) &&
    typeof candidate.message === 'string' &&
    typeof candidate.retryable === 'boolean'
  );
}
