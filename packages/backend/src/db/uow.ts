import type { Pool, PoolClient, QueryResultRow } from 'pg';

import { isRetryableTransactionError, TransactionTimeoutError, toPgErrorInfo } from './errors.js';
import type { QueryFn } from './query.js';
import type { FamilyScope } from './scope.js';

/**
 * Unit of Work（UoW）：事务边界的唯一入口。
 *
 * 职责：按 `docs/architecture/implementation/backend.md` §5 的契约打开/提交/回滚事务，
 * 提供家庭作用域（`FamilyScope`）、语句/事务超时、死锁重试与 `onCommit` 进程内副作用回调；
 * 业务 service 通过这些能力组合跨模块原子写，而不是自行 `BEGIN`。
 *
 * 约束：
 * - 每个请求最多打开一个 UoW；跨模块原子写才进入 UoW，普通写用模块内单事务（§5.2）。
 * - 事务内禁止外部 HTTP、AI 调用、文件流与大 IO；`onCommit` 只做进程内副作用，失败不回滚业务。
 * - 死锁/序列化失败只在 `retryOnDeadlock` 允许且事务无外部副作用时重试；默认重试 1 次。
 * - 超时有两层：数据库侧 `statement_timeout`（单语句）与 UoW 事务预算（整个回调）；
 *   事务预算触发时尽力取消后端查询，最终以 {@link TransactionTimeoutError} 结束。
 *
 * 权威文档：`docs/architecture/implementation/backend.md` §5、§6；BIM-2（FamilyScope 强制）、BIM-4（跨模块只经 UoW）。
 */

/** 事务隔离级别；结构 apply/模型发布等显式 UoW 可选 `repeatable read`。 */
export type TransactionIsolation = 'read committed' | 'repeatable read';

/**
 * UoW 调用选项。
 *
 * @remarks 缺省值来自创建 UoW 时的默认档位（语句 3s、事务 5s）；长事务按 {@link TIMEOUT_PROFILES} 显式覆盖。
 */
export interface UoWOptions {
  /** 贯穿请求/任务/审计/日志的关联标识；必填，不允许匿名事务。 */
  readonly requestId: string;
  /** 隔离级别；默认 `read committed`。 */
  readonly isolation?: TransactionIsolation;
  /** 事务总预算（毫秒）；默认取创建 UoW 时的默认值。 */
  readonly timeoutMs?: number;
  /** 事务内语句超时（毫秒）；覆盖连接池默认值。 */
  readonly statementTimeoutMs?: number;
  /** 死锁/序列化失败最大重试次数；默认 1，0 表示不重试。 */
  readonly retryOnDeadlock?: number;
}

/** 提交成功后执行的进程内副作用（指标、缓存失效）；不得用于任务投递（任务与业务同事务写 `jobs`）。 */
export type CommitListener = () => Promise<void> | void;

/** Tx 的公共能力：参数化查询、请求标识与提交后回调。 */
export interface TxBase {
  /** 关联请求标识。 */
  readonly requestId: string;
  /** 事务内参数化查询；事务结束后调用会抛错。 */
  readonly query: QueryFn;
  /**
   * 注册提交后回调。
   *
   * @remarks 回调按注册顺序串行执行；任一回调失败只报告给 UoW 的错误回调，不影响已提交的业务事务。
   */
  onCommit(listener: CommitListener): void;
}

/** 家庭作用域事务句柄。 */
export interface Tx extends TxBase {
  /** 事务的家庭作用域；repository 必须使用它过滤/写入 `family_id`。 */
  readonly scope: FamilyScope;
  /** 所属 UoW，便于通过 `tx` 调用其他模块的 `*.tx` service。 */
  readonly uow: UnitOfWork;
}

/** 系统作用域事务句柄（迁移/种子/会话引导等无家庭上下文的操作）。 */
export interface SystemTx extends TxBase {
  /** 系统事务没有家庭作用域；使用处必须显式说明为何没有家庭上下文。 */
  readonly scope: null;
  /** 所属 UoW。 */
  readonly uow: UnitOfWork;
}

/** Unit of Work 对外契约。 */
export interface UnitOfWork {
  /**
   * 在家庭作用域内执行事务。
   *
   * @typeParam T 工作函数返回值。
   * @param scope 家庭作用域；repository 通过 `tx.scope` 取用。
   * @param options 事务选项（请求标识、隔离级别、超时、重试）。
   * @param work 事务体；抛错即整体回滚。
   * @returns 工作函数结果（提交后返回）。
   */
  run<T>(scope: FamilyScope, options: UoWOptions, work: (tx: Tx) => Promise<T>): Promise<T>;

  /**
   * 在系统作用域内执行事务。
   *
   * @remarks 仅限基础设施与无家庭上下文的引导流程（迁移、种子、认证会话建立前的写入）；
   * family 拥有的业务表必须在家庭作用域事务中写入。
   */
  runSystem<T>(options: UoWOptions, work: (tx: SystemTx) => Promise<T>): Promise<T>;

  /** 连接池；仅供健康检查、advisory lock 与测试观测，业务查询必须经 Tx。 */
  readonly pool: Pool;
}

/** UoW 创建选项。 */
export interface CreateUnitOfWorkOptions {
  /** 共享连接池（API/Worker 各持有一个）。 */
  readonly pool: Pool;
  /** 默认事务预算（毫秒）；缺省 5000。 */
  readonly defaultTimeoutMs?: number;
  /** 默认语句超时（毫秒）；缺省 3000。 */
  readonly defaultStatementTimeoutMs?: number;
  /** 默认死锁重试次数；缺省 1。 */
  readonly defaultRetryOnDeadlock?: number;
  /** `onCommit` 回调失败时的处理（应接入 logger）；缺省忽略以免影响已提交业务。 */
  readonly onCommitError?: (error: unknown, requestId: string) => void;
  /** 死锁重试发生时的观测回调（应接入日志/指标）。 */
  readonly onDeadlockRetry?: (info: { requestId: string; attempt: number; error: unknown }) => void;
}

/** 常用操作的事务预算档位（backend.md §6.3）；调用方按操作类型选用。 */
export const TIMEOUT_PROFILES = Object.freeze({
  /** 普通 CRUD/读与库存写：语句 3s、事务 5s。 */
  default: Object.freeze({ statementTimeoutMs: 3_000, timeoutMs: 5_000 }),
  /** 结构 validate（只读）：语句 3s、事务 5s。 */
  structureValidate: Object.freeze({ statementTimeoutMs: 3_000, timeoutMs: 5_000 }),
  /** 结构 apply（显式 UoW，repeatable read）：语句 10s、事务 15s。 */
  structureApply: Object.freeze({ statementTimeoutMs: 10_000, timeoutMs: 15_000 }),
  /** 模型发布/目录快照：语句 5s、事务 10s。 */
  modelPublish: Object.freeze({ statementTimeoutMs: 5_000, timeoutMs: 10_000 }),
  /** Worker 批处理单批：语句 30s（事务仍应保持短）。 */
  workerBatch: Object.freeze({ statementTimeoutMs: 30_000, timeoutMs: 30_000 }),
});

/** 事务内部可变状态：与对外只读句柄分离，避免业务代码访问提交/回滚能力。 */
interface TransactionState {
  readonly client: PoolClient;
  readonly requestId: string;
  readonly commitListeners: CommitListener[];
  settled: boolean;
}

/**
 * 把底层连接包装为只读事务句柄。
 *
 * @param state 事务内部状态。
 * @param uow 所属 UoW。
 * @param scope 家庭作用域；系统事务为 null。
 * @returns 家庭作用域或系统作用域事务句柄。
 */
function createTransactionHandle(
  state: TransactionState,
  uow: UnitOfWork,
  scope: FamilyScope | null,
): Tx | SystemTx {
  const query: QueryFn = async <R extends QueryResultRow = QueryResultRow>(
    text: string,
    values?: readonly unknown[],
  ) => {
    if (state.settled) {
      throw new Error(`事务已结束，禁止继续查询（requestId=${state.requestId}）`);
    }
    return state.client.query<R>(text, values as unknown[] | undefined);
  };

  const base = {
    requestId: state.requestId,
    query,
    onCommit(listener: CommitListener) {
      if (state.settled) {
        throw new Error('事务已结束，不能注册提交后回调');
      }
      state.commitListeners.push(listener);
    },
    uow,
  };

  return scope === null ? { ...base, scope: null } : { ...base, scope };
}

/**
 * 创建 Unit of Work。
 *
 * @param options 连接池、默认超时与观测回调。
 * @returns UoW 实例；同一实例可并发服务多个请求（每次 `run` 独占一条连接）。
 */
export function createUnitOfWork(options: CreateUnitOfWorkOptions): UnitOfWork {
  const {
    pool,
    defaultTimeoutMs = TIMEOUT_PROFILES.default.timeoutMs,
    defaultStatementTimeoutMs = TIMEOUT_PROFILES.default.statementTimeoutMs,
    defaultRetryOnDeadlock = 1,
    onCommitError,
    onDeadlockRetry,
  } = options;

  const uow: UnitOfWork = {
    pool,

    async run<T>(scope: FamilyScope, runOptions: UoWOptions, work: (tx: Tx) => Promise<T>): Promise<T> {
      return executeTransaction(scope, runOptions, work);
    },

    async runSystem<T>(runOptions: UoWOptions, work: (tx: SystemTx) => Promise<T>): Promise<T> {
      return executeTransaction(null, runOptions, work);
    },
  };

  /**
   * 事务执行内核：取连接 → BEGIN → 设置超时 → 执行 → COMMIT/ROLLBACK，
   * 并在允许时对死锁/序列化失败重试。
   */
  async function executeTransaction<T>(
    scope: null,
    runOptions: UoWOptions,
    work: (tx: SystemTx) => Promise<T>,
  ): Promise<T>;
  async function executeTransaction<T>(
    scope: FamilyScope,
    runOptions: UoWOptions,
    work: (tx: Tx) => Promise<T>,
  ): Promise<T>;
  async function executeTransaction<T>(
    scope: FamilyScope | null,
    runOptions: UoWOptions,
    // 实现签名使用 never 参数以兼容两个重载（调用方类型安全由重载保证）；内部调用时再放宽回来。
    work: (tx: never) => Promise<T>,
  ): Promise<T> {
    const timeoutMs = runOptions.timeoutMs ?? defaultTimeoutMs;
    const statementTimeoutMs = runOptions.statementTimeoutMs ?? defaultStatementTimeoutMs;
    const isolation = runOptions.isolation ?? 'read committed';
    const maxRetries = Math.max(0, runOptions.retryOnDeadlock ?? defaultRetryOnDeadlock);
    let attempt = 0;

    for (;;) {
      const client = await pool.connect();
      let transactionStarted = false;
      let timer: NodeJS.Timeout | undefined;
      let timedOut = false;

      try {
        await client.query(
          isolation === 'repeatable read'
            ? 'BEGIN ISOLATION LEVEL REPEATABLE READ'
            : 'BEGIN',
        );
        transactionStarted = true;
        await client.query(`SET LOCAL statement_timeout = ${Math.trunc(statementTimeoutMs)}`);

        const pidResult = await client.query<{ pid: number }>('SELECT pg_backend_pid() AS pid');
        const backendPid = pidResult.rows[0]?.pid;

        timer = setTimeout(() => {
          timedOut = true;
          // 尽力取消后端查询；池无空闲连接时忽略取消失败，由语句超时与回滚兜底。
          if (backendPid !== undefined) {
            void pool.query('SELECT pg_cancel_backend($1)', [backendPid]).catch(() => undefined);
          }
        }, timeoutMs);

        const state: TransactionState = {
          client,
          requestId: runOptions.requestId,
          commitListeners: [],
          settled: false,
        };
        const tx = createTransactionHandle(state, uow, scope);
        const typedWork = work as unknown as (transaction: Tx | SystemTx) => Promise<T>;
        const result = await typedWork(tx);

        if (timedOut) {
          throw new TransactionTimeoutError(timeoutMs, runOptions.requestId);
        }

        await client.query('COMMIT');
        transactionStarted = false;
        state.settled = true;
        if (timer !== undefined) {
          clearTimeout(timer);
          timer = undefined;
        }

        for (const listener of state.commitListeners) {
          try {
            await listener();
          } catch (error) {
            onCommitError?.(error, runOptions.requestId);
          }
        }

        return result;
      } catch (error) {
        if (transactionStarted) {
          await client.query('ROLLBACK').catch(() => undefined);
        }

        const isTimeoutError = error instanceof TransactionTimeoutError;
        if (!isTimeoutError && timedOut) {
          throw new TransactionTimeoutError(timeoutMs, runOptions.requestId, error);
        }
        if (!isTimeoutError && isRetryableTransactionError(error) && attempt < maxRetries) {
          attempt += 1;
          onDeadlockRetry?.({ requestId: runOptions.requestId, attempt, error });
          continue;
        }
        throw error;
      } finally {
        if (timer !== undefined) {
          clearTimeout(timer);
        }
        client.release();
      }
    }
  }

  return uow;
}

/**
 * 判断错误是否表明连接已不可用。
 *
 * @remarks 供 service 在捕获错误后决定是否继续使用同一事务；连接级错误（SQLSTATE `08` 系列）应直接回滚。
 */
export function isConnectionLevelError(error: unknown): boolean {
  const { code } = toPgErrorInfo(error);
  return code !== undefined && code.startsWith('08');
}
