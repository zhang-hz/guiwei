/**
 * e2e 清理脚本的运行断言（AC7 硬删家庭路径的真实执行）。
 *
 * 职责：在已迁移的 disposable 测试库上构造完整标签域家庭数据（码/绑定/模板/记录 + 业务行），
 * 实际执行 `tests/e2e/fixtures/cleanup-real-api-account.mjs`，断言：
 * 1. 固定删除顺序在真实外键（`label_prints.code_id` RESTRICT、`code_bindings` 复合 FK）下可执行；
 * 2. 该家庭码域与业务行、家庭、用户全部删除干净，无孤儿；
 * 3. 其它家庭数据不受影响；目标账号不存在时 `found=false` 且不误删。
 *
 * 边界：只验证可独立运行的 fixture 清理脚本；`scripts/e2e/ai-real-e2e.mjs` 的内联清理块
 * 由 `label-cleanup-scripts.test.ts` 做源码顺序断言（两者顺序同源）。
 *
 * 依据：设计 §5.5、§14.3；实现红队 P1-5（AC7 运行断言缺口）。
 */

import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import type { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  closeTestPool,
  createFamilyFixture,
  prepareMigratedDatabase,
} from '../support/database-fixture';
import { resolveTestDatabaseUrl } from '../support/test-database';

const execFileAsync = promisify(execFile);

/** 仓库根目录。 */
const REPO_ROOT = fileURLToPath(new URL('../../../../', import.meta.url));

/** 清理脚本相对路径。 */
const CLEANUP_SCRIPT = 'tests/e2e/fixtures/cleanup-real-api-account.mjs';

/** 期望被清理的码域 + 业务表（与脚本删除顺序一致）。 */
const FAMILY_SCOPED_TABLES = [
  'label_prints',
  'code_bindings',
  'codes',
  'label_templates',
  'code_namespaces',
  'items',
  'cabinets',
  'rooms',
] as const;

/**
 * 执行清理 fixture 脚本。
 *
 * @param loginId 目标 owner 登录标识。
 * @returns 退出码、stdout/stderr。
 */
async function runCleanupScript(
  loginId: string,
): Promise<{ code: number; stdout: string; stderr: string }> {
  try {
    const result = await execFileAsync(process.execPath, [CLEANUP_SCRIPT], {
      cwd: REPO_ROOT,
      env: {
        ...process.env,
        DATABASE_URL: resolveTestDatabaseUrl(),
        GUIWEI_SEED_LOGIN_ID: loginId,
      },
    });
    return { code: 0, stdout: result.stdout, stderr: result.stderr };
  } catch (error) {
    const failure = error as { code?: number; stdout?: string; stderr?: string };
    return { code: failure.code ?? 1, stdout: failure.stdout ?? '', stderr: failure.stderr ?? '' };
  }
}

/** 统计该家庭在码域+业务表的行数。 */
async function countFamilyRows(pool: Pool, familyId: string): Promise<Record<string, number>> {
  const counts: Record<string, number> = {};
  for (const table of FAMILY_SCOPED_TABLES) {
    const result = await pool.query<{ n: string }>(
      `SELECT count(*)::text AS n FROM ${table} WHERE family_id = $1`,
      [familyId],
    );
    counts[table] = Number(result.rows[0]?.n ?? 0);
  }
  return counts;
}

/**
 * 为家庭插入完整标签域数据（命名空间/码/绑定/模板/记录 + 物品/柜体/房间）。
 *
 * @param pool 连接池。
 * @param family 家庭夹具。
 */
async function seedLabelDomain(pool: Pool, family: { familyId: string; userId: string }, prefix: string): Promise<void> {
  const roomId = randomUUID();
  const cabinetId = randomUUID();
  const itemId = randomUUID();
  const templateId = randomUUID();
  const codeId = randomUUID();
  const bindingId = randomUUID();
  const now = new Date().toISOString();
  await pool.query(`INSERT INTO rooms (id, family_id, name) VALUES ($1, $2, '清理房间')`, [roomId, family.familyId]);
  await pool.query(
    `INSERT INTO cabinets (id, family_id, room_id, name, template, structure)
     VALUES ($1, $2, $3, '清理柜体', 'bookshelf', '{}'::jsonb)`,
    [cabinetId, family.familyId, roomId],
  );
  await pool.query(
    `INSERT INTO items (id, family_id, name, quantity, unit) VALUES ($1, $2, '清理物品', 1, '件')`,
    [itemId, family.familyId],
  );
  await pool.query(
    `INSERT INTO code_namespaces (id, family_id, prefix, next_item_serial)
     VALUES (gen_random_uuid(), $1, $2, 2)`,
    [family.familyId, prefix],
  );
  await pool.query(
    `INSERT INTO codes (id, family_id, namespace, type, serial, code, state)
     VALUES ($1, $2, $3, 1, 1, gw_label_format($3::char(4), 1::smallint, 1), 'active')`,
    [codeId, family.familyId, prefix],
  );
  await pool.query(
    `INSERT INTO code_bindings (id, family_id, code_id, entity_type, entity_id, entity_name_snapshot, bound_at)
     VALUES ($1, $2, $3, 'item', $4, '清理物品', $5)`,
    [bindingId, family.familyId, codeId, itemId, now],
  );
  await pool.query(
    `INSERT INTO label_templates (id, family_id, kind, name, spec, is_default, created_by)
     VALUES ($1, $2, 'item', '清理模板', '{}'::jsonb, false, $3)`,
    [templateId, family.familyId, family.userId],
  );
  await pool.query(
    `INSERT INTO label_prints (id, family_id, code_id, template_id, template_name_snapshot,
       template_snapshot, entity_type, entity_id, entity_name_snapshot, fields_snapshot,
       action, variant, width_dots, height_dots, render_key, renderer_version)
     VALUES (gen_random_uuid(), $1, $2, $3, '清理模板', '{}'::jsonb, 'item', $4, '清理物品',
             '{}'::jsonb, 'exported', 'png_1x', 320, 240, $5, 'label-renderer/1')`,
    [family.familyId, codeId, templateId, itemId, 'a'.repeat(64)],
  );
}

let pool: Pool;

beforeAll(async () => {
  pool = await prepareMigratedDatabase();
});

afterAll(async () => {
  await closeTestPool(pool);
});

describe('e2e 清理脚本运行断言（AC7）', () => {
  it('有完整标签域数据时按固定顺序真实清理，且不影响其它家庭', async () => {
    const target = await createFamilyFixture(pool);
    const other = await createFamilyFixture(pool);
    await pool.query(`UPDATE users SET login_id = $2 WHERE id = $1`, [target.userId, 'cleanup-target-run']);
    await seedLabelDomain(pool, target, '8100');
    await seedLabelDomain(pool, other, '8101');

    const result = await runCleanupScript('cleanup-target-run');
    expect(result.code, `${result.stdout}\n${result.stderr}`).toBe(0);
    const parsed = JSON.parse(result.stdout.trim()) as { found: boolean; familyId: string | null };
    expect(parsed).toMatchObject({ found: true, familyId: target.familyId });

    // 目标家庭全部码域/业务行清空；家庭与用户删除。
    expect(await countFamilyRows(pool, target.familyId)).toEqual(
      Object.fromEntries(FAMILY_SCOPED_TABLES.map((table) => [table, 0])),
    );
    const targetFamily = await pool.query('SELECT 1 FROM families WHERE id = $1', [target.familyId]);
    expect(targetFamily.rowCount).toBe(0);
    const targetUser = await pool.query('SELECT 1 FROM users WHERE id = $1', [target.userId]);
    expect(targetUser.rowCount).toBe(0);

    // 其它家庭数据完整保留（码域 1 套 + 业务行）。
    expect(await countFamilyRows(pool, other.familyId)).toEqual({
      label_prints: 1,
      code_bindings: 1,
      codes: 1,
      label_templates: 1,
      code_namespaces: 1,
      items: 1,
      cabinets: 1,
      rooms: 1,
    });
    const otherFamily = await pool.query('SELECT 1 FROM families WHERE id = $1', [other.familyId]);
    expect(otherFamily.rowCount).toBe(1);
  }, 60_000);

  it('目标账号不存在时 found=false 且不删除任何数据', async () => {
    const untouched = await createFamilyFixture(pool);
    await seedLabelDomain(pool, untouched, '8102');
    const before = await countFamilyRows(pool, untouched.familyId);
    const result = await runCleanupScript(`absent-${randomUUID()}`);
    expect(result.code, result.stderr).toBe(0);
    expect(JSON.parse(result.stdout.trim())).toMatchObject({ found: false });
    expect(await countFamilyRows(pool, untouched.familyId)).toEqual(before);
  }, 60_000);
});
