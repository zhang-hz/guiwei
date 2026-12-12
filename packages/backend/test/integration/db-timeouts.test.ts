import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { loadConfig, type Config } from '../../src/config.js';
import { createPool, closePool } from '../../src/db/pool.js';
import { createUnitOfWork, type UnitOfWork } from '../../src/db/uow.js';
import { resolveTestDatabaseUrl } from '../support/test-database.js';

/**
 * 数据库连接级超时加固：验证 `DB_*` 配置映射到连接参数与 UoW 默认语句超时（真实 PG）。
 *
 * 覆盖：默认 statement 15s / lock 2s / idle-in-transaction 30s / 事务预算 20s；
 * 覆盖自定义值；事务内 `SHOW statement_timeout` 与配置一致。
 */

let config: Config;
let customConfig: Config;

/** 生成加载配置的最小环境。 */
function envWith(overrides: Readonly<Record<string, string>>): NodeJS.ProcessEnv {
  return {
    NODE_ENV: 'test',
    DATABASE_URL: resolveTestDatabaseUrl(),
    PUBLIC_ORIGIN: 'https://guiwei.test',
    AI_ENABLED: 'false',
    MEDIA_ROOT: 'C:/temp/guiwei-timeouts-test',
    ...overrides,
  } as NodeJS.ProcessEnv;
}

beforeAll(() => {
  config = loadConfig(envWith({}), 'api');
  customConfig = loadConfig(
    envWith({
      DB_STATEMENT_TIMEOUT_MS: '8000',
      DB_LOCK_TIMEOUT_MS: '5000',
      DB_IDLE_IN_TRANSACTION_TIMEOUT_MS: '45000',
      DB_TRANSACTION_TIMEOUT_MS: '25000',
    }),
    'api',
  );
});

afterAll(() => {
  // 连接池在用例内创建/关闭；此处无需释放。
});

describe('数据库超时配置', () => {
  it('默认值：语句 15s、锁 2s、空闲事务 30s、事务预算 20s', () => {
    expect(config.database.statementTimeoutMs).toBe(15_000);
    expect(config.database.lockTimeoutMs).toBe(2_000);
    expect(config.database.idleInTransactionTimeoutMs).toBe(30_000);
    expect(config.database.transactionTimeoutMs).toBe(20_000);
  });

  it('自定义 DB_* 生效并映射到连接池参数', async () => {
    expect(customConfig.database.statementTimeoutMs).toBe(8_000);
    expect(customConfig.database.lockTimeoutMs).toBe(5_000);
    expect(customConfig.database.idleInTransactionTimeoutMs).toBe(45_000);
    expect(customConfig.database.transactionTimeoutMs).toBe(25_000);

    const pool = createPool(customConfig.database, { applicationName: 'guiwei-db-timeouts-test' });
    try {
      const [statement, lock, idle] = await Promise.all([
        pool.query<{ statement_timeout: string }>('SHOW statement_timeout'),
        pool.query<{ lock_timeout: string }>('SHOW lock_timeout'),
        pool.query<{ idle_in_transaction_session_timeout: string }>('SHOW idle_in_transaction_session_timeout'),
      ]);
      expect(statement.rows[0]?.statement_timeout).toBe('8s');
      expect(lock.rows[0]?.lock_timeout).toBe('5s');
      expect(idle.rows[0]?.idle_in_transaction_session_timeout).toBe('45s');
    } finally {
      await closePool(pool);
    }
  });

  it('UoW 使用配置的默认语句超时（事务内 SET LOCAL 一致）', async () => {
    const pool = createPool(config.database, { applicationName: 'guiwei-db-timeouts-uow-test' });
    const uow: UnitOfWork = createUnitOfWork({
      pool,
      defaultStatementTimeoutMs: config.database.statementTimeoutMs,
      defaultTimeoutMs: config.database.transactionTimeoutMs,
    });
    try {
      const timeout = await uow.runSystem({ requestId: 'db-timeout-show' }, async (tx) => {
        const result = await tx.query<{ statement_timeout: string }>('SHOW statement_timeout');
        return result.rows[0]?.statement_timeout;
      });
      expect(timeout).toBe('15s');
    } finally {
      await closePool(pool);
    }
  });
});
