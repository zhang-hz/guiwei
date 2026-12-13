/**
 * PostgreSQL 错误分类辅助。
 *
 * 职责：把 `pg` 抛出的驱动错误（含 SQLSTATE `code`）分类为事务重试、并发冲突与超时，
 * 供 UoW 重试策略、service 错误映射与测试断言共用同一判定，避免各处手写错误码字符串。
 *
 * 权威文档：`docs/architecture/implementation/backend.md` §6.2（死锁/序列化失败重试）、§6.3（超时）。
 */

/** `pg` 错误的稳定字段子集（驱动错误对象同时是 Error）。 */
export interface PgErrorInfo {
  /** SQLSTATE；非数据库错误时为 undefined。 */
  readonly code: string | undefined;
  /** 驱动/服务端错误消息。 */
  readonly message: string;
}

/** 死锁（PostgreSQL `40P01`）：事务被服务端牺牲，可安全重试一次。 */
export const PG_DEADLOCK_DETECTED = '40P01';

/** 序列化失败（PostgreSQL `40001`）：REPEATABLE READ 下的可重试冲突。 */
export const PG_SERIALIZATION_FAILURE = '40001';

/** 查询被取消（PostgreSQL `57014`）；语句超时与显式取消都会使用该 SQLSTATE。 */
export const PG_QUERY_CANCELED = '57014';

/**
 * 读取错误对象的 SQLSTATE 与消息。
 *
 * @param error 任意抛出的值（不假设一定是 Error）。
 * @returns 归类所需的字段；非 PG 错误返回 `code: undefined`。
 */
export function toPgErrorInfo(error: unknown): PgErrorInfo {
  if (typeof error !== 'object' || error === null) {
    return { code: undefined, message: String(error) };
  }
  const record = error as { code?: unknown; message?: unknown };
  return {
    code: typeof record.code === 'string' ? record.code : undefined,
    message: typeof record.message === 'string' ? record.message : String(error),
  };
}

/**
 * 判断是否属于可重试的死锁或序列化失败。
 *
 * @remarks 只对「事务未产生外部副作用」的 UoW 生效；调用方必须自行保证重试安全。
 */
export function isRetryableTransactionError(error: unknown): boolean {
  const { code } = toPgErrorInfo(error);
  return code === PG_DEADLOCK_DETECTED || code === PG_SERIALIZATION_FAILURE;
}

/**
 * 判断是否为语句超时（而非用户/管理员显式取消）。
 *
 * @remarks `pg` 在服务端语句超时时返回 SQLSTATE `57014`，消息包含 `statement timeout`；
 * 显式取消（如运维终止查询）也使用 `57014`，但不属于超时语义。
 */
export function isStatementTimeoutError(error: unknown): boolean {
  const { code, message } = toPgErrorInfo(error);
  return code === PG_QUERY_CANCELED && /statement timeout/i.test(message);
}

/**
 * 判断是否为唯一约束冲突。
 *
 * @remarks SQLSTATE `23505`；服务端用于把并发创建映射为 409 CONFLICT 或幂等重放。
 */
export function isUniqueViolationError(error: unknown): boolean {
  return toPgErrorInfo(error).code === '23505';
}

/**
 * 事务级超时错误（JS 侧守卫触发）。
 *
 * @remarks 与数据库 `statement_timeout` 区分：本错误表示整个 UoW 超出事务超时预算，
 * 可能由多条语句累计耗时导致；`cause` 保留底层 PG 错误（若有）。
 */
export class TransactionTimeoutError extends Error {
  /** 稳定的错误标识，供上层映射为 503/409 或重试决策。 */
  readonly code = 'TRANSACTION_TIMEOUT';

  /**
   * @param timeoutMs 触发超时的事务预算（毫秒）。
   * @param requestId 关联请求标识，用于日志串联。
   * @param cause 底层错误（可选）。
   */
  constructor(
    readonly timeoutMs: number,
    readonly requestId: string,
    cause?: unknown,
  ) {
    super(`事务超时（${timeoutMs}ms，requestId=${requestId}）`, { cause });
    this.name = 'TransactionTimeoutError';
  }
}
