import { acquireTestDatabaseRunLock } from '../../../../tests/helpers/db-run-lock.ts';

/**
 * 后端包内集成测试 globalSetup：持有根级测试库运行锁。
 *
 * 目的：与根 `tests/vitest.integration.config.ts` 使用同一 advisory lock key，避免包内
 * `pnpm --filter @guiwei/backend test:integration` 与根集成命令/其他包并发执行时
 * 出现 schema 竞态（DROP/CREATE schema、迁移版本错乱）。
 *
 * 生命周期：整个测试运行期持有（覆盖迁移/schema 创建/回收与 teardown），结束后释放；
 * 进程崩溃时连接断开由 PostgreSQL 自动释放。
 */
export default async function setup(): Promise<() => Promise<void>> {
  const lock = await acquireTestDatabaseRunLock();
  return async () => {
    await lock.release();
  };
}
