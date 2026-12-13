/**
 * 集成测试全局前置。
 *
 * 职责：
 * 1. 获取**测试库运行锁**（PostgreSQL advisory lock）：同一开发机同一时刻只允许一个集成测试进程
 *    操作测试库，避免多个并行成员同时 `DROP/CREATE SCHEMA`、迁移或重置 public schema 产生竞态
 *    （`relation "schema_migrations" does not exist` 等）——锁在整个测试运行期持有，teardown 释放；
 * 2. 在跑任何用例前确认本机测试库可用（SSH 隧道 + 数据库 + 账号权限），失败时给出可操作错误，
 *    而不是让每个测试文件各自超时；
 * 3. 回收被杀测试进程遗留的过期 schema（见 test-database.cleanupStaleTestSchemas）；
 * 4. 校验连接串符合安全约束（仅本机回环测试库）。
 *
 * 边界：不建表、不迁移、不导入种子；每个测试文件自建独占 schema 并在 afterAll 回收。
 * 等待上限可通过 `GUIWEI_TEST_DB_LOCK_TIMEOUT_MS` 调整（默认 120s）。
 */

import {
  acquireTestDatabaseRunLock,
  type TestDatabaseRunLock,
} from '../helpers/db-run-lock';
import { cleanupStaleTestSchemas } from '../helpers/test-database';
import {
  describeTestDatabaseTarget,
  redactDatabaseUrl,
  resolveTestDatabaseUrl,
} from '../helpers/test-environment';

/** vitest globalSetup 入口：返回 teardown 释放运行锁。 */
export default async function globalSetup(): Promise<() => Promise<void>> {
  const connectionString = resolveTestDatabaseUrl();
  const target = describeTestDatabaseTarget(connectionString);
  const lock: TestDatabaseRunLock = await acquireTestDatabaseRunLock({ connectionString });

  try {
    const identity = await lock.client.query<{ current_database: string; current_user: string }>(
      'SELECT current_database() AS current_database, current_user AS current_user',
    );
    const row = identity.rows[0];
    console.info(
      `[test:integration] 已连接本机测试库 ${target.host}:${target.port}/${row?.current_database ?? target.database}` +
        `（用户 ${row?.current_user ?? target.user}）；运行锁已持有，每个测试文件使用独占 schema，结束后回收。`,
    );

    const dropped = await cleanupStaleTestSchemas(lock.client);
    if (dropped.length > 0) {
      console.info(`[test:integration] 已回收 ${dropped.length} 个过期遗留 schema。`);
    }
  } catch (error) {
    // 前置失败也要释放锁，避免阻塞后续进程。
    await lock.release().catch(() => undefined);
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(
      `集成测试前置失败：${reason}。` +
        `连接串已脱敏为 ${redactDatabaseUrl(connectionString)}；` +
        '请确认 SSH 隧道已启动（pnpm -w dev:db:tunnel）且测试库健康。',
    );
  }

  return async () => {
    await lock.release();
  };
}
