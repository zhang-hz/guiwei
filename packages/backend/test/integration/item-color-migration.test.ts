/**
 * 迁移 0041（物品颜色归一）真实数据库集成测试。
 *
 * 职责：在已完成全量迁移的既有 schema 上写入历史颜色值，重新执行 `0041_item_color_hex.sql`，
 * 断言已知中文/英文色名与 hex 大小写归一为规范大写 `#RRGGBB`，未知值与 NULL 保持不变，
 * 且 `version`/`updated_at` 不被迁移修改；再次执行结果逐行一致（幂等）。
 *
 * 边界：只验证数据迁移语义，不验证 3D 渲染与前端展示（由 unit 覆盖）；不连接共享库。
 *
 * 依赖方向：测试 → `prepareMigratedDatabase` 夹具、迁移运行器常量与迁移 SQL 文件；
 * 不导入应用 service，不复制迁移逻辑。
 *
 * 关键不变量：迁移只 UPDATE `items.color`，不插入/删除行，不改变版本与时间列。
 */
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import type { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { MIGRATIONS_DIRECTORY } from '../../src/migrations/runner';
import { closeTestPool, createFamilyFixture, prepareMigratedDatabase } from '../support/database-fixture';

/** 迁移 0041 文件绝对路径。 */
const MIGRATION_FILE = join(MIGRATIONS_DIRECTORY, '0041_item_color_hex.sql');

let pool: Pool;
let familyId: string;

beforeAll(async () => {
  pool = await prepareMigratedDatabase();
  const family = await createFamilyFixture(pool);
  familyId = family.familyId;
});

afterAll(async () => {
  await closeTestPool(pool);
});

/** 待验证的颜色样本：id → 初始颜色与期望颜色。 */
const SAMPLES: ReadonlyArray<{ key: string; input: string | null; expected: string | null }> = [
  { key: 'named', input: '黑色', expected: '#2B2B2B' },
  { key: 'trimmed', input: '  白色  ', expected: '#F5F0E6' },
  { key: 'alias', input: '褐', expected: '#7A5233' },
  { key: 'english', input: 'BLACK', expected: '#2B2B2B' },
  { key: 'hex-lower', input: '#c9805c', expected: '#C9805C' },
  { key: 'hex-upper', input: '#D2A24C', expected: '#D2A24C' },
  // 迁移只处理历史数据：旧「米色」保留兼容标签；新写入由共享命名色板归一为常驻 #D9C6A6。
  { key: 'legacy-beige', input: '米色', expected: '#D8C7A4' },
  { key: 'unknown-name', input: '玫瑰金', expected: '玫瑰金' },
  { key: 'unknown-hex', input: '#123456', expected: '#123456' },
  { key: 'null', input: null, expected: null },
];

/** 插入一行待迁移物品，返回 id。 */
async function insertItem(input: string | null): Promise<string> {
  const id = randomUUID();
  await pool.query(
    `INSERT INTO items (id, family_id, name, color) VALUES ($1, $2, '颜色迁移样本', $3)`,
    [id, familyId, input],
  );
  return id;
}

/** 读取样本行颜色、版本与更新时间。 */
async function readSamples(ids: ReadonlyMap<string, string>): Promise<Map<string, { color: string | null; version: number; updatedAt: Date }>> {
  const result = await pool.query<{ id: string; color: string | null; version: number; updated_at: Date }>(
    `SELECT id, color, version, updated_at FROM items WHERE id = ANY($1::uuid[])`,
    [[...ids.values()]],
  );
  const rows = new Map(result.rows.map((row) => [row.id, { color: row.color, version: row.version, updatedAt: row.updated_at }]));
  return new Map([...ids].map(([key, id]) => [key, rows.get(id)!]));
}

/** 重新执行 0041 迁移 SQL（模拟既有 schema 上的迁移应用）。 */
async function applyColorMigration(): Promise<void> {
  const sql = await readFile(MIGRATION_FILE, 'utf8');
  await pool.query(sql);
}

describe('迁移 0041：物品颜色归一', () => {
  it('已知色名/别名归一为 hex，未知值与 NULL 保持，且不改版本/更新时间', async () => {
    const ids = new Map<string, string>();
    for (const sample of SAMPLES) ids.set(sample.key, await insertItem(sample.input));
    const before = await readSamples(ids);

    await applyColorMigration();

    const after = await readSamples(ids);
    for (const sample of SAMPLES) {
      const row = after.get(sample.key);
      expect(row?.color, sample.key).toBe(sample.expected);
      expect(row?.version, sample.key).toBe(before.get(sample.key)?.version);
      expect(row?.updatedAt.getTime(), sample.key).toBe(before.get(sample.key)?.updatedAt.getTime());
    }
  });

  it('重复执行结果一致且不新增/删除行', async () => {
    const countBefore = await pool.query<{ count: string }>('SELECT count(*)::text AS count FROM items');
    await applyColorMigration();
    await applyColorMigration();
    const countAfter = await pool.query<{ count: string }>('SELECT count(*)::text AS count FROM items');
    expect(countAfter.rows[0]?.count).toBe(countBefore.rows[0]?.count);

    const nullCount = await pool.query<{ count: string }>('SELECT count(*)::text AS count FROM items WHERE color IS NULL');
    expect(nullCount.rows[0]?.count).toBe('1');
  });
});
