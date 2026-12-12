import { Pool } from 'pg';
import type { PoolClient, QueryResult, QueryResultRow } from 'pg';

import type { DatabaseConfig } from '../config.js';
import type { QueryFn } from './query.js';

/** 重新导出 `pg.Pool` 类型，使 api/worker/cli 无需直接依赖 `pg` 类型包即可声明连接池字段。 */
export type { Pool } from 'pg';

/**
 * PostgreSQL 连接池。
 *
 * 职责：按部署配置创建 `pg` 连接池，并统一注入连接级超时与 `application_name`，
 * 使慢查询、锁等待与空闲事务在数据库侧有确定的失败边界（backend.md §6.3）。
 *
 * 约束：
 * - API 池默认大小取 `PG_POOL_SIZE`；Worker 由部署配置固定更小值（首版 5），由调用方显式传入。
 * - 所有连接必须通过本模块创建的池获取；业务代码不得自行 `new Pool()` 或读取 `process.env`。
 * - 池级 `error` 事件必须被监听：空闲连接被服务端断开时，`pg` 会发出该事件，
 *   未监听会让错误静默消失；调用方通过 `onError` 接入 logger。
 *
 * 权威文档：`docs/architecture/implementation/backend.md` §6.3、§11.3。
 */

/** 默认语句超时（毫秒）：普通 CRUD/读路径（backend.md §6.3）。 */
export const DEFAULT_STATEMENT_TIMEOUT_MS = 3_000;

/** 默认锁等待超时（毫秒）：避免无限等待行锁；等待时间同时计入语句超时。 */
export const DEFAULT_LOCK_TIMEOUT_MS = 2_000;

/** 默认空闲事务超时（毫秒）：事务开启后连接空闲过久由服务端回滚释放。 */
export const DEFAULT_IDLE_IN_TRANSACTION_TIMEOUT_MS = 30_000;

/** 默认建连超时（毫秒）。 */
export const DEFAULT_CONNECTION_TIMEOUT_MS = 5_000;

/** 连接池创建选项。 */
export interface CreatePoolOptions {
  /** 连接级应用名，用于 `pg_stat_activity` 与慢查询定位（如 `guiwei-api`）。 */
  readonly applicationName: string;
  /** 连接池上限；缺省使用 `DatabaseConfig.poolSize`。 */
  readonly maxConnections?: number;
  /** 语句超时（毫秒）；缺省使用 `DatabaseConfig.statementTimeoutMs`。 */
  readonly statementTimeoutMs?: number;
  /** 锁等待超时（毫秒）。 */
  readonly lockTimeoutMs?: number;
  /** 空闲事务超时（毫秒）。 */
  readonly idleInTransactionTimeoutMs?: number;
  /** 建连超时（毫秒）。 */
  readonly connectionTimeoutMs?: number;
  /** 空闲连接错误回调；应接入结构化日志（含 requestId 体系之外的连接级错误）。 */
  readonly onError?: (error: Error) => void;
}

/**
 * 创建 PostgreSQL 连接池。
 *
 * @param database 数据库配置（连接串、池上限、默认超时）。
 * @param options 进程级选项（应用名、错误回调与超时覆盖）。
 * @returns 已注册错误监听的 `pg.Pool`；调用方负责在停机时 {@link closePool}。
 */
export function createPool(database: DatabaseConfig, options: CreatePoolOptions): Pool {
  const pool = new Pool({
    connectionString: database.url,
    max: options.maxConnections ?? database.poolSize,
    application_name: options.applicationName,
    connectionTimeoutMillis: options.connectionTimeoutMs ?? DEFAULT_CONNECTION_TIMEOUT_MS,
    idleTimeoutMillis: 30_000,
    statement_timeout: options.statementTimeoutMs ?? database.statementTimeoutMs,
    lock_timeout: options.lockTimeoutMs ?? database.lockTimeoutMs,
    idle_in_transaction_session_timeout:
      options.idleInTransactionTimeoutMs ?? database.idleInTransactionTimeoutMs,
  });

  if (options.onError) {
    pool.on('error', options.onError);
  }

  return pool;
}

/**
 * 从池中取出一条连接执行工作，并保证 `finally` 中归还连接。
 *
 * @remarks 仅用于短生命周期的连接级操作（迁移、advisory lock、健康检查）；
 * 业务读写应通过 UoW 获取 Tx。
 *
 * @typeParam T 工作函数返回值。
 * @param pool 连接池。
 * @param work 使用连接的回调；不得长期持有连接。
 * @returns 回调结果。
 */
export async function withPoolClient<T>(
  pool: Pool,
  work: (client: PoolClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  try {
    return await work(client);
  } finally {
    client.release();
  }
}

/**
 * 把 `pg.Pool` 包装为参数化查询函数。
 *
 * @param pool 连接池。
 * @returns 满足 {@link QueryFn} 的查询函数（每次查询独立连接，不参与事务）。
 */
export function createPoolQuery(pool: Pool): QueryFn {
  return async <R extends QueryResultRow = QueryResultRow>(
    text: string,
    values?: readonly unknown[],
  ): Promise<QueryResult<R>> => pool.query<R>(text, values as unknown[] | undefined);
}

/**
 * 关闭连接池并等待在途连接归还。
 *
 * @param pool 连接池；重复调用无副作用（`pg` 会等待已释放连接）。
 */
export async function closePool(pool: Pool): Promise<void> {
  await pool.end();
}
