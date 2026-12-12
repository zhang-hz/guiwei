import type { PoolClient } from 'pg';

import type { SqlExecutor } from './query.js';

/**
 * PostgreSQL advisory lock 辅助。
 *
 * 用途：跨进程/跨连接串行化「不能并行执行」的基础设施操作（迁移、目录发布、索引重建等），
 * 以及在事务内对同一业务键做互斥（例如同一家庭的目录快照发布）。
 *
 * 约定：
 * - 锁键由「命名空间 + 业务键」经 `hashtextextended` 折叠为 bigint；哈希碰撞概率极低，
 *   但仍应把锁视为「同一操作的额外串行化」，正确性最终由唯一约束/版本条件更新兜底。
 * - 会话级锁（`pg_advisory_lock`）必须在 `finally` 中释放，否则连接回到池后仍持锁；
 *   事务级锁（`pg_advisory_xact_lock`）随事务提交/回滚自动释放，优先使用事务级。
 * - 不在 advisory lock 内执行外部调用或长时间 IO；等待时间受 `lock_timeout` 约束。
 *
 * 权威文档：`docs/architecture/implementation/backend.md` §10.1（迁移串行）、§6.2（锁顺序）。
 */

/** 锁命名空间：不同基础设施操作使用独立前缀，避免不同用途的锁互相碰撞。 */
export const ADVISORY_LOCK_NAMESPACES = Object.freeze({
  /** 数据库迁移串行执行。 */
  migrations: 'guiwei:migrate',
  /** 系统目录快照发布。 */
  catalogPublish: 'guiwei:catalog:publish',
  /** 搜索索引重建。 */
  searchReindex: 'guiwei:search:reindex',
  /** 媒体 GC。 */
  mediaGc: 'guiwei:media:gc',
  /** 系统种子数据写入（幂等，但避免多进程同时写入造成锁等待与重复统计）。 */
  seedSystem: 'guiwei:seed:system',
});

/**
 * 获取会话级 advisory lock（阻塞等待，受 `lock_timeout` 约束）。
 *
 * @param client 独占连接；锁与连接生命周期绑定。
 * @param lockName 锁名（通常为 `命名空间:业务键`）。
 */
export async function acquireSessionAdvisoryLock(
  client: Pick<PoolClient, 'query'>,
  lockName: string,
): Promise<void> {
  await client.query('SELECT pg_advisory_lock(hashtextextended($1, 0))', [lockName]);
}

/**
 * 释放会话级 advisory lock。
 *
 * @param client 持有锁的连接。
 * @param lockName 与获取时相同的锁名。
 */
export async function releaseSessionAdvisoryLock(
  client: Pick<PoolClient, 'query'>,
  lockName: string,
): Promise<void> {
  await client.query('SELECT pg_advisory_unlock(hashtextextended($1, 0))', [lockName]);
}

/**
 * 在会话级 advisory lock 保护下执行工作。
 *
 * @remarks 无论工作成功与否都会尝试释放锁；释放失败不掩盖原始错误（调用方应丢弃该连接）。
 *
 * @typeParam T 工作函数返回值。
 * @param client 独占连接。
 * @param lockName 锁名。
 * @param work 受保护的工作函数。
 * @returns 工作函数结果。
 */
export async function withSessionAdvisoryLock<T>(
  client: Pick<PoolClient, 'query'>,
  lockName: string,
  work: () => Promise<T>,
): Promise<T> {
  await acquireSessionAdvisoryLock(client, lockName);
  try {
    return await work();
  } finally {
    await releaseSessionAdvisoryLock(client, lockName).catch(() => undefined);
  }
}

/**
 * 在事务内获取 advisory lock（随事务结束自动释放）。
 *
 * @param executor 事务执行器（Tx 或连接）。
 * @param lockName 锁名。
 */
export async function acquireTransactionAdvisoryLock(
  executor: SqlExecutor,
  lockName: string,
): Promise<void> {
  await executor.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [lockName]);
}
