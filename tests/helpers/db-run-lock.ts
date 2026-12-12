/**
 * 集成测试库「运行锁」：同一开发机同一时刻只允许一个集成测试进程操作测试库。
 *
 * 问题：多个成员并行执行 `pnpm -w test:integration` / 包内集成测试时，会同时执行
 * `DROP SCHEMA`/`CREATE SCHEMA`/迁移与 public schema 重置，产生
 * `relation "schema_migrations" does not exist`、迁移版本错乱、夹具随机失败等 schema 竞态。
 *
 * 方案：PostgreSQL advisory lock（会话级，连接断开自动释放）作为跨进程互斥：
 * - 固定 key `0x67756977`（ASCII "guiw"），与具体测试数据无关；
 * - `pg_try_advisory_lock` 轮询等待（默认 120s，`GUIWEI_TEST_DB_LOCK_TIMEOUT_MS` 可调），
 *   超时报错并给出「已有其他测试进程在运行」的可操作提示；
 * - 锁由 globalSetup 在整个测试运行期持有（覆盖 schema 创建/回收、迁移与 teardown），
 *   结束后显式释放；进程崩溃时连接断开，PostgreSQL 自动释放，不会留下死锁；
 * - 只新增 1 个短生命周期连接（锁持有连接），不改变测试连接上限（≤5）与单 fork 并发约束。
 *
 * 边界：本模块只负责「运行互斥」；每个测试文件仍使用独立 schema（见 test-database.ts）。
 * 其他测试入口（如各包自带的 vitest.integration.config.ts）若需同样互斥，应在其 globalSetup
 * 中调用本模块（不同进程必须使用同一个 advisory key 才能互斥）。
 */

import { Client } from 'pg';

import {
  describeTestDatabaseTarget,
  redactDatabaseUrl,
  resolveTestDatabaseUrl,
} from './test-environment.ts';

/** 测试库运行锁 key（`0x67756977` = ASCII "guiw"；int4 范围内，避免 bigint 参数差异）。 */
export const TEST_DATABASE_RUN_LOCK_KEY = 0x67756977;

/** 默认等待时长：覆盖一个常规集成测试进程的运行时间。 */
export const DEFAULT_TEST_DATABASE_LOCK_TIMEOUT_MS = 120_000;

/** 轮询间隔：等待期间不占用数据库 CPU，又能及时获得锁。 */
const LOCK_POLL_INTERVAL_MS = 400;

/** 环境变量：调整等待上限（毫秒）；非法值回落到默认值。 */
const LOCK_TIMEOUT_ENV = 'GUIWEI_TEST_DB_LOCK_TIMEOUT_MS';

/** 持有中的数据库运行锁。 */
export interface TestDatabaseRunLock {
  /** 持有锁的独立连接（可复用做连通性/遗留 schema 检查，避免再开连接）。 */
  readonly client: Client;
  /** advisory lock key。 */
  readonly key: number;
  /** 释放锁并关闭持有连接；可重复调用（仅首次生效）。 */
  release(): Promise<void>;
}

/** 获取锁的选项。 */
export interface AcquireTestDatabaseRunLockOptions {
  readonly connectionString?: string;
  /** 等待上限（毫秒）；缺省读环境变量或 120s。 */
  readonly timeoutMs?: number;
}

/**
 * 解析等待上限：显式参数 > 环境变量 > 默认 120s。
 *
 * @param explicit 显式传入值。
 * @returns 已校验的等待毫秒数。
 */
function resolveLockTimeoutMs(explicit?: number): number {
  if (explicit !== undefined && Number.isFinite(explicit) && explicit > 0) return explicit;
  const raw = process.env[LOCK_TIMEOUT_ENV];
  if (raw !== undefined) {
    const parsed = Number.parseInt(raw, 10);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return DEFAULT_TEST_DATABASE_LOCK_TIMEOUT_MS;
}

/** 延迟指定毫秒。 */
function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * 查询当前 advisory lock 的持有者（用于超时错误信息）。
 * 权限不足或查询失败时返回空字符串，不改变主错误信息。
 *
 * @param client 已连接的客户端。
 * @returns 持有者摘要（如 `pid=123 application_name=guiwei-tests`）。
 */
async function describeLockHolders(client: Client): Promise<string> {
  try {
    const result = await client.query<{ pid: number; application_name: string | null; state: string }>(
      `SELECT DISTINCT a.pid, a.application_name, a.state
         FROM pg_locks l
         JOIN pg_stat_activity a ON a.pid = l.pid
        WHERE l.locktype = 'advisory'
          AND l.granted
          AND l.objid = $1
          AND l.objsubid = 1`,
      [TEST_DATABASE_RUN_LOCK_KEY],
    );
    if (result.rows.length === 0) return '';
    return result.rows
      .map((row) => `pid=${row.pid} application_name=${row.application_name ?? '-'} state=${row.state}`)
      .join('; ');
  } catch {
    return '';
  }
}

/**
 * 获取测试库运行锁：成功返回持有证书，超时抛出可操作错误。
 *
 * @param options 连接串与等待上限。
 * @returns 持有中的锁（调用方必须在测试结束时 `release()`）。
 */
export async function acquireTestDatabaseRunLock(
  options: AcquireTestDatabaseRunLockOptions = {},
): Promise<TestDatabaseRunLock> {
  const connectionString = options.connectionString ?? resolveTestDatabaseUrl();
  const target = describeTestDatabaseTarget(connectionString);
  const timeoutMs = resolveLockTimeoutMs(options.timeoutMs);
  const client = new Client({
    connectionString,
    connectionTimeoutMillis: 5_000,
    application_name: 'guiwei-tests-lock',
    options: '-c statement_timeout=30000 -c lock_timeout=5000',
  });

  try {
    await client.connect();
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(
      `无法连接本机测试库 ${target.host}:${target.port}/${target.database}（${reason}）。` +
        '请先确认 SSH 隧道已启动（pnpm -w dev:db:tunnel）且数据库健康；' +
        `连接串已脱敏为 ${redactDatabaseUrl(connectionString)}。`,
    );
  }

  const startedAt = Date.now();
  let warned = false;
  for (;;) {
    const result = await client.query<{ locked: boolean }>(
      'SELECT pg_try_advisory_lock($1::bigint) AS locked',
      [TEST_DATABASE_RUN_LOCK_KEY],
    );
    if (result.rows[0]?.locked === true) {
      const waitedMs = Date.now() - startedAt;
      console.info(
        `[test:integration] 已获取集成测试数据库运行锁（key=0x${TEST_DATABASE_RUN_LOCK_KEY.toString(16)}` +
          `，等待 ${waitedMs}ms）。`,
      );
      let released = false;
      return {
        client,
        key: TEST_DATABASE_RUN_LOCK_KEY,
        async release() {
          if (released) return;
          released = true;
          try {
            await client.query('SELECT pg_advisory_unlock($1::bigint)', [TEST_DATABASE_RUN_LOCK_KEY]);
          } finally {
            await client.end().catch(() => undefined);
          }
        },
      };
    }

    if (!warned) {
      warned = true;
      console.info(
        `[test:integration] 另一个集成测试进程正在使用本机测试库，等待其释放运行锁` +
          `（最多等待 ${timeoutMs}ms）…`,
      );
    }
    if (Date.now() - startedAt >= timeoutMs) {
      const holders = await describeLockHolders(client);
      await client.end().catch(() => undefined);
      throw new Error(
        `测试库被其他集成测试进程占用（advisory lock 0x${TEST_DATABASE_RUN_LOCK_KEY.toString(16)} ` +
          `等待 ${timeoutMs}ms 超时${holders ? `；持有者：${holders}` : ''}）。` +
          '同一开发机同一时间只允许一个集成测试进程；请等待其结束，' +
          `或用 GUIWEI_TEST_DB_LOCK_TIMEOUT_MS 调整等待上限（当前 ${timeoutMs}ms）。`,
      );
    }
    await sleep(LOCK_POLL_INTERVAL_MS);
  }
}
