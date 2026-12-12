/**
 * 测试库运行锁探针（并发验证用，不参与门禁）。
 *
 * 用法：
 *   node tests/setup/db-lock-probe.mjs
 *
 * 环境变量：
 * - `GUIWEI_LOCK_HOLD_MS`：拿到锁后保持毫秒数（默认 3000）；
 * - `GUIWEI_TEST_DB_LOCK_TIMEOUT_MS`：等待锁上限（默认 120000）。
 *
 * 两个探针进程并发运行时用于验证：第二个进程等待锁（或按上限超时报错），而不是同时操作测试库。
 */

import { acquireTestDatabaseRunLock } from '../helpers/db-run-lock.ts';

const holdMs = Number.parseInt(process.env.GUIWEI_LOCK_HOLD_MS ?? '3000', 10);
const startedAt = Date.now();
const lock = await acquireTestDatabaseRunLock();
const waitedMs = Date.now() - startedAt;
console.log(`[probe] pid=${process.pid} acquired lock after ${waitedMs}ms; holding ${holdMs}ms`);
await new Promise((resolve) => setTimeout(resolve, holdMs));
await lock.release();
console.log(`[probe] pid=${process.pid} released lock`);
