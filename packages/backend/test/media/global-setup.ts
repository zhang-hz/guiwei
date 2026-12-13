/**
 * 媒体集成测试配置的全局前置：获取测试库运行锁，覆盖 schema 重建/迁移/teardown。
 *
 * 背景：`test/media/` 自定义 vitest 配置不经过根 `tests/setup/global-setup.ts`，直接运行会绕过
 * 任务-51 的集成测试库 advisory lock，与其他成员/根集成进程并发时出现 schema 竞态。
 * 本文件使用与 `tests/helpers/db-run-lock.ts` **相同的 advisory key（0x67756977）**，
 * 在测试库初始化前获取、teardown 释放。
 *
 * 为什么不直接 import 根 helper：后端包 `tsconfig.test.json` 的 `rootDir` 为包根，跨包导入
 * `tests/helpers/**` 会触发 TS6059；因此这里保留最小等价实现（同一把锁、同样的轮询/超时语义）。
 * 若根 helper 修改 key 或语义，必须同步本文件（`docs/progress/test-baseline.md` 有说明）。
 *
 * 权威文档：`tests/helpers/db-run-lock.ts`；同一开发机同一时刻只允许一个集成测试进程。
 *
 * 约束：只持有一个短生命周期连接；不改变测试连接上限（≤5）与单 fork 串行约束。
 */
import { Client } from 'pg';

import { resolveTestDatabaseUrl } from '../support/test-database.js';

/** 测试库运行锁 key（与 `tests/helpers/db-run-lock.ts` 的 `TEST_DATABASE_RUN_LOCK_KEY` 一致）。 */
const TEST_DATABASE_RUN_LOCK_KEY = 0x67756977;

/** 默认等待上限（毫秒）；环境变量可调（与根 helper 同名）。 */
const DEFAULT_LOCK_TIMEOUT_MS = 120_000;

/** 轮询间隔（毫秒）。 */
const LOCK_POLL_INTERVAL_MS = 400;

/** 等待指定毫秒。 */
function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** 解析等待上限。 */
function resolveTimeoutMs(): number {
  const raw = process.env['GUIWEI_TEST_DB_LOCK_TIMEOUT_MS'];
  if (raw !== undefined) {
    const parsed = Number.parseInt(raw, 10);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return DEFAULT_LOCK_TIMEOUT_MS;
}

/**
 * Vitest globalSetup 入口。
 *
 * @returns teardown：释放运行锁并关闭锁连接。
 * @throws 等待超时（提示已有其他集成测试进程在运行）。
 */
export default async function globalSetup(): Promise<() => Promise<void>> {
  const connectionString = resolveTestDatabaseUrl();
  const timeoutMs = resolveTimeoutMs();
  const client = new Client({
    connectionString,
    connectionTimeoutMillis: 5_000,
    application_name: 'guiwei-media-tests-lock',
    options: '-c statement_timeout=30000 -c lock_timeout=5000',
  });
  await client.connect();
  const startedAt = Date.now();
  for (;;) {
    const result = await client.query<{ locked: boolean }>('SELECT pg_try_advisory_lock($1::bigint) AS locked', [
      TEST_DATABASE_RUN_LOCK_KEY,
    ]);
    if (result.rows[0]?.locked === true) {
      console.info(
        `[media:integration] 已获取测试库运行锁（key=0x${TEST_DATABASE_RUN_LOCK_KEY.toString(16)}` +
          `，等待 ${Date.now() - startedAt}ms）。`,
      );
      let released = false;
      return async () => {
        if (released) return;
        released = true;
        try {
          await client.query('SELECT pg_advisory_unlock($1::bigint)', [TEST_DATABASE_RUN_LOCK_KEY]);
        } finally {
          await client.end().catch(() => undefined);
        }
      };
    }
    if (Date.now() - startedAt >= timeoutMs) {
      await client.end().catch(() => undefined);
      throw new Error(
        `测试库被其他集成测试进程占用（advisory lock 0x${TEST_DATABASE_RUN_LOCK_KEY.toString(16)} ` +
          `等待 ${timeoutMs}ms 超时）。同一开发机同一时间只允许一个集成测试进程；` +
          '请等待其结束，或用 GUIWEI_TEST_DB_LOCK_TIMEOUT_MS 调整等待上限。',
      );
    }
    await sleep(LOCK_POLL_INTERVAL_MS);
  }
}
