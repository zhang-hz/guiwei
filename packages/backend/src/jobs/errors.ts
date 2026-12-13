import { ERROR_CATALOG, type ErrorCode } from '@guiwei/shared';

/**
 * 任务领域错误。
 *
 * 职责：把任务状态机/可见性错误表达为稳定错误码 + HTTP 语义，由 API 错误映射层统一转成
 * Problem+JSON；错误信息不含其他家庭存在性信息。
 *
 * 约定：`statusCode` 来自共享错误码注册表（单一来源），禁止在路由层另写状态码。
 *
 * 权威文档：`docs/architecture/implementation/data-and-api.md` §8；backend.md §8.1。
 */
export class JobDomainError extends Error {
  /** 稳定错误码（共享注册表）。 */
  readonly code: ErrorCode;
  /** 对应 HTTP 状态码。 */
  readonly statusCode: number;
  /** 可读详情（仅用于开发与兜底）。 */
  readonly detail: string;

  /**
   * @param code 稳定错误码。
   * @param detail 详情说明。
   */
  constructor(code: ErrorCode, detail: string) {
    super(`${code}: ${detail}`);
    this.name = 'JobDomainError';
    this.code = code;
    this.statusCode = ERROR_CATALOG[code].httpStatus;
    this.detail = detail;
  }
}

/**
 * 任务不存在或不属于当前家庭（统一 404，不泄露存在性）。
 *
 * @returns 任务领域错误。
 */
export function jobNotFoundError(): JobDomainError {
  return new JobDomainError('NOT_FOUND', '任务不存在或不属于当前家庭');
}

/**
 * 任务已进入终态，不可取消。
 *
 * @returns 任务领域错误。
 */
export function jobNotCancelableError(): JobDomainError {
  return new JobDomainError('JOB_NOT_CANCELABLE', '任务已进入终态，不可取消');
}

/**
 * handler 可抛出的任务失败信息。
 *
 * @remarks 用于区分「可重试」与「不可重试」失败（backend.md §7.3）：
 * 校验失败、格式不支持、权限/家庭不存在、payload 非法与用户取消属于不可重试；
 * 网络/超时/临时锁冲突/供应商 5xx 属于可重试。未包装的异常默认按可重试处理。
 */
export class JobExecutionError extends Error {
  /** 任务内部错误码（如 `MODEL_GENERATION_FAILED`）。 */
  readonly code: string;
  /** 是否可重试。 */
  readonly retryable: boolean;
  /** 失败阶段（展示用）。 */
  readonly stage: string | null;
  /** 脱敏诊断详情（预算上限/已用、调用次数、尝试次数等）。 */
  readonly details: Readonly<Record<string, unknown>> | undefined;

  /**
   * @param options 错误码、消息、阶段、可重试标记与脱敏诊断详情。
   */
  constructor(options: {
    readonly code: string;
    readonly message: string;
    readonly retryable: boolean;
    readonly stage?: string | null;
    readonly details?: Readonly<Record<string, unknown>>;
    readonly cause?: unknown;
  }) {
    super(options.message, { cause: options.cause });
    this.name = 'JobExecutionError';
    this.code = options.code;
    this.retryable = options.retryable;
    this.stage = options.stage ?? null;
    this.details = options.details;
  }
}

/**
 * Worker 检查点检测到取消请求时抛出的内部信号。
 *
 * @remarks 不映射为 HTTP 错误；由 WorkerRuntime 捕获后把任务置 `canceled`。
 */
export class JobCanceledSignal extends Error {
  /** 内部标识，便于 Worker 分类处理。 */
  readonly code = 'JOB_CANCELED_SIGNAL';

  /**
   * @param jobId 被取消的任务 ID。
   */
  constructor(readonly jobId: string) {
    super(`任务已请求取消：${jobId}`);
    this.name = 'JobCanceledSignal';
  }
}

/**
 * 任务家庭作用域不可用（系统任务无家庭、家庭不存在/已删除/无 owner）。
 *
 * @returns 不可重试的 handler 失败（进入死信，避免无作用域写数据）。
 */
export function jobFamilyScopeUnavailable(reason: string): JobExecutionError {
  return new JobExecutionError({
    code: 'JOB_FAMILY_SCOPE_UNAVAILABLE',
    message: `任务家庭作用域不可用：${reason}`,
    retryable: false,
  });
}

/**
 * 跨家庭事务写被拒绝（handler 请求的 familyId 与任务所属家庭不一致）。
 *
 * @returns 不可重试的 handler 失败（禁止跨家庭写）。
 */
export function jobFamilyCrossAccess(): JobExecutionError {
  return new JobExecutionError({
    code: 'JOB_FAMILY_CROSS_ACCESS',
    message: '禁止跨家庭事务写：withFamilyTransaction 的 familyId 必须等于任务所属家庭',
    retryable: false,
  });
}
/**
 * 系统家庭作用域入口被家庭任务误用（权限边界拒绝）。
 *
 * @returns 不可重试的 handler 失败（家庭任务必须使用 `withFamilyTransaction`）。
 */
export function jobFamilyScopeInvalid(reason: string): JobExecutionError {
  return new JobExecutionError({
    code: 'JOB_FAMILY_SCOPE_INVALID',
    message: `任务家庭作用域入口非法：${reason}`,
    retryable: false,
  });
}
