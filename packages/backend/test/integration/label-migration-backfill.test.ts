import { execFile } from 'node:child_process';
import { cp, mkdtemp, readdir, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import type { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { closePool } from '../../src/db/pool';
import { MIGRATIONS_DIRECTORY, applyMigrations } from '../../src/migrations/runner';
import {
  createTestPool,
  resetPublicSchema,
  resolveTestDatabaseUrl,
} from '../support/test-database';

/**
 * 迁移 0028 两段式回填集成测试（真实数据库）。
 *
 * 覆盖：先应用 0001–0027 并插入样例（物品/收纳盒含软删、多家庭、空家庭），再应用 0028；
 * 断言命名空间确定性分配、回填码/绑定完整（L1–L7）、计数器=max(serial)+1、系统模板 2 套、
 * 幂等复跑 0 行；随后推进到当前迁移版本，验证系统模板升级为 60×40/新名称，
 * reconcile 13 个检查文件全 0（AC4/AC17）。
 *
 * 依据：设计 §6.4 第 2–5 条；不变量 L1–L8。
 */

const execFileAsync = promisify(execFile);

/** 仓库根目录：本文件位于 `<repo>/packages/backend/test/integration/`。 */
const REPO_ROOT = fileURLToPath(new URL('../../../../', import.meta.url));

/** 迁移文件目录中的文件名（升序）。 */
async function migrationFileNames(): Promise<string[]> {
  const entries = await readdir(MIGRATIONS_DIRECTORY);
  return entries.filter((name) => /^\d{4}_[a-z0-9_]+\.sql$/u.test(name)).sort();
}

let pool: Pool;
let fullDirectory: string;

beforeAll(async () => {
  pool = createTestPool();
});

afterAll(async () => {
  await closePool(pool);
});

/** 重置空库并准备两段式迁移目录。 */
async function prepareTwoPhaseDirectory(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'guiwei-0028-'));
  const names = await migrationFileNames();
  const stageOne = names.filter((name) => name < '0028');
  for (const name of stageOne) {
    await cp(join(MIGRATIONS_DIRECTORY, name), join(directory, name));
  }
  return directory;
}

/** 插入两段式样例数据（0001–0027 schema 下）。 */
async function seedPreMigrationSamples(): Promise<{ familyA: string; familyB: string; emptyFamily: string }> {
  const userId = '00000000-0000-4000-8000-000000000001';
  await pool.query(
    `INSERT INTO users (id, login_id, display_name) VALUES ($1, 'legacy-owner', '老用户')`,
    [userId],
  );
  const familyA = '00000000-0000-4000-8000-0000000000a1';
  const familyB = '00000000-0000-4000-8000-0000000000b1';
  const emptyFamily = '00000000-0000-4000-8000-0000000000c1';
  await pool.query(
    `INSERT INTO families (id, name, owner_user_id, created_at)
     VALUES ($1, '家庭A', $2, '2026-01-01T00:00:00Z'),
            ($3, '家庭B', $2, '2026-01-02T00:00:00Z'),
            ($4, '空家庭', $2, '2026-01-03T00:00:00Z')`,
    [familyA, userId, familyB, emptyFamily],
  );
  const roomId = '00000000-0000-4000-8000-0000000000d1';
  const cabinetId = '00000000-0000-4000-8000-0000000000c2';
  await pool.query(
    `INSERT INTO rooms (id, family_id, name) VALUES ($1, $2, '房间A')`,
    [roomId, familyA],
  );
  await pool.query(
    `INSERT INTO cabinets (id, family_id, room_id, name, template, structure)
     VALUES ($1, $2, $3, '柜体A', 'bookshelf', '{}'::jsonb)`,
    [cabinetId, familyA, roomId],
  );
  // 物品：家庭 A 两件（第二件软删）、家庭 B 一件；按 created_at,id 确定性排序。
  await pool.query(
    `INSERT INTO items (id, family_id, name, quantity, unit, created_at)
     VALUES ('00000000-0000-4000-8000-000000000101', $1, '旧物品一', 1, '件', '2026-02-01T00:00:00Z'),
            ('00000000-0000-4000-8000-000000000102', $1, '旧物品二(回收站)', 1, '件', '2026-02-02T00:00:00Z'),
            ('00000000-0000-4000-8000-000000000103', $2, 'B家庭物品', 1, '件', '2026-02-03T00:00:00Z')`,
    [familyA, familyB],
  );
  await pool.query(`UPDATE items SET deleted_at = now() WHERE id = '00000000-0000-4000-8000-000000000102'`);
  // 既有搜索索引不变量（03_derived）要求未删物品有索引行；本测试只关心标签域回填，补齐非标签域数据。
  await pool.query(
    `INSERT INTO item_search_index (item_id, family_id, name, search_text, tsv, item_version)
     SELECT i.id, i.family_id, i.name, i.name, to_tsvector('simple', i.name), i.version
       FROM items i WHERE i.deleted_at IS NULL`,
  );
  await pool.query(
    `INSERT INTO containers (id, family_id, cabinet_id, name, kind, created_at)
     VALUES ('00000000-0000-4000-8000-000000000201', $1, $2, '旧收纳盒', 'box', '2026-02-04T00:00:00Z')`,
    [familyA, cabinetId],
  );
  return { familyA, familyB, emptyFamily };
}

describe('迁移 0028 两段式回填', () => {
  it('含软删样例库回填完整、系统模板/命名空间/计数器正确、幂等复跑 0 行、reconcile 全 0', async () => {
    await resetPublicSchema(pool);
    fullDirectory = await prepareTwoPhaseDirectory();
    const stageOne = await applyMigrations(pool, { embeddingEnabled: false, directory: fullDirectory });
    // embedding=off 时 0011 为条件迁移被跳过：0001–0027 共应用 26 个版本。
    expect(stageOne.applied).toHaveLength(26);
    expect(stageOne.applied.at(-1)).toBe('0027');
    expect(stageOne.skipped).toEqual(['0011']);

    const { familyA, familyB, emptyFamily } = await seedPreMigrationSamples();

    // 第二阶段：把 0028 放进同一目录再运行（等价临时迁移目录两段式）。
    await cp(join(MIGRATIONS_DIRECTORY, '0028_codes_labels.sql'), join(fullDirectory, '0028_codes_labels.sql'));
    const stageTwo = await applyMigrations(pool, { embeddingEnabled: false, directory: fullDirectory });
    expect(stageTwo.applied).toEqual(['0028']);

    // 命名空间：每个家庭一行、4 位前缀、按 families.created_at,id 确定性分配（A→B→空家庭）。
    const namespaces = await pool.query<{ family_id: string; prefix: string; next_item_serial: number; next_container_serial: number }>(
      'SELECT family_id, prefix, next_item_serial, next_container_serial FROM code_namespaces ORDER BY prefix',
    );
    expect(namespaces.rows).toHaveLength(3);
    expect(namespaces.rows.map((row) => row.prefix)).toEqual(['1000', '1001', '1002']);
    expect(namespaces.rows[0]?.family_id).toBe(familyA);
    expect(namespaces.rows[1]?.family_id).toBe(familyB);
    expect(namespaces.rows[2]?.family_id).toBe(emptyFamily);

    // 码：3 物品 + 1 收纳盒；软删物品也回填；全部 active、格式正确、绑定开放且名称快照正确。
    const codes = await pool.query<{ code: string; type: number; state: string; entity_type: string; name: string }>(
      `SELECT c.code, c.type, c.state, b.entity_type, b.entity_name_snapshot AS name
         FROM codes c JOIN code_bindings b ON b.code_id = c.id
        ORDER BY c.namespace, c.type, c.serial`,
    );
    expect(codes.rows).toHaveLength(4);
    for (const row of codes.rows) {
      expect(row.code).toMatch(/^GW-[0-9]{4}-[12][0-9]{6}-[0-9]$/u);
      expect(row.state).toBe('active');
    }
    expect(codes.rows.map((row) => `${row.type}:${row.name}`)).toEqual([
      '1:旧物品一',
      '1:旧物品二(回收站)',
      '2:旧收纳盒',
      '1:B家庭物品',
    ]);
    // 序列在家庭+类型内从 1 递增。
    const serials = await pool.query<{ family_id: string; type: number; serials: number[] }>(
      `SELECT family_id, type, array_agg(serial ORDER BY serial) AS serials FROM codes GROUP BY family_id, type ORDER BY family_id, type`,
    );
    expect(serials.rows.map((row) => row.serials)).toEqual([[1, 2], [1], [1]]);
    // 计数器 = max(serial)+1。
    const counters = await pool.query<{ next_item_serial: number; next_container_serial: number }>(
      'SELECT next_item_serial, next_container_serial FROM code_namespaces WHERE family_id = $1',
      [familyA],
    );
    expect(counters.rows[0]).toMatchObject({ next_item_serial: 3, next_container_serial: 2 });

    // 0028 播种系统模板 2 套、family_id NULL、不设默认；升级到当前版本后的名称与规格见下方。
    const templates = await pool.query<{ kind: string; name: string; is_default: boolean; family_id: string | null }>(
      'SELECT kind, name, is_default, family_id FROM label_templates ORDER BY kind',
    );
    expect(templates.rows).toHaveLength(2);
    expect(templates.rows.every((row) => row.family_id === null && row.is_default === false)).toBe(true);

    // 回填不写记录、不改实体列。
    const prints = await pool.query<{ count: string }>('SELECT count(*)::text AS count FROM label_prints');
    expect(Number(prints.rows[0]?.count)).toBe(0);

    // 幂等复跑：直接再执行 0028 SQL，0 行新增（回填语句带 NOT EXISTS 守卫）。
    const sql = await readFile(join(MIGRATIONS_DIRECTORY, '0028_codes_labels.sql'), 'utf8');
    await pool.query(sql);
    const recodes = await pool.query<{ count: string }>('SELECT count(*)::text AS count FROM codes');
    expect(Number(recodes.rows[0]?.count)).toBe(4);
    const renamespaces = await pool.query<{ count: string }>('SELECT count(*)::text AS count FROM code_namespaces');
    expect(Number(renamespaces.rows[0]?.count)).toBe(3);

    // 推进到当前迁移版本：系统模板为 4 套（每 kind 的 40×30 与 60×40）与最终名称/字段，然后才满足当前 reconcile 口径。
    const remainingNames = (await migrationFileNames()).filter((name) => name > '0028');
    for (const name of remainingNames) {
      await cp(join(MIGRATIONS_DIRECTORY, name), join(fullDirectory, name));
    }
    const stageThree = await applyMigrations(pool, { embeddingEnabled: false, directory: fullDirectory });
    expect(stageThree.applied).toContain('0047');
    const migratedTemplates = await pool.query<{
      kind: string;
      name: string;
      spec: {
        size: { widthDots: number; heightDots: number };
        media: { presetId: string };
        fields: { name: Record<string, unknown>; location: Record<string, unknown>; meta: { enabled: boolean } };
      };
    }>(
      'SELECT kind, name, spec FROM label_templates WHERE family_id IS NULL ORDER BY kind, name',
    );
    expect(migratedTemplates.rows.map((row) => row.name)).toEqual([
      'container-standard-40x30',
      'container-standard-60x40',
      'item-standard-40x30',
      'item-standard-60x40',
    ]);
    for (const row of migratedTemplates.rows) {
      const is40 = row.name.endsWith('-40x30');
      expect(row.spec.size).toEqual(
        is40 ? { widthDots: 320, heightDots: 240 } : { widthDots: 480, heightDots: 320 },
      );
      expect(row.spec.media.presetId).toBe(is40 ? 'media-40x30-gap' : 'media-60x40-gap');
      expect(row.spec.fields.name).toMatchObject({ sizePt: 8, maxLines: 4 });
      expect(row.spec.fields.location).toMatchObject({ sizePt: 6.5, maxLines: 2 });
      expect(row.spec.fields.meta.enabled).toBe(row.kind === 'container');
    }

    // reconcile：13 个只读检查文件全 0（退出码 0、无差异输出）。
    const { stdout } = await execFileAsync(process.execPath, ['scripts/db/reconcile.mjs', '--verbose'], {
      cwd: REPO_ROOT,
      env: { ...process.env, DATABASE_URL: resolveTestDatabaseUrl() },
    });
    expect(stdout.trim()).toBe('');
  }, 240_000);
});
