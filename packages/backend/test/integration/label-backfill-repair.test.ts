/**
 * 补码执行面（`scripts/db/repair/backfill_label_codes.sql` + `ops labels-backfill`）集成测试。
 *
 * 场景：迁移 0028 回填时家庭已有码（旧码家庭，serial 从 1 起、计数器已推进），部署/回滚窗口又
 * 产生无码实体。补码 SQL 必须从命名空间计数器继续分配 serial，不能从 1 重排触发
 * `uq_codes_code` / `uq_codes_ns_type_serial` 唯一冲突；缺命名空间必须 fail-closed。
 *
 * 覆盖：
 * 1. dry-run 只读、候选数正确、不写码/绑定/审计/计数器；
 * 2. apply 成功：旧码家庭窗口实体（含回收站软删行）分配到既有序列之后、计数器只增、审计 source；
 * 3. 幂等复跑 0 行；
 * 4. 回滚窗口来源 `rollback_backfill` 同口径；
 * 5. 缺 `code_namespaces` 行时 apply 拒绝且整体回滚、dry-run 报告 missing_namespaces；
 * 6. reconcile 13 个只读检查文件全 0（补码后无码实体清零）；
 * 7. 合法状态不误报/不自动补码：最近码 retired、「标签已转出」的转移源实体只在
 *    `skipped_needs_code` 计数，既不进候选也不触发 07c；真正窗口无码实体仍报并补齐；
 * 8. 分批：`guiwei.backfill_batch_limit` 限制单批候选数，remaining_candidates 递减到 0，幂等复跑 0。
 *
 * 权威：设计 §6.4（执行面）、§6.5（补码 SOP）、§5.8（审计）、AC4/AC17；
 * 补码修复契约：`docs/architecture/implementation/data-and-api.md` §4.9（序列续号、
 * 批量与 fail-closed）、`docs/architecture/backend/database-invariants.md` I7（07c 覆盖口径）。
 */

import { execFile } from 'node:child_process';
import { cp, mkdtemp, readdir, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import type { Pool, PoolClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { closePool } from '../../src/db/pool';
import { MIGRATIONS_DIRECTORY, applyMigrations } from '../../src/migrations/runner';
import {
  createTestPool,
  resetPublicSchema,
  resolveTestDatabaseUrl,
} from '../support/test-database';

const execFileAsync = promisify(execFile);

/** 仓库根目录：本文件位于 `<repo>/packages/backend/test/integration/`。 */
const REPO_ROOT = fileURLToPath(new URL('../../../../', import.meta.url));

/** 补码 SQL 路径（ops 在安装态缺失时回退的同一份仓库文件）。 */
const REPAIR_SQL_PATH = join(REPO_ROOT, 'scripts/db/repair/backfill_label_codes.sql');

/** 测试家庭与实体 id（固定合法 UUID，便于断言）。 */
const IDS = {
  user: '00000000-0000-4000-8000-000000000001',
  family: '00000000-0000-4000-8000-0000000000a1',
  room: '00000000-0000-4000-8000-0000000000d1',
  cabinet: '00000000-0000-4000-8000-0000000000c2',
  itemOne: '00000000-0000-4000-8000-000000000101',
  itemTwo: '00000000-0000-4000-8000-000000000102',
  containerOne: '00000000-0000-4000-8000-000000000201',
  windowItem: '00000000-0000-4000-8000-000000000301',
  windowSoftDeletedItem: '00000000-0000-4000-8000-000000000302',
  windowContainer: '00000000-0000-4000-8000-000000000401',
  rollbackItem: '00000000-0000-4000-8000-000000000501',
  retiredItem: '00000000-0000-4000-8000-000000000701',
  transferSourceItem: '00000000-0000-4000-8000-000000000702',
  transferTargetItem: '00000000-0000-4000-8000-000000000703',
  batchItemA: '00000000-0000-4000-8000-000000000801',
  batchItemB: '00000000-0000-4000-8000-000000000802',
  batchItemC: '00000000-0000-4000-8000-000000000803',
  gapUser: '00000000-0000-4000-8000-000000000002',
  gapFamily: '00000000-0000-4000-8000-0000000000a2',
  gapItem: '00000000-0000-4000-8000-000000000601',
} as const;

/** 补码 SQL 单行汇总（9 列，与 `ops labels-backfill` 解析契约一致）。 */
interface BackfillSummary {
  /** 全部候选（无任何绑定历史）实体数，不受批大小截断。 */
  readonly candidates: number;
  /** 本批实际处理的上限内候选数。 */
  readonly batchSize: number;
  readonly codesCreated: number;
  readonly bindingsCreated: number;
  readonly auditsCreated: number;
  readonly namespacesUpdated: number;
  readonly missingNamespaces: number;
  /** 合法状态（有绑定历史、无开放绑定：retired/转移源）计数；不自动补码。 */
  readonly skippedNeedsCode: number;
  /** 全部候选中本批未处理的数量（apply 循环据此继续）。 */
  readonly remainingCandidates: number;
}

/**
 * 以与 ops 脚本等价的事务语义执行补码 SQL：同一事务内注入 GUC → 执行纯 SQL → 提交/回滚。
 *
 * @param pool 测试连接池。
 * @param options `apply` 是否写库；`source` 审计来源；`batchLimit` 单批候选上限（缺省 SQL 默认 5000）。
 * @returns 解析后的汇总行。
 * @throws SQL 内的 fail-closed 错误（缺命名空间等）。
 */
async function runBackfillSql(
  pool: Pool,
  options: { readonly apply: boolean; readonly source?: string; readonly batchLimit?: number },
): Promise<BackfillSummary> {
  const sql = await readFile(REPAIR_SQL_PATH, 'utf8');
  const client: PoolClient = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(
      `SELECT set_config('guiwei.backfill_apply', $1, true),
              set_config('guiwei.backfill_source', $2, true),
              set_config('guiwei.backfill_batch_limit', $3, true)`,
      [
        options.apply ? 'true' : 'false',
        options.source ?? 'deploy_backfill',
        String(options.batchLimit ?? 5000),
      ],
    );
    const result = await client.query(sql);
    await client.query('COMMIT');
    const rows = Array.isArray(result) ? result.at(-1)?.rows : result.rows;
    const row = rows?.[0] as Record<string, string | number> | undefined;
    if (!row) throw new Error('补码 SQL 未返回汇总行');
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

/** 等待迁移目录 0001–0027 拷贝到临时目录（两段式迁移）。 */
async function prepareTwoPhaseDirectory(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'guiwei-0028-repair-'));
  const names = (await readdir(MIGRATIONS_DIRECTORY))
    .filter((name) => /^\d{4}_[a-z0-9_]+\.sql$/u.test(name))
    .sort();
  for (const name of names.filter((name) => name < '0028')) {
    await cp(join(MIGRATIONS_DIRECTORY, name), join(directory, name));
  }
  return directory;
}

/** 在 0001–0027 schema 下插入「迁移时已有」的旧实体。 */
async function seedPreMigrationEntities(pool: Pool): Promise<void> {
  await pool.query(`INSERT INTO users (id, login_id, display_name) VALUES ($1, 'repair-owner', '补码用户')`, [
    IDS.user,
  ]);
  await pool.query(
    `INSERT INTO families (id, name, owner_user_id, created_at)
     VALUES ($1, '旧码家庭', $2, '2026-01-01T00:00:00Z')`,
    [IDS.family, IDS.user],
  );
  await pool.query(`INSERT INTO rooms (id, family_id, name) VALUES ($1, $2, '房间A')`, [
    IDS.room,
    IDS.family,
  ]);
  await pool.query(
    `INSERT INTO cabinets (id, family_id, room_id, name, template, structure)
     VALUES ($1, $2, $3, '柜体A', 'bookshelf', '{}'::jsonb)`,
    [IDS.cabinet, IDS.family, IDS.room],
  );
  await pool.query(
    `INSERT INTO items (id, family_id, name, quantity, unit, created_at)
     VALUES ($1, $3, '旧物品一', 1, '件', '2026-02-01T00:00:00Z'),
            ($2, $3, '旧物品二', 1, '件', '2026-02-02T00:00:00Z')`,
    [IDS.itemOne, IDS.itemTwo, IDS.family],
  );
  await pool.query(
    `INSERT INTO containers (id, family_id, cabinet_id, name, kind, created_at)
     VALUES ($1, $2, $3, '旧收纳盒', 'box', '2026-02-04T00:00:00Z')`,
    [IDS.containerOne, IDS.family, IDS.cabinet],
  );
  // 一般域不变量（03_derived）要求未删物品有搜索索引行；本用例题只验证标签域，补齐该非标签域数据。
  await pool.query(
    `INSERT INTO item_search_index (item_id, family_id, name, search_text, tsv, item_version)
     SELECT i.id, i.family_id, i.name, i.name, to_tsvector('simple', i.name), i.version
       FROM items i WHERE i.deleted_at IS NULL`,
  );
}

/** 模拟部署/回滚窗口：迁移后新产生但未发码的实体（含回收站软删行）。 */
async function seedWindowEntities(pool: Pool): Promise<void> {
  await pool.query(
    `INSERT INTO items (id, family_id, name, quantity, unit, created_at)
     VALUES ($1, $2, '窗口物品甲', 1, '件', '2026-03-01T00:00:00Z'),
            ($3, $2, '窗口物品乙(回收站)', 1, '件', '2026-03-02T00:00:00Z')`,
    [IDS.windowItem, IDS.family, IDS.windowSoftDeletedItem],
  );
  await pool.query(`UPDATE items SET deleted_at = now() WHERE id = $1`, [IDS.windowSoftDeletedItem]);
  await pool.query(
    `INSERT INTO containers (id, family_id, cabinet_id, name, kind, created_at)
     VALUES ($1, $2, $3, '窗口收纳盒', 'box', '2026-03-03T00:00:00Z')`,
    [IDS.windowContainer, IDS.family, IDS.cabinet],
  );
}

/** 当前码/绑定/审计计数，用于断言 dry-run 0 写与幂等。 */
async function countLabelRows(pool: Pool): Promise<{
  codes: number;
  openBindings: number;
  audits: number;
}> {
  const result = await pool.query<{ codes: string; open_bindings: string; audits: string }>(
    `SELECT (SELECT count(*) FROM codes) AS codes,
            (SELECT count(*) FROM code_bindings WHERE unbound_at IS NULL) AS open_bindings,
            (SELECT count(*) FROM audit_logs WHERE action = 'codes.issue') AS audits`,
  );
  const row = result.rows[0]!;
  return {
    codes: Number(row.codes),
    openBindings: Number(row.open_bindings),
    audits: Number(row.audits),
  };
}

/**
 * 指定家庭「无任何绑定历史」的实体数（doctor `labels.entity_without_open_binding` 新口径）。
 *
 * @remarks 与补码候选/07c 同源：只有切换窗口旧镜像创建、从未有过绑定的实体算异常。
 */
async function countWindowEntities(pool: Pool, familyId: string): Promise<number> {
  const result = await pool.query<{ n: string }>(
    `SELECT count(*)::text AS n FROM (
       SELECT i.id FROM items i WHERE i.family_id = $1
        AND NOT EXISTS (SELECT 1 FROM code_bindings b
                         WHERE b.entity_type = 'item' AND b.entity_id = i.id)
       UNION ALL
       SELECT c.id FROM containers c WHERE c.family_id = $1
        AND NOT EXISTS (SELECT 1 FROM code_bindings b
                         WHERE b.entity_type = 'container' AND b.entity_id = c.id)
     ) missing`,
    [familyId],
  );
  return Number(result.rows[0]?.n ?? 0);
}

/** 指定家庭合法「需要用户换新码」的实体数：有绑定历史但当前无开放绑定（retired/转移源）。 */
async function countNeedsCodeEntities(pool: Pool, familyId: string): Promise<number> {
  const result = await pool.query<{ n: string }>(
    `SELECT count(*)::text AS n FROM (
       SELECT i.id FROM items i WHERE i.family_id = $1
        AND NOT EXISTS (SELECT 1 FROM code_bindings b
                         WHERE b.entity_type = 'item' AND b.entity_id = i.id AND b.unbound_at IS NULL)
        AND EXISTS (SELECT 1 FROM code_bindings b
                     WHERE b.entity_type = 'item' AND b.entity_id = i.id)
       UNION ALL
       SELECT c.id FROM containers c WHERE c.family_id = $1
        AND NOT EXISTS (SELECT 1 FROM code_bindings b
                         WHERE b.entity_type = 'container' AND b.entity_id = c.id AND b.unbound_at IS NULL)
        AND EXISTS (SELECT 1 FROM code_bindings b
                     WHERE b.entity_type = 'container' AND b.entity_id = c.id)
     ) needs_code`,
    [familyId],
  );
  return Number(result.rows[0]?.n ?? 0);
}

/** 执行 reconcile 检查；有差异时返回 `{check,count}` 列表（不抛错）。 */
async function runReconcileViolations(): Promise<Array<{ check: string; count: number }>> {
  try {
    const { stdout } = await execFileAsync(process.execPath, ['scripts/db/reconcile.mjs'], {
      cwd: REPO_ROOT,
      env: { ...process.env, DATABASE_URL: resolveTestDatabaseUrl() },
    });
    return stdout
      .trim()
      .split('\n')
      .filter((line) => line.length > 0)
      .map((line) => {
        const [check = '', count = '0'] = line.split('\t');
        return { check, count: Number(count) };
      });
  } catch (error) {
    const stdout = String((error as { stdout?: string }).stdout ?? '');
    return stdout
      .trim()
      .split('\n')
      .filter((line) => line.length > 0)
      .map((line) => {
        const [check = '', count = '0'] = line.split('\t');
        return { check, count: Number(count) };
      });
  }
}

/** 补齐一般域派生索引（03_derived）：窗口实体由应用创建时同样会有搜索索引行。 */
async function refreshSearchIndex(pool: Pool, familyId: string): Promise<void> {
  await pool.query(
    `INSERT INTO item_search_index (item_id, family_id, name, search_text, tsv, item_version)
     SELECT i.id, i.family_id, i.name, i.name, to_tsvector('simple', i.name), i.version
       FROM items i
      WHERE i.family_id = $1 AND i.deleted_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM item_search_index s WHERE s.item_id = i.id)
      ON CONFLICT (item_id) DO NOTHING`,
    [familyId],
  );
}

let pool: Pool;

beforeAll(async () => {
  pool = createTestPool();
});

afterAll(async () => {
  await closePool(pool);
});

describe('部署/回滚窗口补码（ops labels-backfill）', () => {
  it('旧码家庭窗口补码：dry-run 0 写、apply 续号成功、幂等、回滚来源、缺命名空间 fail-closed、reconcile 全 0', async () => {
    // 1. 两段式迁移：先 0001–0027 + 旧实体，再 0028（旧码家庭：物品 serial 1,2；收纳盒 serial 1）。
    await resetPublicSchema(pool);
    const directory = await prepareTwoPhaseDirectory();
    await applyMigrations(pool, { embeddingEnabled: false, directory });
    await seedPreMigrationEntities(pool);
    await cp(join(MIGRATIONS_DIRECTORY, '0028_codes_labels.sql'), join(directory, '0028_codes_labels.sql'));
    const stageTwo = await applyMigrations(pool, { embeddingEnabled: false, directory });
    expect(stageTwo.applied).toEqual(['0028']);

    // 推进到当前迁移版本：后续 reconcile 按当前系统模板名/规格（40×30 与 60×40）对账，
    // 补码 SQL 与窗口实体仍按当前库结构验证。
    const remainingMigrations = (await readdir(MIGRATIONS_DIRECTORY))
      .filter((name) => /^\d{4}_[a-z0-9_]+\.sql$/u.test(name) && name > '0028')
      .sort();
    for (const name of remainingMigrations) {
      await cp(join(MIGRATIONS_DIRECTORY, name), join(directory, name));
    }
    await applyMigrations(pool, { embeddingEnabled: false, directory });

    const migrated = await pool.query<{ next_item_serial: number; next_container_serial: number }>(
      'SELECT next_item_serial, next_container_serial FROM code_namespaces WHERE family_id = $1',
      [IDS.family],
    );
    expect(migrated.rows[0]).toMatchObject({ next_item_serial: 3, next_container_serial: 2 });

    // 2. 窗口产生 3 个无码实体（2 物品含 1 软删 + 1 收纳盒）；它们没有任何绑定历史。
    await seedWindowEntities(pool);
    await refreshSearchIndex(pool, IDS.family);
    const before = await countLabelRows(pool);
    expect(before).toEqual({ codes: 3, openBindings: 3, audits: 0 });
    expect(await countWindowEntities(pool, IDS.family)).toBe(3);
    // 真正异常：07c 报告的数量与补码候选项同源（窗口无码实体=3）。
    expect(await runReconcileViolations()).toEqual([
      { check: 'labels.entity_without_open_binding', count: 3 },
    ]);

    // 3. dry-run：候选 3、不写任何码域行、计数器不变；无合法待换码实体。
    const dryRun = await runBackfillSql(pool, { apply: false });
    expect(dryRun).toEqual({
      candidates: 3,
      batchSize: 3,
      codesCreated: 0,
      bindingsCreated: 0,
      auditsCreated: 0,
      namespacesUpdated: 0,
      missingNamespaces: 0,
      skippedNeedsCode: 0,
      remainingCandidates: 0,
    });
    expect(await countLabelRows(pool)).toEqual(before);
    const dryRunCounters = await pool.query<{ next_item_serial: number; next_container_serial: number }>(
      'SELECT next_item_serial, next_container_serial FROM code_namespaces WHERE family_id = $1',
      [IDS.family],
    );
    expect(dryRunCounters.rows[0]).toMatchObject({ next_item_serial: 3, next_container_serial: 2 });

    // 4. apply：从计数器续号（物品 3,4；收纳盒 2），旧码家庭不再从 1 重排、无唯一冲突。
    const applied = await runBackfillSql(pool, { apply: true });
    expect(applied).toEqual({
      candidates: 3,
      batchSize: 3,
      codesCreated: 3,
      bindingsCreated: 3,
      auditsCreated: 3,
      namespacesUpdated: 1,
      missingNamespaces: 0,
      skippedNeedsCode: 0,
      remainingCandidates: 0,
    });
    const windowCodes = await pool.query<{ code: string; type: number; serial: number; entity_type: string }>(
      `SELECT c.code, c.type, c.serial, b.entity_type
         FROM codes c
         JOIN code_bindings b ON b.code_id = c.id AND b.unbound_at IS NULL
        WHERE b.entity_id = ANY($1::uuid[])
        ORDER BY c.type, c.serial`,
      [[IDS.windowItem, IDS.windowSoftDeletedItem, IDS.windowContainer]],
    );
    expect(windowCodes.rows.map((row) => `${row.entity_type}:${row.serial}`)).toEqual([
      'item:3',
      'item:4',
      'container:2',
    ]);
    const counters = await pool.query<{ next_item_serial: number; next_container_serial: number }>(
      'SELECT next_item_serial, next_container_serial FROM code_namespaces WHERE family_id = $1',
      [IDS.family],
    );
    expect(counters.rows[0]).toMatchObject({ next_item_serial: 5, next_container_serial: 3 });
    expect(await countWindowEntities(pool, IDS.family)).toBe(0);

    // 审计：每码一行 codes.issue，summary.source=deploy_backfill，不含二维码原文之外的敏感字段。
    const audits = await pool.query<{ source: string; count: string }>(
      `SELECT summary->>'source' AS source, count(*)::text AS count
         FROM audit_logs WHERE action = 'codes.issue' GROUP BY 1`,
    );
    expect(audits.rows).toEqual([{ source: 'deploy_backfill', count: '3' }]);

    // 5. 幂等复跑：0 行新增。
    const idempotent = await runBackfillSql(pool, { apply: true });
    expect(idempotent).toEqual({
      candidates: 0,
      batchSize: 0,
      codesCreated: 0,
      bindingsCreated: 0,
      auditsCreated: 0,
      namespacesUpdated: 0,
      missingNamespaces: 0,
      skippedNeedsCode: 0,
      remainingCandidates: 0,
    });

    // 6. 回滚窗口来源：新增缺码实体后以 rollback_backfill 补码并写对应审计。
    await pool.query(
      `INSERT INTO items (id, family_id, name, quantity, unit, created_at)
       VALUES ($1, $2, '回滚窗口物品', 1, '件', '2026-04-01T00:00:00Z')`,
      [IDS.rollbackItem, IDS.family],
    );
    await refreshSearchIndex(pool, IDS.family);
    const rollback = await runBackfillSql(pool, { apply: true, source: 'rollback_backfill' });
    expect(rollback).toMatchObject({
      candidates: 1,
      batchSize: 1,
      codesCreated: 1,
      bindingsCreated: 1,
      auditsCreated: 1,
      remainingCandidates: 0,
    });
    const rollbackAudit = await pool.query<{ source: string }>(
      `SELECT summary->>'source' AS source
         FROM audit_logs
        WHERE action = 'codes.issue' AND summary->>'code' = (
          SELECT code FROM codes c
            JOIN code_bindings b ON b.code_id = c.id
           WHERE b.entity_id = $1 AND b.unbound_at IS NULL
        )`,
      [IDS.rollbackItem],
    );
    expect(rollbackAudit.rows[0]?.source).toBe('rollback_backfill');

    // 7. 分批：batch_limit=2 时单批最多处理 2 个候选，remaining_candidates 递减到 0，幂等复跑 0。
    await pool.query(
      `INSERT INTO items (id, family_id, name, quantity, unit, created_at)
       VALUES ($1, $2, '分批窗口甲', 1, '件', '2026-04-10T00:00:00Z'),
              ($3, $2, '分批窗口乙', 1, '件', '2026-04-11T00:00:00Z'),
              ($4, $2, '分批窗口丙', 1, '件', '2026-04-12T00:00:00Z')`,
      [IDS.batchItemA, IDS.family, IDS.batchItemB, IDS.batchItemC],
    );
    await refreshSearchIndex(pool, IDS.family);
    const batchDryRun = await runBackfillSql(pool, { apply: false, batchLimit: 2 });
    expect(batchDryRun).toMatchObject({ candidates: 3, batchSize: 2, codesCreated: 0, remainingCandidates: 1 });
    const batchOne = await runBackfillSql(pool, { apply: true, batchLimit: 2 });
    expect(batchOne).toMatchObject({ candidates: 3, batchSize: 2, codesCreated: 2, remainingCandidates: 1 });
    const batchTwo = await runBackfillSql(pool, { apply: true, batchLimit: 2 });
    expect(batchTwo).toMatchObject({ candidates: 1, batchSize: 1, codesCreated: 1, remainingCandidates: 0 });
    const batchThree = await runBackfillSql(pool, { apply: true, batchLimit: 2 });
    expect(batchThree).toMatchObject({ candidates: 0, codesCreated: 0, remainingCandidates: 0 });
    expect(await countWindowEntities(pool, IDS.family)).toBe(0);

    // 8. 合法状态不误报、不自动补码：最近码 retired 的实体 + 「标签已转出」的转移源实体
    //    有绑定历史、无开放绑定；07c 必须 0 差异，补码候选为 0，仅在 skipped_needs_code 计数。
    await pool.query(
      `INSERT INTO items (id, family_id, name, quantity, unit, created_at)
       VALUES ($1, $2, '退役物品', 1, '件', '2026-04-20T00:00:00Z'),
              ($3, $2, '转移源物品', 1, '件', '2026-04-21T00:00:00Z'),
              ($4, $2, '转移目标物品', 1, '件', '2026-04-22T00:00:00Z')`,
      [IDS.retiredItem, IDS.family, IDS.transferSourceItem, IDS.transferTargetItem],
    );
    await refreshSearchIndex(pool, IDS.family);
    // 退役物品：serial 9 的码 retired + 已关闭绑定（close_reason=retired）。
    await pool.query(
      `WITH code AS (
         INSERT INTO codes (id, family_id, namespace, type, serial, code, state, retired_at, retired_reason)
         SELECT gen_random_uuid(), ns.family_id, ns.prefix, 1, 9,
                gw_label_format(ns.prefix, 1::smallint, 9), 'retired', now(), 'manual'
           FROM code_namespaces ns WHERE ns.family_id = $1
         RETURNING id, family_id
       )
       INSERT INTO code_bindings
         (id, family_id, code_id, entity_type, entity_id, entity_name_snapshot, bound_at, unbound_at, close_reason)
       SELECT gen_random_uuid(), code.family_id, code.id, 'item', $2, '退役物品',
              '2026-04-20T00:00:00Z', now(), 'retired'
         FROM code`,
      [IDS.family, IDS.retiredItem],
    );
    // 转移：serial 10 的 active 码开放绑定在目标物品；源物品只保留 transferred 关闭绑定。
    await pool.query(
      `WITH code AS (
         INSERT INTO codes (id, family_id, namespace, type, serial, code, state)
         SELECT gen_random_uuid(), ns.family_id, ns.prefix, 1, 10, gw_label_format(ns.prefix, 1::smallint, 10), 'active'
           FROM code_namespaces ns WHERE ns.family_id = $1
         RETURNING id, family_id
       )
       INSERT INTO code_bindings
         (id, family_id, code_id, entity_type, entity_id, entity_name_snapshot, bound_at, unbound_at, close_reason)
       SELECT gen_random_uuid(), code.family_id, code.id, 'item', target.entity_id, target.name,
              target.bound_at, target.unbound_at, target.close_reason
         FROM code
         CROSS JOIN (VALUES
           ($3::uuid, '转移目标物品'::text, '2026-04-21T00:00:00Z'::timestamptz, NULL::timestamptz, NULL::text),
           ($2::uuid, '转移源物品'::text, '2026-04-21T00:00:00Z'::timestamptz, now(), 'transferred')
         ) AS target(entity_id, name, bound_at, unbound_at, close_reason)`,
      [IDS.family, IDS.transferSourceItem, IDS.transferTargetItem],
    );
    await pool.query('UPDATE code_namespaces SET next_item_serial = 11 WHERE family_id = $1', [IDS.family]);
    expect(await countWindowEntities(pool, IDS.family)).toBe(0);
    expect(await countNeedsCodeEntities(pool, IDS.family)).toBe(2);
    const legalViolations = await runReconcileViolations();
    expect(legalViolations).toEqual([]);
    const legalDryRun = await runBackfillSql(pool, { apply: false });
    expect(legalDryRun).toMatchObject({
      candidates: 0,
      batchSize: 0,
      codesCreated: 0,
      skippedNeedsCode: 2,
      remainingCandidates: 0,
    });
    const legalApply = await runBackfillSql(pool, { apply: true });
    expect(legalApply).toMatchObject({ candidates: 0, codesCreated: 0, auditsCreated: 0, skippedNeedsCode: 2 });
    expect(await countNeedsCodeEntities(pool, IDS.family)).toBe(2);

    // 9. reconcile：13 个只读检查文件全 0（窗口补码后无码实体/绑定/计数器不变量清零）。
    expect(await runReconcileViolations()).toEqual([]);

    // 10. 缺命名空间 fail-closed：直接插入无命名空间家庭 + 无绑定历史实体。
    await pool.query(`INSERT INTO users (id, login_id, display_name) VALUES ($1, 'gap-owner', '缺口用户')`, [
      IDS.gapUser,
    ]);
    await pool.query(
      `INSERT INTO families (id, name, owner_user_id, created_at)
       VALUES ($1, '无命名空间家庭', $2, '2026-01-02T00:00:00Z')`,
      [IDS.gapFamily, IDS.gapUser],
    );
    await pool.query(
      `INSERT INTO items (id, family_id, name, quantity, unit, created_at)
       VALUES ($1, $2, '缺口物品', 1, '件', '2026-05-01T00:00:00Z')`,
      [IDS.gapItem, IDS.gapFamily],
    );
    const beforeGap = await countLabelRows(pool);
    const gapDryRun = await runBackfillSql(pool, { apply: false });
    expect(gapDryRun).toMatchObject({ candidates: 1, missingNamespaces: 1, codesCreated: 0 });
    await expect(runBackfillSql(pool, { apply: true })).rejects.toThrow(/BACKFILL_MISSING_NAMESPACE/u);
    // 卫兵先于写语句：拒绝后码域行不变（即使其他家庭有候选也不会部分提交）。
    expect(await countLabelRows(pool)).toEqual(beforeGap);
    expect(await countWindowEntities(pool, IDS.gapFamily)).toBe(1);
  }, 240_000);
});
