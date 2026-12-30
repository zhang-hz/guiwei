/**
 * 对账兼容与有界数据清理的集成测试（真实 PostgreSQL）。
 *
 * 覆盖：
 * 1. 旧备份 schema（≤0025）执行 01–06 不因 0026 新表（admin_import_uploads）SQL 失败，
 *    且 01 的 import_upload 检查按 0 处理（恢复演练对旧备份只跳过不支持的组，不结构失败）；
 * 2. 04 lifecycle 的参考时间：同一批过期行在「活库 now」下判为漂移，在「备份快照时刻」下不判；
 * 3. `deleteExpiredLifecycleBatch` 真实删除过期行（按批/宽限）、复跑幂等、清理后 04 为 0。
 *
 * 权威：`docs/architecture/backend/database-invariants.md` I4（旧备份兼容、参考时刻与
 * 生命周期清理见 §1/I4/I7）；恢复/演练对账：`docs/architecture/operations/backup-restore.md` §3.2。
 */

import { cp, mkdtemp, readdir, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { closePool } from '../../src/db/pool';
import { MIGRATIONS_DIRECTORY, applyMigrations } from '../../src/migrations/runner';
import { deleteExpiredLifecycleBatch } from '../../src/ops/lifecycle-retention';
import { createTestPool, resetPublicSchema } from '../support/test-database';

/** 仓库根目录。 */
const REPO_ROOT = fileURLToPath(new URL('../../../../', import.meta.url));

/** 旧备份兼容测试使用的 schema 上限（0025 为 0.8.4 末版本）。 */
const LEGACY_MAX_VERSION = '0025';

/** 01–06 一般域对账文件（07 组要求 0028+，由执行器按版本跳过）。 */
const GENERAL_RECONCILE_FILES = [
  '01_references.sql',
  '02_state.sql',
  '03_derived.sql',
  '04_lifecycle.sql',
  '05_unique.sql',
  '06_values.sql',
] as const;

let pool: Pool;

beforeAll(async () => {
  pool = createTestPool();
});

afterAll(async () => {
  await closePool(pool);
});

/** 读取一个 repair SQL 文件。 */
async function readRepair(name: string): Promise<string> {
  return readFile(join(REPO_ROOT, 'scripts/db/repair', name), 'utf8');
}

/** 按 `ops db-repair` 的契约执行一个 repair SQL；返回 `check/pending/deleted` 行。 */
async function runRepair(
  name: string,
  options: { readonly apply: boolean },
): Promise<Array<{ check: string; pending: number; deleted: number }>> {
  const sql = await readRepair(name);
  await pool.query('BEGIN');
  try {
    await pool.query(
      `SELECT set_config('guiwei.repair_apply', $1, true),
              set_config('guiwei.repair_source', 'integration_test', true),
              set_config('guiwei.repair_batch_limit', '5000', true)`,
      [options.apply ? 'true' : 'false'],
    );
    const result = await pool.query<{ check: string; pending: string; deleted: string }>(sql);
    await pool.query('COMMIT');
    return result.rows.map((row) => ({
      check: row.check,
      pending: Number(row.pending),
      deleted: Number(row.deleted),
    }));
  } catch (error) {
    await pool.query('ROLLBACK').catch(() => undefined);
    throw error;
  }
}

/** 读取一个 reconcile SQL 文件。 */
async function readReconcile(name: string): Promise<string> {
  return readFile(join(REPO_ROOT, 'scripts/db/reconcile', name), 'utf8');
}

/** 拷贝 0001–0025 迁移到临时目录（模拟旧备份可恢复的 schema）。 */
async function prepareLegacyDirectory(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'guiwei-reconcile-legacy-'));
  const names = (await readdir(MIGRATIONS_DIRECTORY))
    .filter((name) => /^\d{4}_[a-z0-9_]+\.sql$/u.test(name))
    .sort();
  for (const name of names) {
    const version = name.slice(0, 4);
    if (version === '0011') continue;
    if (version > LEGACY_MAX_VERSION) break;
    await cp(join(MIGRATIONS_DIRECTORY, name), join(directory, name));
  }
  return directory;
}

/** 执行一个 reconcile SQL 并返回 `{check, n}` 行。 */
async function runReconcile(name: string): Promise<Array<{ check: string; n: number }>> {
  const result = await pool.query<{ check: string; n: string }>(await readReconcile(name));
  return result.rows.map((row) => ({ check: row.check, n: Number(row.n) }));
}

describe('对账兼容与有界数据清理', () => {
  it('≤0025 备份 schema 下 01–06 可执行且 0 违规（0026 新表按运行期门控跳过）', async () => {
    await resetPublicSchema(pool);
    const directory = await prepareLegacyDirectory();
    await applyMigrations(pool, { embeddingEnabled: false, directory });
    for (const name of GENERAL_RECONCILE_FILES) {
      await expect(runReconcile(name)).resolves.toEqual([]);
    }
    // 0026 才存在的表此时不存在：01 的 import_upload 检查必须按 0 处理而不是 SQL 失败。
    const probe = await pool.query("SELECT to_regclass('public.admin_import_uploads') IS NULL AS absent");
    expect(probe.rows[0]).toEqual({ absent: true });
  }, 60_000);

  it('04 lifecycle 按快照参考时间评估：活库 now 报错、备份时刻不报', async () => {
    await resetPublicSchema(pool);
    await applyMigrations(pool, { embeddingEnabled: false });
    await pool.query(
      `INSERT INTO users (id, login_id, display_name) VALUES ($1, 'lifecycle-owner', '会话用户')`,
      ['00000000-0000-4000-8000-000000000001'],
    );
    // expires_at 早于 now-2 天：超过 1 天宽限 → 活库 04 报告；但若基准是快照时刻（now-10 天），
    // 该会话在快照时尚未到期（也不超过宽限），不应判为漂移。
    await pool.query(
      `INSERT INTO sessions (id, user_id, token_hash, expires_at)
       VALUES (gen_random_uuid(), $1, decode(repeat('aa',32),'hex'), now() - interval '2 days')`,
      ['00000000-0000-4000-8000-000000000001'],
    );
    expect(await runReconcile('04_lifecycle.sql')).toEqual([{ check: 'sessions.expired', n: 1 }]);
    const snapshotAt = (
      await pool.query<{ at: string }>("SELECT to_char(now() - interval '10 days', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"') AS at")
    ).rows[0]!.at;
    await pool.query(`SET guiwei.reconcile_reference_time = '${snapshotAt}'`);
    expect(await runReconcile('04_lifecycle.sql')).toEqual([]);
    await pool.query("SET guiwei.reconcile_reference_time = ''");
    expect(await runReconcile('04_lifecycle.sql')).toEqual([{ check: 'sessions.expired', n: 1 }]);
  }, 60_000);

  it('ops db-repair 两个 repair SQL：dry-run 只读、apply 修复既有漂移、幂等、reconcile 归零', async () => {
    await resetPublicSchema(pool);
    await applyMigrations(pool, { embeddingEnabled: false });
    await pool.query(
      `INSERT INTO users (id, login_id, display_name) VALUES ($1, 'repair-owner', '修复用户')`,
      ['00000000-0000-4000-8000-000000000001'],
    );
    await pool.query(
      `INSERT INTO families (id, name, owner_user_id) VALUES ($1, '修复家庭', $2)`,
      ['00000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-000000000001'],
    );
    await pool.query(
      `INSERT INTO files (id, family_id, storage_key, sha256, mime, size_bytes, kind, state)
       VALUES ($1, $2, 'repair-k1', decode(repeat('ab',32),'hex'), 'image/png', 10, 'item_photo', 'committed')`,
      ['00000000-0000-4000-8000-0000000000f1', '00000000-0000-4000-8000-0000000000a1'],
    );
    // 漂移 1：悬空 file_refs（owner 不存在）。
    await pool.query(
      `INSERT INTO file_refs (file_id, owner_type, owner_id)
       VALUES ($1, 'item', '00000000-0000-4000-8000-0000000009ff')`,
      ['00000000-0000-4000-8000-0000000000f1'],
    );
    // 漂移 3：超期有界数据（会话/挑战/缓存）。
    await pool.query(
      `INSERT INTO sessions (id, user_id, token_hash, expires_at)
       VALUES (gen_random_uuid(), $1, decode(repeat('01',32),'hex'), now() - interval '2 days')`,
      ['00000000-0000-4000-8000-000000000001'],
    );
    await pool.query(
      `INSERT INTO ai_cache (id, capability, cache_key, request_hash, response, expires_at)
       VALUES (gen_random_uuid(), 'find.answer', 'k', decode(repeat('03',32),'hex'), '{}'::jsonb,
               now() - interval '2 hours')`,
    );
    // 漂移 4：终态邀请过期超过 30 天保留期（`lifecycle-expired` 的 invitations 口径）。
    await pool.query(
      `INSERT INTO invitations (id, family_id, token_hash, token_prefix, role, created_by, expires_at)
       VALUES (gen_random_uuid(), '00000000-0000-4000-8000-0000000000a1',
               decode(repeat('07',32),'hex'), 'overdue', 'viewer',
               '00000000-0000-4000-8000-000000000001', now() - interval '31 days')`,
    );
    // 漂移 5：保留期历史数据（通知/审计/移动/流水/已归还借还/AI 用量/purged 文件行）。
    // 每条 check 各 1 条超期 + 1 条未到期；未到期与未归还记录必须保留。
    await pool.query(
      `INSERT INTO items (id, family_id, name) VALUES
         ('00000000-0000-4000-8000-0000000000e1', '00000000-0000-4000-8000-0000000000a1', '修复物品')`,
    );
    await pool.query(
      `INSERT INTO item_inventory (id, family_id, item_id, total, remaining, unit)
       VALUES ('00000000-0000-4000-8000-0000000000e2', '00000000-0000-4000-8000-0000000000a1',
               '00000000-0000-4000-8000-0000000000e1', 10, 10, '件')`,
    );
    // 物品需有检索索引行，否则 03 的 search_index 检查会额外报漂移（本用例只验证修复脚本）。
    await pool.query(
      `INSERT INTO item_search_index
         (item_id, family_id, name, item_version, index_version, search_text, tsv)
       VALUES ('00000000-0000-4000-8000-0000000000e1', '00000000-0000-4000-8000-0000000000a1',
               '修复物品', 1, 1, '修复物品', to_tsvector('simple', '修复物品'))`,
    );
    await pool.query(
      `INSERT INTO notifications (id, family_id, member_id, kind, title, state, dedupe_key, created_at, read_at)
       VALUES (gen_random_uuid(), '00000000-0000-4000-8000-0000000000a1', NULL, 'system', '超期已读',
               'read', 'repair-read-overdue', now() - interval '100 days', now() - interval '100 days'),
              (gen_random_uuid(), '00000000-0000-4000-8000-0000000000a1', NULL, 'system', '超期未读',
               'unread', 'repair-unread-overdue', now() - interval '200 days', NULL),
              (gen_random_uuid(), '00000000-0000-4000-8000-0000000000a1', NULL, 'system', '未到期未读',
               'unread', 'repair-unread-recent', now() - interval '30 days', NULL)`,
    );
    await pool.query(
      `INSERT INTO audit_logs (id, action, result, summary, created_at)
       VALUES (gen_random_uuid(), 'test.repair', 'success', '{}'::jsonb, now() - interval '400 days'),
              (gen_random_uuid(), 'test.repair', 'success', '{}'::jsonb, now() - interval '30 days')`,
    );
    await pool.query(
      `INSERT INTO item_moves (id, family_id, item_id, from_state, to_state, reason, created_at)
       VALUES (gen_random_uuid(), '00000000-0000-4000-8000-0000000000a1',
               '00000000-0000-4000-8000-0000000000e1', '{}'::jsonb, '{}'::jsonb, 'move',
               now() - interval '400 days'),
              (gen_random_uuid(), '00000000-0000-4000-8000-0000000000a1',
               '00000000-0000-4000-8000-0000000000e1', '{}'::jsonb, '{}'::jsonb, 'move',
               now() - interval '30 days')`,
    );
    await pool.query(
      `INSERT INTO stock_logs (id, family_id, item_id, inventory_id, action, amount, request_id, created_at)
       VALUES (gen_random_uuid(), '00000000-0000-4000-8000-0000000000a1',
               '00000000-0000-4000-8000-0000000000e1', '00000000-0000-4000-8000-0000000000e2',
               'in', 1, 'repair-stock-overdue', now() - interval '400 days'),
              (gen_random_uuid(), '00000000-0000-4000-8000-0000000000a1',
               '00000000-0000-4000-8000-0000000000e1', '00000000-0000-4000-8000-0000000000e2',
               'in', 1, 'repair-stock-recent', now() - interval '30 days')`,
    );
    await pool.query(
      `INSERT INTO borrow_records (id, family_id, item_id, borrower_name, quantity, out_at, returned_at)
       VALUES (gen_random_uuid(), '00000000-0000-4000-8000-0000000000a1',
               '00000000-0000-4000-8000-0000000000e1', '借出人', 1,
               now() - interval '400 days', now() - interval '390 days'),
              (gen_random_uuid(), '00000000-0000-4000-8000-0000000000a1',
               '00000000-0000-4000-8000-0000000000e1', '借出人', 1,
               now() - interval '500 days', NULL)`,
    );
    await pool.query(
      `INSERT INTO ai_usage (id, family_id, kind, provider, model, call_version, status, created_at)
       VALUES (gen_random_uuid(), '00000000-0000-4000-8000-0000000000a1', 'add_item', 'test', 'test', 'v1',
               'ok', now() - interval '400 days'),
              (gen_random_uuid(), '00000000-0000-4000-8000-0000000000a1', 'add_item', 'test', 'test', 'v1',
               'ok', now() - interval '30 days')`,
    );
    await pool.query(
      `INSERT INTO files (id, family_id, storage_key, sha256, mime, size_bytes, kind, state, meta, deleted_at)
       VALUES (gen_random_uuid(), '00000000-0000-4000-8000-0000000000a1', 'repair-purged-overdue',
               decode(repeat('ee', 32), 'hex'), 'image/png', 10, 'item_photo', 'deleted',
               '{"purged":true}'::jsonb, now() - interval '100 days'),
              (gen_random_uuid(), '00000000-0000-4000-8000-0000000000a1', 'repair-purged-recent',
               decode(repeat('ef', 32), 'hex'), 'image/png', 10, 'item_photo', 'deleted',
               '{"purged":true}'::jsonb, now() - interval '30 days')`,
    );
    await pool.query(
      `INSERT INTO account_recovery_grants (id, user_id, token_hash, issued_by, reason, expires_at)
       VALUES (gen_random_uuid(), '00000000-0000-4000-8000-000000000001', decode(repeat('f1', 32), 'hex'),
               'ops', 'repair-overdue', now() - interval '40 days'),
              (gen_random_uuid(), '00000000-0000-4000-8000-000000000001', decode(repeat('f2', 32), 'hex'),
               'ops', 'repair-recent', now() - interval '10 days')`,
    );
    await pool.query(
      `INSERT INTO clay_models (id, scope, family_id, name, category, default_dims_cm)
       VALUES ('00000000-0000-4000-8000-0000000000e3', 'family',
               '00000000-0000-4000-8000-0000000000a1', '修复模型', '收纳', '[20,20,20]'::jsonb)`,
    );
    await pool.query(
      `INSERT INTO clay_render_tasks
         (id, family_id, model_id, revision, purpose, kind, ir_hash, view_set_version, views,
          state, completed_at, created_at, updated_at)
       VALUES (gen_random_uuid(), '00000000-0000-4000-8000-0000000000a1',
               '00000000-0000-4000-8000-0000000000e3', NULL, 'model_render', 'final-five',
               repeat('a', 64), 'views-v1', '[]'::jsonb, 'validated',
               now() - interval '40 days', now() - interval '41 days', now() - interval '41 days')`,
    );
    await pool.query(
      `INSERT INTO clay_render_clients
         (id, family_id, user_id, client_key, renderer_version, platform, max_concurrent,
          state, capabilities, last_heartbeat_at, expires_at, lease_expires_at, created_at, updated_at)
       VALUES (gen_random_uuid(), '00000000-0000-4000-8000-0000000000a1',
               '00000000-0000-4000-8000-000000000001', 'repair-client-offline', 'renderer/1', 'web',
               1, 'offline', '{}'::jsonb, now() - interval '10 days',
               now() - interval '10 days', now() - interval '10 days',
               now() - interval '10 days', now() - interval '10 days')`,
    );
    // 修复前 reconcile 能报出漂移（01/03/04）。
    expect(await runReconcile('01_references.sql')).toEqual([{ check: 'file_refs.item_orphan', n: 1 }]);
    expect(await runReconcile('03_derived.sql')).toEqual([]);
    expect((await runReconcile('04_lifecycle.sql')).map((row) => row.check)).toContain('sessions.expired');

    // dry-run：报告 pending、deleted=0，不写库。
    expect(await runRepair('repair_file_refs_orphans.sql', { apply: false })).toEqual([
      { check: 'file_refs.item_orphan', pending: 1, deleted: 0 },
    ]);
    const expiredDryRun = await runRepair('repair_expired_rows.sql', { apply: false });
    expect(expiredDryRun.map((row) => row.check)).toContain('sessions.expired');
    // dry-run 只读报告 invitations.expired pending 数，不写库。
    expect(expiredDryRun.find((row) => row.check === 'invitations.expired')).toEqual({
      check: 'invitations.expired',
      pending: 1,
      deleted: 0,
    });
    // 保留期历史/通知/审计/渲染/恢复授权：dry-run 报告 pending 且 deleted=0（只读不删）。
    const expectedDryRunPending: Readonly<Record<string, number>> = {
      'account_recovery_grants.expired': 1,
      'notifications.overdue': 2,
      'audit_logs.overdue': 1,
      'item_moves.overdue': 1,
      'stock_logs.overdue': 1,
      'borrow_records.returned_overdue': 1,
      'ai_usage.overdue': 1,
      'files.purged_overdue': 1,
      'clay_render_tasks.terminal_overdue': 1,
      'clay_render_clients.offline_overdue': 1,
    };
    for (const [check, pending] of Object.entries(expectedDryRunPending)) {
      expect(expiredDryRun.find((row) => row.check === check), check).toEqual({
        check,
        pending,
        deleted: 0,
      });
    }
    // dry-run 后超期行仍在（只读）。
    expect(
      (await pool.query("SELECT count(*)::int AS n FROM notifications WHERE dedupe_key = 'repair-unread-overdue'"))
        .rows[0]!.n,
    ).toBe(1);

    // apply：各自删除/修正，写 ops.data_repair 审计。
    expect(await runRepair('repair_file_refs_orphans.sql', { apply: true })).toEqual([
      { check: 'file_refs.item_orphan', pending: 1, deleted: 1 },
    ]);
    const expiredApplied = await runRepair('repair_expired_rows.sql', { apply: true });
    expect(expiredApplied.find((row) => row.check === 'sessions.expired')?.deleted).toBe(1);
    expect(expiredApplied.find((row) => row.check === 'ai_cache.expired')?.deleted).toBe(1);
    // apply 删除过期邀请并在审计摘要累计计数。
    expect(expiredApplied.find((row) => row.check === 'invitations.expired')?.deleted).toBe(1);
    // apply 删除各保留期目标超期行；未到期/未归还行保留。
    for (const [check, deleted] of Object.entries(expectedDryRunPending)) {
      expect(expiredApplied.find((row) => row.check === check)?.deleted, check).toBe(deleted);
    }
    const kept = await pool.query<{
      unread_recent: string;
      active_borrow: string;
      purged_recent: string;
      grant_recent: string;
    }>(
      `SELECT
         (SELECT count(*)::text FROM notifications WHERE dedupe_key = 'repair-unread-recent') AS unread_recent,
         (SELECT count(*)::text FROM borrow_records WHERE returned_at IS NULL) AS active_borrow,
         (SELECT count(*)::text FROM files WHERE storage_key = 'repair-purged-recent') AS purged_recent,
         (SELECT count(*)::text FROM account_recovery_grants WHERE reason = 'repair-recent') AS grant_recent`,
    );
    expect(kept.rows[0]).toEqual({
      unread_recent: '1',
      active_borrow: '1',
      purged_recent: '1',
      grant_recent: '1',
    });

    // 幂等：复跑全部 deleted=0、pending=0。
    for (const name of ['repair_file_refs_orphans.sql', 'repair_expired_rows.sql']) {
      const rows = await runRepair(name, { apply: true });
      expect(rows.every((row) => row.pending === 0 && row.deleted === 0)).toBe(true);
    }
    const audits = await pool.query<{ n: string }>(
      `SELECT count(*)::text AS n FROM audit_logs WHERE action = 'ops.data_repair'`,
    );
    expect(Number(audits.rows[0]!.n)).toBeGreaterThanOrEqual(2);
    // 修复后 reconcile 01/03/04 归零。
    expect(await runReconcile('01_references.sql')).toEqual([]);
    expect(await runReconcile('03_derived.sql')).toEqual([]);
    expect(await runReconcile('04_lifecycle.sql')).toEqual([]);
  }, 60_000);

  it('deleteExpiredLifecycleBatch 按宽限分批删除，复跑幂等，清理后 04 为 0', async () => {
    await resetPublicSchema(pool);
    await applyMigrations(pool, { embeddingEnabled: false });
    await pool.query(
      `INSERT INTO users (id, login_id, display_name) VALUES ($1, 'lifecycle-owner2', '会话用户')
       ON CONFLICT (id) DO NOTHING`,
      ['00000000-0000-4000-8000-000000000001'],
    );
    await pool.query(
      `INSERT INTO families (id, name, owner_user_id) VALUES ($1, '会话家庭', $2)`,
      ['00000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-000000000001'],
    );
    // 4 条过期会话（now-2 天）+ 1 条未过期会话；挑战/上传/缓存各 1 条过期。
    await pool.query(
      `INSERT INTO sessions (id, user_id, token_hash, expires_at)
       SELECT gen_random_uuid(), '00000000-0000-4000-8000-000000000001',
              decode(lpad(to_hex(n), 64, '0'), 'hex'), now() - interval '2 days'
         FROM generate_series(1, 4) AS n`,
    );
    await pool.query(
      `INSERT INTO sessions (id, user_id, token_hash, expires_at)
       VALUES (gen_random_uuid(), '00000000-0000-4000-8000-000000000001',
               decode(repeat('ff',32),'hex'), now() + interval '1 day')`,
    );
    await pool.query(
      `INSERT INTO auth_challenges (id, challenge_hash, purpose, expires_at)
       VALUES (gen_random_uuid(), decode(repeat('02',32),'hex'), 'login', now() - interval '2 days')`,
    );
    await pool.query(
      `INSERT INTO upload_sessions (id, family_id, user_id, kind, declared_mime, declared_size, expires_at)
       VALUES (gen_random_uuid(), '00000000-0000-4000-8000-0000000000a1',
               '00000000-0000-4000-8000-000000000001', 'avatar', 'image/png', 10,
               now() - interval '2 days')`,
    );
    await pool.query(
      `INSERT INTO catalog_lookup_cache (barcode, source, payload, expires_at)
       VALUES ('6900000000001', 'test', '{}'::jsonb, now() - interval '2 hours')`,
    );
    await pool.query(
      `INSERT INTO ai_cache (id, capability, cache_key, request_hash, response, expires_at)
       VALUES (gen_random_uuid(), 'find.answer', 'k', decode(repeat('03',32),'hex'),
               '{}'::jsonb, now() - interval '2 hours')`,
    );
    const now = new Date();
    // 单批上限 3：会话 4 条需要两批（3 + 1）。
    expect(await deleteExpiredLifecycleBatch(pool, 'sessions', now, 3)).toBe(3);
    expect(await deleteExpiredLifecycleBatch(pool, 'sessions', now, 3)).toBe(1);
    expect(await deleteExpiredLifecycleBatch(pool, 'sessions', now, 3)).toBe(0);
    expect(await deleteExpiredLifecycleBatch(pool, 'auth_challenges', now, 3)).toBe(1);
    expect(await deleteExpiredLifecycleBatch(pool, 'upload_sessions', now, 3)).toBe(1);
    expect(await deleteExpiredLifecycleBatch(pool, 'catalog_lookup_cache', now, 3)).toBe(1);
    expect(await deleteExpiredLifecycleBatch(pool, 'ai_cache', now, 3)).toBe(1);

    // 邀请终态保留 30 天：过期 31 天前的行被删除；pending 未过期与「撤销但未到期」的行保留。
    await pool.query(
      `INSERT INTO invitations (id, family_id, token_hash, token_prefix, role, created_by, expires_at, revoked_at)
       VALUES (gen_random_uuid(), '00000000-0000-4000-8000-0000000000a1',
               decode(repeat('04',32),'hex'), 'expired31', 'viewer',
               '00000000-0000-4000-8000-000000000001', now() - interval '31 days', NULL),
              (gen_random_uuid(), '00000000-0000-4000-8000-0000000000a1',
               decode(repeat('05',32),'hex'), 'pending', 'viewer',
               '00000000-0000-4000-8000-000000000001', now() + interval '2 days', NULL),
              (gen_random_uuid(), '00000000-0000-4000-8000-0000000000a1',
               decode(repeat('06',32),'hex'), 'revoked', 'viewer',
               '00000000-0000-4000-8000-000000000001', now() + interval '2 days', now() - interval '1 day')`,
    );
    expect(await deleteExpiredLifecycleBatch(pool, 'invitations', now, 3)).toBe(1);
    // 幂等复跑：已删除的行不再满足条件。
    expect(await deleteExpiredLifecycleBatch(pool, 'invitations', now, 3)).toBe(0);
    const remainingInvitations = await pool.query<{ token_prefix: string }>(
      'SELECT token_prefix FROM invitations ORDER BY token_prefix',
    );
    expect(remainingInvitations.rows.map((row) => row.token_prefix)).toEqual(['pending', 'revoked']);

    // 未过期会话保留；04 复核 0 差异（含 invitations.expired = 0）。
    const remaining = await pool.query<{ n: string }>('SELECT count(*)::text AS n FROM sessions');
    expect(Number(remaining.rows[0]!.n)).toBe(1);
    expect(await runReconcile('04_lifecycle.sql')).toEqual([]);
  }, 60_000);
});
