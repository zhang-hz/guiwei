import type { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { acquireTransactionAdvisoryLock } from '../../src/db/advisory-lock';
import { isStatementTimeoutError, TransactionTimeoutError } from '../../src/db/errors';
import { checkDatabaseHealth } from '../../src/db/health';
import { closePool } from '../../src/db/pool';
import { createFamilyScope } from '../../src/db/scope';
import { createUnitOfWork, type UnitOfWork } from '../../src/db/uow';
import {
  createTestPool,
  describeTestDatabaseTarget,
  resetPublicSchema,
  resolveTestDatabaseUrl,
} from '../support/test-database';

/**
 * 数据库基础设施集成测试（L2 集成层）：连接池、UoW 事务语义、FamilyScope 强制、
 * 语句/事务超时、advisory lock 与健康检查。
 *
 * 隔离：使用 `guiwei_test` 库并在每个用例前重建 `public` schema；只需探测表，不依赖业务迁移。
 */

let pool: Pool;
let uow: UnitOfWork;

beforeAll(() => {
  const connectionString = resolveTestDatabaseUrl();
  const target = describeTestDatabaseTarget(connectionString);
  console.info(`[database-infra.test] 测试库目标 ${target.host}:${target.port}/${target.database}`);
  pool = createTestPool(connectionString);
  uow = createUnitOfWork({ pool });
});

afterAll(async () => {
  await closePool(pool);
});

beforeEach(async () => {
  await resetPublicSchema(pool);
  await pool.query('CREATE TABLE uow_probe (id text PRIMARY KEY, family_id text NULL)');
});

describe('Unit of Work', () => {
  it('提交写入并执行 onCommit 回调', async () => {
    let commitCallbackRan = false;

    await uow.runSystem({ requestId: 'test-commit' }, async (tx) => {
      expect(tx.scope).toBeNull();
      await tx.query('INSERT INTO uow_probe (id, family_id) VALUES ($1, NULL)', ['row-1']);
      tx.onCommit(() => {
        commitCallbackRan = true;
      });
    });

    expect(commitCallbackRan).toBe(true);
    const rows = await pool.query('SELECT id FROM uow_probe');
    expect(rows.rowCount).toBe(1);
  });

  it('异常整体回滚且不执行 onCommit', async () => {
    let commitCallbackRan = false;

    await expect(
      uow.runSystem({ requestId: 'test-rollback' }, async (tx) => {
        await tx.query('INSERT INTO uow_probe (id, family_id) VALUES ($1, NULL)', ['row-2']);
        tx.onCommit(() => {
          commitCallbackRan = true;
        });
        throw new Error('用于触发回滚的测试异常');
      }),
    ).rejects.toThrow('用于触发回滚的测试异常');

    expect(commitCallbackRan).toBe(false);
    const rows = await pool.query('SELECT id FROM uow_probe');
    expect(rows.rowCount).toBe(0);
  });

  it('家庭作用域事务把 FamilyScope 注入 Tx 并在提交后可见', async () => {
    const scope = createFamilyScope({
      familyId: 'family-1',
      userId: 'user-1',
      memberId: 'member-1',
      role: 'editor',
    });

    await uow.run(scope, { requestId: 'test-scope' }, async (tx) => {
      expect(tx.scope).toBe(scope);
      await tx.query('INSERT INTO uow_probe (id, family_id) VALUES ($1, $2)', [
        'row-3',
        tx.scope.familyId,
      ]);
    });

    const rows = await pool.query<{ family_id: string }>('SELECT family_id FROM uow_probe');
    expect(rows.rows[0]?.family_id).toBe('family-1');
  });

  it('事务级 advisory lock 可在同一事务内重复获取', async () => {
    await uow.runSystem({ requestId: 'test-lock' }, async (tx) => {
      await acquireTransactionAdvisoryLock(tx, 'guiwei:test:lock');
      await acquireTransactionAdvisoryLock(tx, 'guiwei:test:lock');
      await tx.query('INSERT INTO uow_probe (id, family_id) VALUES ($1, NULL)', ['row-4']);
    });

    const rows = await pool.query('SELECT id FROM uow_probe');
    expect(rows.rowCount).toBe(1);
  });
});

describe('超时语义', () => {
  it('语句超时触发 SQLSTATE 57014 且连接池可继续使用', async () => {
    const strictUow = createUnitOfWork({ pool, defaultStatementTimeoutMs: 100, defaultTimeoutMs: 5_000 });
    let caught: unknown;

    try {
      await strictUow.runSystem({ requestId: 'test-statement-timeout' }, async (tx) => {
        await tx.query('SELECT pg_sleep(0.5)');
      });
    } catch (error) {
      caught = error;
    }

    expect(isStatementTimeoutError(caught)).toBe(true);
    const after = await pool.query<{ value: number }>('SELECT 1 AS value');
    expect(after.rows[0]?.value).toBe(1);
  }, 30_000);

  it('事务预算超时抛出 TransactionTimeoutError 并取消后端查询', async () => {
    let caught: unknown;

    try {
      await uow.runSystem(
        { requestId: 'test-transaction-timeout', timeoutMs: 150, statementTimeoutMs: 5_000 },
        async (tx) => {
          await tx.query('SELECT pg_sleep(0.8)');
        },
      );
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(TransactionTimeoutError);
    expect((caught as TransactionTimeoutError).requestId).toBe('test-transaction-timeout');
  }, 30_000);
});

describe('健康检查', () => {
  it('返回可连接、延迟与数据库版本', async () => {
    const health = await checkDatabaseHealth(pool);

    expect(health.ok).toBe(true);
    expect(health.latencyMs).toBeGreaterThanOrEqual(0);
    expect(health.serverVersion).toMatch(/^1[5-9]/);
  });
});
