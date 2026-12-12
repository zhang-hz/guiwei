/**
 * 测试数据库工厂冒烟用例。
 *
 * 覆盖范围（P0 测试基建验收的最小证据集）：
 * 1. 能连接本机测试库并创建独占 schema（后续所有集成测试的前提）；
 * 2. 只回滚事务提供用例间数据隔离；
 * 3. 双家庭数据在同一张测试表上互不可见，给出跨家庭越权测试的写法基线；
 * 4. 并发连接数受池上限约束（计划要求数据库连接 ≤5）。
 *
 * 边界：只使用测试 schema 与测试自建表，不触碰业务表、不执行迁移、不依赖后端实现。
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createIdentityFixtureSet } from '../fixtures/identity';
import {
  DEFAULT_TEST_CONNECTIONS,
  MAX_TEST_CONNECTIONS,
  type TestDatabase,
  createTestDatabase,
} from '../helpers/test-database';

let db: TestDatabase;

beforeAll(async () => {
  db = await createTestDatabase();
});

afterAll(async () => {
  await db?.close();
});

describe('测试数据库工厂', () => {
  it('连接本机测试库并创建独占 schema', async () => {
    const identity = await db.query<{ current_schema: string; search_path: string }>(
      "SELECT current_schema() AS current_schema, current_setting('search_path') AS search_path",
    );
    const row = identity.rows[0];
    expect(row?.current_schema).toBe(db.schema);
    expect(db.schema.startsWith('guiwei_test_')).toBe(true);
    expect(row?.search_path).toContain(db.schema);

    await db.query('CREATE TABLE probe_records (id text PRIMARY KEY, value integer NOT NULL)');
    await db.query('INSERT INTO probe_records (id, value) VALUES ($1, $2)', ['probe-1', 1]);
    const counted = await db.query<{ count: string }>(
      'SELECT count(*)::text AS count FROM probe_records',
    );
    expect(counted.rows[0]?.count).toBe('1');
  });

  it('只回滚事务保证用例间数据隔离', async () => {
    await db.query('CREATE TABLE rollback_records (id text PRIMARY KEY)');

    await expect(
      db.transaction(async (client) => {
        await client.query('INSERT INTO rollback_records (id) VALUES ($1)', ['inside-transaction']);
        const inside = await client.query<{ count: string }>(
          'SELECT count(*)::text AS count FROM rollback_records',
        );
        expect(inside.rows[0]?.count).toBe('1');
        throw new Error('用于触发回滚的测试异常');
      }),
    ).rejects.toThrow('用于触发回滚的测试异常');

    const outside = await db.query<{ count: string }>(
      'SELECT count(*)::text AS count FROM rollback_records',
    );
    expect(outside.rows[0]?.count).toBe('0');
  });

  it('双家庭数据在同一测试表上互不可见', async () => {
    const identity = createIdentityFixtureSet();
    const { alpha, beta } = identity.families;
    const crossFamily = identity.crossFamilyPair();
    expect(crossFamily.attackerFamily.id).not.toBe(crossFamily.victimFamily.id);

    await db.query(
      'CREATE TABLE fixture_items (id text PRIMARY KEY, family_id text NOT NULL, name text NOT NULL)',
    );
    const rows = [
      { id: 'item-alpha-1', familyId: alpha.id, name: '甲家庭物品一' },
      { id: 'item-alpha-2', familyId: alpha.id, name: '甲家庭物品二' },
      { id: 'item-beta-1', familyId: beta.id, name: '乙家庭物品一' },
      { id: 'item-beta-2', familyId: beta.id, name: '乙家庭物品二' },
    ] as const;
    for (const item of rows) {
      await db.query('INSERT INTO fixture_items (id, family_id, name) VALUES ($1, $2, $3)', [
        item.id,
        item.familyId,
        item.name,
      ]);
    }

    // 以家庭维度过滤是跨家庭隔离的基线写法：攻击者家庭只能看到自己的资源。
    const visibleToAlpha = await db.query<{ id: string; family_id: string }>(
      'SELECT id, family_id FROM fixture_items WHERE family_id = $1 ORDER BY id',
      [alpha.id],
    );
    expect(visibleToAlpha.rows.map((item) => item.id)).toEqual(['item-alpha-1', 'item-alpha-2']);
    expect(visibleToAlpha.rows.every((item) => item.family_id === alpha.id)).toBe(true);

    // 用乙家庭已知资源 id 做「猜测式」查询，叠加甲家庭过滤后必须零结果（不可区分存在性）。
    const guessed = await db.query<{ id: string }>(
      'SELECT id FROM fixture_items WHERE family_id = $1 AND id = $2',
      [alpha.id, 'item-beta-1'],
    );
    expect(guessed.rows).toHaveLength(0);
  });

  it('并发连接数受池上限约束', async () => {
    const probes = Array.from({ length: 8 }, () =>
      db.query<{ active: number }>(
        "SELECT count(*)::int AS active FROM pg_stat_activity WHERE application_name = 'guiwei-tests'",
      ),
    );
    const observed = await Promise.all(probes);
    const maxObserved = Math.max(...observed.map((probe) => probe.rows[0]?.active ?? 0));

    expect(maxObserved).toBeLessThanOrEqual(MAX_TEST_CONNECTIONS);
    expect(db.pool.totalCount).toBeLessThanOrEqual(DEFAULT_TEST_CONNECTIONS);
    expect(db.pool.idleCount).toBeLessThanOrEqual(DEFAULT_TEST_CONNECTIONS);
    console.info(
      `[test:integration] 连接池观测：max=${DEFAULT_TEST_CONNECTIONS}，total=${db.pool.totalCount}，` +
        `idle=${db.pool.idleCount}，pg_stat_activity 并发峰值=${maxObserved}（硬上限 ${MAX_TEST_CONNECTIONS}）`,
    );
  });
});
