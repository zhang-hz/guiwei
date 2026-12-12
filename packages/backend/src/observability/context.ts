import { AsyncLocalStorage } from 'node:async_hooks';

/**
 * 请求/任务执行上下文（AsyncLocalStorage）。
 *
 * 职责：把 `requestId` 与可选的 `familyId`/`userId`/`jobId`/`runId` 绑定到当前异步调用链，
 * 使日志、指标与错误映射无需逐层传参即可带上关联标识（BIM-1）。
 *
 * 约定：
 * - 入口（API onRequest）必须在请求生命周期开始时 `runWithRequestContext` 包住后续处理；
 *   Worker 在每次任务执行前建立独立上下文，避免跨任务串号。
 * - 上下文只放内部 ID 与角色，不放姓名、邮箱、请求体等用户内容（backend.md §11.1）。
 * - 异步边界（定时器、外部回调）不会自动继承上下文；需要时显式包装。
 *
 * 权威文档：`docs/architecture/implementation/backend.md` §11.1、§13（BIM-1）。
 */

/** 请求/任务上下文中的关联字段（全部为内部标识，不含用户内容）。 */
export interface RequestContext {
  /** 贯穿请求/任务/审计/日志的关联标识。 */
  readonly requestId: string;
  /** 家庭 ID（已认证的成员请求/家庭任务）。 */
  readonly familyId?: string;
  /** 用户 ID（已认证请求）。 */
  readonly userId?: string;
  /** 成员关系 ID（已认证请求）。 */
  readonly memberId?: string;
  /** 任务 ID（Worker 执行）。 */
  readonly jobId?: string;
  /** AI 运行 ID（生产/运行时 Run）。 */
  readonly runId?: string;
}

/** 进程级存储；每个请求链创建独立上下文对象。 */
const contextStorage = new AsyncLocalStorage<RequestContext>();

/**
 * 在给定上下文内执行同步/异步工作，并返回其返回值。
 *
 * @typeParam T 工作函数返回值。
 * @param context 上下文字段（不得包含用户内容）。
 * @param work 工作函数。
 * @returns 工作函数结果；异步工作在其 Promise 结算前保持上下文。
 */
export function runWithRequestContext<T>(context: RequestContext, work: () => T): T {
  return contextStorage.run(Object.freeze({ ...context }), work);
}

/**
 * 读取当前异步上下文的关联字段。
 *
 * @returns 上下文副本；不在上下文内时返回 undefined。
 */
export function getRequestContext(): RequestContext | undefined {
  return contextStorage.getStore();
}

/**
 * 生成当前请求的日志绑定字段。
 *
 * @returns 可直接传给 `logger.child()` 的字段；无上下文时返回空对象。
 */
export function getContextBindings(): Record<string, string> {
  const context = contextStorage.getStore();
  if (context === undefined) {
    return {};
  }
  const bindings: Record<string, string> = { requestId: context.requestId };
  if (context.familyId !== undefined) bindings.familyId = context.familyId;
  if (context.userId !== undefined) bindings.userId = context.userId;
  if (context.memberId !== undefined) bindings.memberId = context.memberId;
  if (context.jobId !== undefined) bindings.jobId = context.jobId;
  if (context.runId !== undefined) bindings.runId = context.runId;
  return bindings;
}
