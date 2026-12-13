/**
 * 前端错误模型：把 HTTP/网络/解析失败统一为 `AppError`。
 *
 * 权威依据：`docs/architecture/implementation/frontend.md` §9.1（错误模型）与
 * `data-and-api.md` §6.2（Problem+JSON 扩展字段）。约束：
 * - 所有 DataSource 错误以 `AppError` 抛出，不使用 `{ok:false}` 返回形状；
 * - `code` 是稳定错误码，界面按 `code` 映射文案，不解析 `detail`；
 * - 未知错误码保留原值并带 `requestId` 上报，界面显示兜底文案。
 */
import type { ChallengeState, ErrorCode } from "@guiwei/shared";

/** 字段级校验错误定位（422 `VALIDATION_FAILED` 与领域 422）。 */
export interface FieldIssue {
  path: string;
  message: string;
}

/** 错误构造输入；字段语义与 Problem+JSON 扩展字段对齐。 */
export interface AppErrorInit {
  code: ErrorCode | string;
  status: number;
  title: string;
  detail?: string;
  requestId?: string;
  fieldErrors?: FieldIssue[];
  /** 409 冲突：服务端当前资源摘要（结构由具体资源决定）。 */
  current?: unknown;
  /** 409 冲突：服务端当前版本。 */
  currentVersion?: number;
  /** 库存不足等上下文。 */
  remaining?: number;
  requested?: number;
  /** 可降级能力的原因枚举。 */
  fallback?: "manual" | "keyword" | "basic_stats";
  retryAfter?: number;
  /** 挑战失败分类；仅 `AUTH_CHALLENGE_INVALID`，用于区分可重试与确定性失败。 */
  challengeState?: ChallengeState;
  /** 是否已被幂等重放（响应头 `Idempotent-Replayed`）。 */
  replayed?: boolean;
  /** 409 可恢复提示（如 `invite_existing_account`）；未知为 undefined。 */
  hint?: string;
  cause?: unknown;
}

/**
 * 应用错误。
 *
 * 网络层与数据层只抛这一种错误；页面态组件按 `status`/`code` 决定呈现方式。
 * `detail` 仅用于开发排查，不得直接展示给用户。
 */
export class AppError extends Error {
  readonly code: ErrorCode | string;
  readonly status: number;
  readonly title: string;
  readonly detail?: string;
  readonly requestId?: string;
  readonly fieldErrors?: FieldIssue[];
  readonly current?: unknown;
  readonly currentVersion?: number;
  readonly remaining?: number;
  readonly requested?: number;
  readonly fallback?: AppErrorInit["fallback"];
  readonly retryAfter?: number;
  readonly challengeState?: ChallengeState;
  readonly replayed?: boolean;
  /**
   * 409 可恢复提示（Problem 顶层 `hint`；调用方只按白名单识别，不解析自由文本）。
   *
   * 例：`invite_existing_account` 表示登录名已存在，应引导改用邀请已有账号。
   */
  readonly hint?: string;

  constructor(init: AppErrorInit) {
    super(init.title);
    this.name = "AppError";
    this.code = init.code;
    this.status = init.status;
    this.title = init.title;
    this.detail = init.detail;
    this.requestId = init.requestId;
    this.fieldErrors = init.fieldErrors;
    this.current = init.current;
    this.currentVersion = init.currentVersion;
    this.remaining = init.remaining;
    this.requested = init.requested;
    this.fallback = init.fallback;
    this.retryAfter = init.retryAfter;
    this.challengeState = init.challengeState;
    this.replayed = init.replayed;
    this.hint = init.hint;
    if (init.cause !== undefined) this.cause = init.cause;
  }

  /** 是否为网络/超时类错误（无服务端响应）：用于重试与离线判定。 */
  get isNetworkError(): boolean {
    return this.status === 0;
  }
}

/**
 * 读取 Problem 的可恢复提示：顶层 `hint` 优先，其次兼容 `details.hint`。
 *
 * @param problem 已解析的 Problem 体（可能为 null）。
 * @returns 提示字符串；缺失或非法返回 undefined。
 */
function readProblemHint(problem: Record<string, unknown> | null): string | undefined {
  const topLevel = problem?.hint;
  if (typeof topLevel === "string" && topLevel.length > 0) return topLevel;
  const details = problem?.details;
  if (typeof details !== "object" || details === null) return undefined;
  const nested = (details as { hint?: unknown }).hint;
  return typeof nested === "string" && nested.length > 0 ? nested : undefined;
}

/** 判断任意异常是否为 {@link AppError}。 */
export function isAppError(error: unknown): error is AppError {
  return error instanceof AppError;
}

/** 错误对象上的文案 key（前端口径固定为 `errors.<code>`）。 */
export function errorCopyKey(code: ErrorCode | string): string {
  return `errors.${code}`;
}

/** 从 Problem+JSON 响应体中安全读取字段：只接受预期类型，非法形状走兜底。 */
function readProblem(payload: unknown): Record<string, unknown> | null {
  if (typeof payload !== "object" || payload === null) return null;
  return payload as Record<string, unknown>;
}

/** 把服务端 Problem+JSON 转为 {@link AppError}；形状异常时按状态码兜底。 */
export function appErrorFromProblem(payload: unknown, status: number, headerRequestId?: string): AppError {
  const problem = readProblem(payload);
  const requestId =
    typeof problem?.requestId === "string" ? problem.requestId : headerRequestId;
  const code =
    typeof problem?.code === "string" && problem.code.length > 0 ? problem.code : fallbackCode(status);
  const title =
    typeof problem?.title === "string" && problem.title.length > 0
      ? problem.title
      : fallbackTitle(status);

  const problemErrors = problem?.errors;
  const parsedFieldErrors = Array.isArray(problemErrors)
    ? problemErrors
        .map((entry) => {
          if (typeof entry !== "object" || entry === null) return null;
          const record = entry as Record<string, unknown>;
          if (typeof record.path !== "string" || typeof record.message !== "string") return null;
          return { path: record.path, message: record.message };
        })
        .filter((entry): entry is FieldIssue => entry !== null)
    : [];
  const fieldErrors = parsedFieldErrors.length > 0 ? parsedFieldErrors : undefined;

  return new AppError({
    code,
    status,
    title,
    detail: typeof problem?.detail === "string" ? problem.detail : undefined,
    requestId,
    fieldErrors,
    current: problem?.current,
    currentVersion:
      typeof problem?.currentVersion === "number" ? problem.currentVersion : undefined,
    remaining: typeof problem?.remaining === "number" ? problem.remaining : undefined,
    requested: typeof problem?.requested === "number" ? problem.requested : undefined,
    fallback: isFallbackHint(problem?.fallback) ? problem?.fallback : undefined,
    retryAfter: typeof problem?.retryAfter === "number" ? problem.retryAfter : undefined,
    challengeState: isChallengeState(problem?.challengeState) ? problem.challengeState : undefined,
    hint: readProblemHint(problem),
  });
}

/** 网络失败（无响应）统一为 0 状态码的 AppError；`timeout` 标记超时。 */
export function appErrorFromNetwork(cause: unknown, options: { timeout?: boolean } = {}): AppError {
  const title = options.timeout ? "请求超时" : "网络连接失败";
  return new AppError({
    code: options.timeout ? "NOT_READY" : "INTERNAL",
    status: 0,
    title,
    detail: cause instanceof Error ? cause.message : undefined,
    cause,
  });
}

/** 响应声明为 JSON 但解析失败：视为客户端缺陷，按 500 语义处理。 */
export function appErrorFromParse(cause: unknown, requestId?: string): AppError {
  return new AppError({
    code: "INTERNAL",
    status: 500,
    title: "响应解析失败",
    detail: cause instanceof Error ? cause.message : undefined,
    requestId,
    cause,
  });
}

function isChallengeState(value: unknown): value is ChallengeState {
  return (
    value === "not_found" ||
    value === "expired" ||
    value === "consumed" ||
    value === "purpose_mismatch" ||
    value === "verify_failed" ||
    value === "credential_duplicate"
  );
}

function isFallbackHint(value: unknown): value is AppErrorInit["fallback"] {
  return value === "manual" || value === "keyword" || value === "basic_stats";
}

/** 状态码兜底错误码：仅在响应体不是合法 Problem+JSON 时使用。 */
function fallbackCode(status: number): string {
  switch (status) {
    case 401:
      return "AUTH_REQUIRED";
    case 403:
      return "FORBIDDEN";
    case 404:
      return "NOT_FOUND";
    case 409:
      return "CONFLICT";
    case 429:
      return "RATE_LIMITED";
    case 503:
      return "NOT_READY";
    default:
      return "INTERNAL";
  }
}

/** 状态码兜底标题（服务端 Problem 缺失 title 时使用）。 */
function fallbackTitle(status: number): string {
  switch (status) {
    case 401:
      return "需要登录";
    case 403:
      return "没有权限";
    case 404:
      return "内容不存在或已被删除";
    case 409:
      return "内容已更新，请刷新后重试";
    case 429:
      return "操作太频繁";
    case 503:
      return "系统正在准备";
    default:
      return "操作没有完成";
  }
}
