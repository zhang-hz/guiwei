/**
 * `ops labels-backfill` 安装态执行面集成测试（真实 PostgreSQL + 真实控制面归档清单）。
 *
 * 场景：用 `scripts/ci/release-control-plane.mjs` 的真实打包清单把 SQL 物化到「安装态」目录
 * `app/infra/prod/sql/repair/`（不走仓库回退），再按 `ops-labels-backfill.sh` 的同一事务/GUC/
 * 分批/解析契约执行：
 * 1. dry-run 只读、输出 9 列汇总（candidates/batch_size/.../remaining_candidates）；
 * 2. apply 以 `--batch-limit=2` 分批循环到 remaining=0（模拟脚本循环），写码/绑定/审计；
 * 3. 幂等复跑 0 行；审计 source 正确；
 * 4. 安装态 SQL 字节等于控制面清单 sha256（打包→安装路径→执行三方一致）。
 *
 * 权威：设计 §6.4/§6.5；安装态补码与清单校验：`docs/architecture/implementation/data-and-api.md`
 * §4.9、`docs/architecture/operations/control-plane-design.md` §3.1。
 */

import { execFile } from 'node:child_process';
import { cp, mkdtemp, readdir, readFile, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import type { Pool, PoolClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { closePool } from '../../src/db/pool';
import { MIGRATIONS_DIRECTORY, applyMigrations } from '../../src/migrations/runner';
import { createTestPool, resetPublicSchema, resolveTestDatabaseUrl } from '../support/test-database';

const execFileAsync = promisify(execFile);

/** 仓库根目录。 */
const REPO_ROOT = fileURLToPath(new URL('../../../../', import.meta.url));

/** 固定 UUID（合法 v4 形态）。 */
const IDS = {
  user: '00000000-0000-4000-8000-000000000001',
  family: '00000000-0000-4000-8000-0000000000a1',
  room: '00000000-0000-4000-8000-0000000000d1',
  cabinet: '00000000-0000-4000-8000-0000000000c2',
  itemOne: '00000000-0000-4000-8000-000000000101',
  itemTwo: '00000000-0000-4000-8000-000000000102',
  windowItem: '00000000-0000-4000-8000-000000000301',
  windowItemB: '00000000-0000-4000-8000-000000000302',
  windowItemC: '00000000-0000-4000-8000-000000000303',
} as const;

/** 安装态执行结果（9 列契约）。 */
interface InstalledBackfillSummary {
  readonly candidates: number;
  readonly batchSize: number;
  readonly codesCreated: number;
  readonly bindingsCreated: number;
  readonly auditsCreated: number;
  readonly namespacesUpdated: number;
  readonly missingNamespaces: number;
  readonly skippedNeedsCode: number;
  readonly remainingCandidates: number;
}

let pool: Pool;
let installedSql: string;
let installedBackfillPath: string;

beforeAll(async () => {
  pool = createTestPool();
});

afterAll(async () => {
  await closePool(pool);
});

/** 把控制面归档清单中的 SQL 物化到临时「安装根」；返回安装态补码 SQL 正文与路径。 */
async function materializeInstalledSql(): Promise<{ sql: string; path: string }> {
  // @ts-expect-error 构建脚本是无类型声明的 .mjs，测试以运行时导出契约为准
  const module = await import('../../../../scripts/ci/release-control-plane.mjs');
  const files = module.collectControlPlaneFiles(REPO_ROOT) as Array<{
    installPath: string;
    kind: string;
    sourcePath: string;
  }>;
  const sqlFiles = files.filter((file) => file.kind === 'sql');
  expect(sqlFiles).toHaveLength(16);
  const root = await mkdtemp(join(tmpdir(), 'guiwei-installed-cp-'));
  for (const file of sqlFiles) {
    const target = join(root, file.installPath);
    await cp(file.sourcePath, target, { recursive: false });
    void (await stat(target));
  }
  const path = join(root, 'app/infra/prod/sql/repair/backfill_label_codes.sql');
  return { sql: await readFile(path, 'utf8'), path };
}

/** 与 `ops-labels-backfill.sh` 等价的事务/GUC 执行：SET 与 SQL 在同一事务，失败整批回滚。 */
async function runInstalledBackfill(
  options: { readonly apply: boolean; readonly batchLimit: number; readonly source?: string },
): Promise<InstalledBackfillSummary> {
  const client: PoolClient = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(
      `SELECT set_config('guiwei.backfill_apply', $1, true),
              set_config('guiwei.backfill_source', $2, true),
              set_config('guiwei.backfill_batch_limit', $3, true)`,
      [options.apply ? 'true' : 'false', options.source ?? 'deploy_backfill', String(options.batchLimit)],
    );
    const result = await client.query(installedSql);
    await client.query('COMMIT');
    const row = (Array.isArray(result) ? result.at(-1)?.rows[0] : result.rows[0]) as
      | Record<string, string | number>
      | undefined;
    if (!row) throw new Error('安装态补码 SQL 未返回汇总行');
    return {
      candidates: Number(row['candidates']),
      batchSize: Number(row['batch_size']),
      codesCreated: Number(row['codes_created']),
      bindingsCreated: Number(row['bindings_created']),
      auditsCreated: Number(row['audits_created']),
      namespacesUpdated: Number(row['namespaces_updated']),
      missingNamespaces: Number(row['missing_namespaces']),
      skippedNeedsCode: Number(row['skipped_needs_code']),
      remainingCandidates: Number(row['remaining_candidates']),
    };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

/** 拷贝 0001–0027 迁移到临时目录（两段式迁移，制造旧码家庭）。 */
async function preparePreLabelDirectory(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'guiwei-installed-two-phase-'));
  const names = (await readdir(MIGRATIONS_DIRECTORY))
    .filter((name) => /^\d{4}_[a-z0-9_]+\.sql$/u.test(name))
    .sort();
  for (const name of names) {
    if (name === '0011_search_embedding.sql') continue;
    if (name < '0028') await cp(join(MIGRATIONS_DIRECTORY, name), join(directory, name));
  }
  return directory;
}

describe('ops labels-backfill 安装态执行面', () => {
  it('安装态 SQL：dry-run 只读、分批 apply 到 0、幂等、审计与清单 sha256 一致', async () => {
    const installed = await materializeInstalledSql();
    installedSql = installed.sql;
    installedBackfillPath = installed.path;
    // 安装态字节必须等于控制面清单记录（打包→安装→执行同源）。
    // @ts-expect-error 无类型 .mjs 模块
    const module = await import('../../../../scripts/ci/release-control-plane.mjs');
    const files = module.collectControlPlaneFiles(REPO_ROOT) as Array<{
      installPath: string;
      kind: string;
      sourcePath: string;
    }>;
    const { manifest } = module.buildControlPlaneManifest({
      releaseId: 'local-installed-test',
      commit: 'a'.repeat(40),
      files,
    });
    const entry = manifest.files.find(
      (item: { path: string }) => item.path === 'app/infra/prod/sql/repair/backfill_label_codes.sql',
    );
    expect(entry).toBeTruthy();
    const installedBytes = await readFile(installedBackfillPath);
    const { createHash } = await import('node:crypto');
    expect(createHash('sha256').update(installedBytes).digest('hex')).toBe(entry.sha256);

    // 两段式：0001–0027 + 旧实体 → 0028 回填（旧码家庭 counters=3/2）。
    await resetPublicSchema(pool);
    const directory = await preparePreLabelDirectory();
    await applyMigrations(pool, { embeddingEnabled: false, directory });
    await pool.query(
      `INSERT INTO users (id, login_id, display_name) VALUES ($1, 'installed-owner', '安装态用户')`,
      [IDS.user],
    );
    await pool.query(
      `INSERT INTO families (id, name, owner_user_id, created_at)
       VALUES ($1, '安装态家庭', $2, '2026-01-01T00:00:00Z')`,
      [IDS.family, IDS.user],
    );
    await pool.query(`INSERT INTO rooms (id, family_id, name) VALUES ($1, $2, '房间')`, [
      IDS.room,
      IDS.family,
    ]);
    await pool.query(
      `INSERT INTO cabinets (id, family_id, room_id, name, template, structure)
       VALUES ($1, $2, $3, '柜体', 'bookshelf', '{}'::jsonb)`,
      [IDS.cabinet, IDS.family, IDS.room],
    );
    await pool.query(
      `INSERT INTO items (id, family_id, name, quantity, unit, created_at)
       VALUES ($1, $3, '旧物品一', 1, '件', '2026-02-01T00:00:00Z'),
              ($2, $3, '旧物品二', 1, '件', '2026-02-02T00:00:00Z')`,
      [IDS.itemOne, IDS.itemTwo, IDS.family],
    );
    await cp(join(MIGRATIONS_DIRECTORY, '0028_codes_labels.sql'), join(directory, '0028_codes_labels.sql'));
    await applyMigrations(pool, { embeddingEnabled: false, directory });
    // 模拟切换窗口旧镜像创建 3 个无绑定历史实体（含软删）。
    await pool.query(
      `INSERT INTO items (id, family_id, name, quantity, unit, created_at)
       VALUES ($1, $2, '窗口甲', 1, '件', '2026-03-01T00:00:00Z'),
              ($3, $2, '窗口乙', 1, '件', '2026-03-02T00:00:00Z'),
              ($4, $2, '窗口丙', 1, '件', '2026-03-03T00:00:00Z')`,
      [IDS.windowItem, IDS.family, IDS.windowItemB, IDS.windowItemC],
    );
    await pool.query('UPDATE items SET deleted_at = now() WHERE id = $1', [IDS.windowItem]);
    await pool.query(
      `INSERT INTO item_search_index (item_id, family_id, name, search_text, tsv, item_version)
       SELECT i.id, i.family_id, i.name, i.name, to_tsvector('simple', i.name), i.version
         FROM items i WHERE i.deleted_at IS NULL
           AND NOT EXISTS (SELECT 1 FROM item_search_index s WHERE s.item_id = i.id)`,
    );
    const before = await pool.query<{ codes: string; audits: string }>(
      `SELECT (SELECT count(*) FROM codes)::text AS codes,
              (SELECT count(*) FROM audit_logs WHERE action = 'codes.issue')::text AS audits`,
    );
    expect(before.rows[0]).toEqual({ codes: '2', audits: '0' });

    // 1. dry-run（安装态 SQL）：候选 3、零写入。
    const dryRun = await runInstalledBackfill({ apply: false, batchLimit: 2 });
    expect(dryRun).toEqual({
      candidates: 3,
      batchSize: 2,
      codesCreated: 0,
      bindingsCreated: 0,
      auditsCreated: 0,
      namespacesUpdated: 0,
      missingNamespaces: 0,
      skippedNeedsCode: 0,
      remainingCandidates: 1,
    });
    expect((await pool.query('SELECT count(*)::int AS n FROM codes')).rows[0]).toEqual({ n: 2 });

    // 2. apply：按 ops 脚本循环（remaining_candidates>0 继续），每批 2 个候选。
    let batches = 0;
    let created = 0;
    let remaining = dryRun.remainingCandidates;
    let candidates = dryRun.candidates;
    while (true) {
      const batch = await runInstalledBackfill({ apply: true, batchLimit: 2 });
      batches += 1;
      created += batch.codesCreated;
      remaining = batch.remainingCandidates;
      candidates = batch.candidates;
      if (batch.batchSize === 0 || remaining === 0) break;
      expect(batches).toBeLessThan(10);
    }
    expect({ batches, created, remaining, candidates }).toEqual({
      batches: 2,
      created: 3,
      remaining: 0,
      candidates: 1,
    });
    const counters = await pool.query<{ next_item_serial: number }>(
      'SELECT next_item_serial FROM code_namespaces WHERE family_id = $1',
      [IDS.family],
    );
    expect(counters.rows[0]).toMatchObject({ next_item_serial: 6 });
    expect(
      (await pool.query<{ n: string }>("SELECT count(*)::text AS n FROM audit_logs WHERE action='codes.issue'")).rows[0],
    ).toEqual({ n: '3' });

    // 3. 幂等复跑（dry-run 与 apply 均 0 行）。
    const rerunDry = await runInstalledBackfill({ apply: false, batchLimit: 2 });
    expect(rerunDry).toMatchObject({ candidates: 0, batchSize: 0, remainingCandidates: 0 });
    const rerunApply = await runInstalledBackfill({ apply: true, batchLimit: 2 });
    expect(rerunApply).toMatchObject({ codesCreated: 0, bindingsCreated: 0, remainingCandidates: 0 });

    // 4. 推进到当前迁移版本（系统模板名称/尺寸满足当前 reconcile 口径）后，reconcile 全 0。
    const remainingMigrations = (await readdir(MIGRATIONS_DIRECTORY))
      .filter((name) => /^\d{4}_[a-z0-9_]+\.sql$/u.test(name) && name > '0028')
      .sort();
    for (const name of remainingMigrations) {
      await cp(join(MIGRATIONS_DIRECTORY, name), join(directory, name));
    }
    await applyMigrations(pool, { embeddingEnabled: false, directory });
    await expect(
      execFileAsync(process.execPath, ['scripts/db/reconcile.mjs'], {
        cwd: REPO_ROOT,
        env: { ...process.env, DATABASE_URL: resolveTestDatabaseUrl() },
      }),
    ).resolves.toBeTruthy();
  }, 240_000);
});
