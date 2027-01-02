import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { closePool } from '../../src/db/pool';
import {
  MIGRATIONS_DIRECTORY,
  MigrationError,
  applyMigrations,
  assertMigrationsCurrent,
  getMigrationStatus,
  loadMigrations,
} from '../../src/migrations/runner';
import {
  createTestPool,
  describeTestDatabaseTarget,
  resetPublicSchema,
  resolveTestDatabaseUrl,
} from '../support/test-database';

/**
 * 空库全量迁移验收（L4 迁移层）。
 *
 * 覆盖：0001→0050 在空库顺序执行（embedding 开/关两套）、迁移版本/校验和记录、重复执行幂等、
 * 校验和漂移显式失败、并发执行由 advisory lock 串行化、以及迁移状态检查对 `/readyz` 的语义。
 *
 * 隔离：使用 `guiwei_test` 库并在每个用例前重建 `public` schema（见 test/support/test-database.ts）；
 * 测试串行执行（vitest.integration.config.ts），连接数 ≤5。
 */

/** embedding=off 时应当执行的版本（0011 为条件迁移，被跳过）。 */
const EXPECTED_VERSIONS_OFF = [
  '0001',
  '0002',
  '0003',
  '0004',
  '0005',
  '0006',
  '0007',
  '0008',
  '0009',
  '0010',
  '0012',
  '0013',
  '0014',
  '0015',
  '0016',
  '0017',
  '0018',
  '0019',
  '0020',
  '0021',
  '0022',
  '0023',
  '0024',
  '0025',
  '0026',
  '0027',
  '0028',
  '0029',
  '0030',
  '0031',
  '0032',
  '0033',
  '0034',
  '0035',
  '0036',
  '0037',
  '0038',
  '0039',
  '0040',
  '0041',
  '0042',
  '0043',
  '0044',
  '0045',
  '0046',
  '0047',
  '0048',
  '0049',
  '0050',
];

/** embedding=on 时应当执行的版本（在 0010 与 0012 之间插入条件迁移 0011）。 */
const EXPECTED_VERSIONS_ON = [...EXPECTED_VERSIONS_OFF.slice(0, 10), '0011', ...EXPECTED_VERSIONS_OFF.slice(10)];

let pool: Pool;

beforeAll(() => {
  const connectionString = resolveTestDatabaseUrl();
  const target = describeTestDatabaseTarget(connectionString);
  console.info(`[migrations.test] 测试库目标 ${target.host}:${target.port}/${target.database}`);
  pool = createTestPool(connectionString);
});

afterAll(async () => {
  await closePool(pool);
});

/** 把测试库重置为真正的空库（删除并重建 public schema）。 */
async function freshDatabase(): Promise<void> {
  await resetPublicSchema(pool);
}

/**
 * 统计 public schema 下的业务表数量（不含迁移版本表）。
 *
 * @returns 表数量。
 */
async function countPublicTables(): Promise<number> {
  const result = await pool.query<{ count: string }>(
    "SELECT count(*)::text AS count FROM pg_tables WHERE schemaname = 'public' AND tablename <> 'schema_migrations'",
  );
  return Number(result.rows[0]?.count ?? '0');
}

/**
 * 统计 public schema 下的外键数量。
 *
 * @returns 外键约束数量。
 */
async function countForeignKeys(): Promise<number> {
  const result = await pool.query<{ count: string }>(
    "SELECT count(*)::text AS count FROM pg_constraint WHERE contype = 'f'",
  );
  return Number(result.rows[0]?.count ?? '0');
}

describe('迁移运行器（空库全量迁移）', () => {
  it('embedding=off：执行 0001→0050 且跳过 0011', async () => {
    await freshDatabase();

    const result = await applyMigrations(pool, { embeddingEnabled: false });

    expect(result.applied).toEqual(EXPECTED_VERSIONS_OFF);
    expect(result.skipped).toEqual(['0011']);
    expect(result.alreadyApplied).toEqual([]);
    // 78 为 0036 之前业务表；0037 新增 7 张模型库表；0039 删除 9 张旧目录/发布/发行/审查表：
    // 85 - 9 = 76；0049 新增 media_file_migrations → 77。
    expect(await countPublicTables()).toBe(77);
    // 全量 DDL 的跨表外键基线：149（初始）+ 8（0026）+ 7（0027 导入批次与归还人）+ 11（0028 标签域）
    // + 11（0033 系统模型库队列与归因）+ 15（0037 模型库 schema）+ 1（0038 物品绑定摘要）
    // = 202；0039 删除旧表（-34）与保留表上的旧批次归因外键（-2），共 166；0049 新增
    // media_file_migrations.old_file_id → files(id) 一个外键 → 167。
    // 新增迁移改变外键数量时同步更新此断言以保持可追溯。
    expect(await countForeignKeys()).toBe(167);

    const embeddingColumn = await pool.query(
      "SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'item_search_index' AND column_name = 'embedding'",
    );
    expect(embeddingColumn.rowCount).toBe(0);

    // 0038：物品绑定摘要列（旧 model_revision 列在 P2-09 前保留）。
    const bindingDigestColumn = await pool.query(
      "SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'items' AND column_name = 'model_revision_digest'",
    );
    expect(bindingDigestColumn.rowCount).toBe(1);

    // 0039：旧目录/发布/发行/审查表与系统库稳定键已删除，且无兼容视图/映射。
    const legacyTables = await pool.query(
      `SELECT 1 FROM information_schema.tables
        WHERE table_schema = 'public'
          AND table_name IN ('catalog_entries','catalog_snapshot_entries','catalog_snapshots',
                             'clay_publications','clay_library_releases','clay_library_batch_items',
                             'clay_library_batches','clay_library_targets','model_reviews')`,
    );
    expect(legacyTables.rowCount).toBe(0);
    const legacyColumns = await pool.query(
      `SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public'
          AND ((table_name = 'clay_models' AND column_name = 'library_key')
            OR (table_name = 'model_workspaces' AND column_name = 'library_batch_item_id')
            OR (table_name = 'ai_usage' AND column_name = 'library_batch_id'))`,
    );
    expect(legacyColumns.rowCount).toBe(0);

    // 0040：第三方缓存公共字段、源图信息与 scope 部分唯一索引；0041 为纯数据迁移，不改变表/外键数量。
    // 0042/0043/0044 只更新系统标签模板的默认字段、meta 与名称行数；0045 只修复 cells 派生列；
    // 0046 只软删含无法唯一映射活动格位的空柜；0047 只更新标签模板尺寸/介质/名称；
    // 0048 只清空 label_prints 历史记录；0049 只新增迁移映射表、upload_sessions.final_sha256
    // 与索引（表 +1、外键 +1）；0050 只插入两套 40×30 系统标签模板（不改变表/外键数量）。
    const thirdPartyColumns = await pool.query(
      `SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'catalog_products'
          AND column_name IN ('manufacturer','description','source_image_url','source_image_fetched_at')`,
    );
    expect(thirdPartyColumns.rowCount).toBe(4);
    const thirdPartySourceIndex = await pool.query(
      `SELECT 1 FROM pg_indexes
        WHERE schemaname = 'public' AND tablename = 'catalog_products'
          AND indexname = 'uq_catalog_products_third_party_source_ref'`,
    );
    expect(thirdPartySourceIndex.rowCount).toBe(1);

    // 0049：历史 WebP 迁移记录表与上传会话最终摘要列。
    const migrationTable = await pool.query(
      `SELECT 1 FROM information_schema.tables
        WHERE table_schema = 'public' AND table_name = 'media_file_migrations'`,
    );
    expect(migrationTable.rowCount).toBe(1);
    const finalShaColumn = await pool.query(
      `SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'upload_sessions' AND column_name = 'final_sha256'`,
    );
    expect(finalShaColumn.rowCount).toBe(1);

    const status = await getMigrationStatus(pool, { embeddingEnabled: false });
    expect(status.ok).toBe(true);
    expect(status.issues).toEqual([]);
    expect(status.currentVersion).toBe(50);
    expect(status.pending).toHaveLength(0);

    // 全量迁移后：审计口径（外键首列无任何索引）应为 0 个缺口。
    const missingFkIndexes = await pool.query<{ missing: string }>(
      `SELECT count(*)::text AS missing
         FROM pg_constraint c
        WHERE c.contype = 'f' AND c.connamespace = 'public'::regnamespace
          AND NOT EXISTS (
            SELECT 1 FROM pg_index i
             WHERE i.indrelid = c.conrelid AND i.indisvalid AND i.indkey[0] = c.conkey[1]
          )`,
    );
    expect(Number(missingFkIndexes.rows[0]?.missing ?? '-1')).toBe(0);
  }, 120_000);

  it('embedding=on：执行 0011 并创建 vector 列与 HNSW 索引', async () => {
    await freshDatabase();

    const result = await applyMigrations(pool, { embeddingEnabled: true });

    expect(result.applied).toEqual(EXPECTED_VERSIONS_ON);
    expect(result.skipped).toEqual([]);

    const column = await pool.query<{ formatted: string; udt_name: string }>(
      `SELECT format_type(atttypid, atttypmod) AS formatted, t.typname AS udt_name
         FROM pg_attribute a
         JOIN pg_type t ON t.oid = a.atttypid
        WHERE a.attrelid = 'item_search_index'::regclass
          AND a.attname = 'embedding'
          AND NOT a.attisdropped`,
    );
    expect(column.rows[0]?.formatted).toBe('vector(1536)');
    expect(column.rows[0]?.udt_name).toBe('vector');

    const index = await pool.query(
      "SELECT 1 FROM pg_indexes WHERE schemaname = 'public' AND indexname = 'ix_search_embedding'",
    );
    expect(index.rowCount).toBe(1);

    const extension = await pool.query("SELECT 1 FROM pg_extension WHERE extname = 'vector'");
    expect(extension.rowCount).toBe(1);

    const status = await getMigrationStatus(pool, { embeddingEnabled: true });
    expect(status.ok).toBe(true);
  }, 120_000);

  it('重复执行幂等：已应用迁移不重复执行', async () => {
    await freshDatabase();
    await applyMigrations(pool, { embeddingEnabled: false });

    const rerun = await applyMigrations(pool, { embeddingEnabled: false });
    expect(rerun.applied).toEqual([]);
    expect(rerun.alreadyApplied).toEqual(EXPECTED_VERSIONS_OFF);
    expect(rerun.skipped).toEqual(['0011']);

    const versionCount = await pool.query<{ count: string }>(
      'SELECT count(*)::text AS count FROM schema_migrations',
    );
    expect(Number(versionCount.rows[0]?.count)).toBe(EXPECTED_VERSIONS_OFF.length);
  }, 120_000);

  it('已应用迁移的校验和漂移会显式失败', async () => {
    await freshDatabase();
    await applyMigrations(pool, { embeddingEnabled: false });

    const fixtureDirectory = await mkdtemp(join(tmpdir(), 'guiwei-migrations-'));
    try {
      const fileNames = (await readdir(MIGRATIONS_DIRECTORY)).filter((fileName) =>
        fileName.endsWith('.sql'),
      );
      for (const fileName of fileNames) {
        await writeFile(
          join(fixtureDirectory, fileName),
          await readFile(join(MIGRATIONS_DIRECTORY, fileName), 'utf8'),
          'utf8',
        );
      }
      const driftedFile = join(fixtureDirectory, '0002_auth_family.sql');
      await writeFile(driftedFile, `${await readFile(driftedFile, 'utf8')}-- drift\n`, 'utf8');

      await expect(
        applyMigrations(pool, { directory: fixtureDirectory, embeddingEnabled: false }),
      ).rejects.toThrow(/校验和不一致/);
    } finally {
      await rm(fixtureDirectory, { recursive: true, force: true });
    }
  }, 180_000);

  it('已发布迁移内容固定：0027/0028/0029/0030/0031/0032/0033/0034/0035/0036 校验和与发布记录一致且顺序正确', async () => {
    const migrations = await loadMigrations();
    const checksumByVersion = new Map(migrations.map((migration) => [migration.version, migration.checksum]));
    // 0027/0028 已在既有环境应用；修改文件内容会让迁移运行器的校验和检查拒绝下一次部署。
    // 0029 是标签域触发器锁序修复，0030 是标签函数 schema 限定修复（不修改 0028/0029 已发布内容），
    // 0031 是物品/目录形状字段删除（数据清理 + 删列）；0032–0036 是系统模型库的后续迁移
    // （加列/建表/补外键/放宽批次并发 CHECK/系统模型稳定键，不删除既有列与数据）。
    // 它们随包含各自的 release 首次应用后同样不可再改；0037 建立模型库 schema 与 family 迁移、
    // 0038 增加物品绑定摘要列并回填旧绑定，其校验和在首次发布应用后由发布记录固定。
    expect(checksumByVersion.get('0027')).toBe(
      'd370eb001f5812d3de28f11cd0ce9c0fd7ba671a7c61da01172c7e2600bf30c1',
    );
    expect(checksumByVersion.get('0028')).toBe(
      '2f7ef22452bc78117629c4f8226c51089e5323afea829f1bf8c66ea232317630',
    );
    expect(checksumByVersion.get('0029')).toBe(
      '689478f9cafb5ff5bb0c7536d406a0b53dedc6630c6087acefbe5194f4266d63',
    );
    expect(checksumByVersion.get('0030')).toBe(
      'c64e5f562e6a9424da3f44c20cffe5cff446ce514590031e710735973e20772a',
    );
    expect(checksumByVersion.get('0031')).toBe(
      'a63a363c5eb5619b457cc87e57e713cf8f7f16907f1ca502a4e8959f157af0ae',
    );
    expect(checksumByVersion.get('0032')).toBe(
      'c6a2c02bd245891f40ac28f0d790b6629d38c8ef095dee66ede77d3dbd8e9a93',
    );
    expect(checksumByVersion.get('0033')).toBe(
      '86c22c8f432f01730586d27e99f4a388038820d88e8a10ea433ea579ea8c97b8',
    );
    expect(checksumByVersion.get('0034')).toBe(
      '22b73f16a9a0c64db3f9d00f65fcb20600bf431e4b9ddfbb66295085974fe17f',
    );
    expect(checksumByVersion.get('0035')).toBe(
      '4f6618aa9fd9c087f96bd616c8cf48bc965ee568ea48918b827b5b7094db5f1c',
    );
    expect(checksumByVersion.get('0036')).toBe(
      'a0e1ca6da3d6c4c95f508c1d00796715924f5fd917c0f20eb8c9d3aff5004a42',
    );
    // 0029 依赖 0028 已创建的表/函数；0030 以 CREATE OR REPLACE 重定义 0028/0029 的函数；
    // 0031 删列收尾；0032–0036 依次为系统模型库基础、队列、Release 台账、批次并发 CHECK 与
    // 系统模型稳定键；0037 为模型库 schema 与 family 数据迁移；0038 为物品绑定摘要列与回填；
    // 0039 删除旧目录/发布/发行/审查表与系统库稳定键；0040 增加第三方缓存公共字段、源图信息
    // 与 third_party_cache 的来源唯一索引；0041 把历史颜色名归一为规范 hex；0042 调整系统
    // 标签模板的默认可读字段；0043 开启系统收纳盒模板的颜色 meta；0044 放宽系统模板名称
    // 行数；0045 修复活动格位的分区/行/格序号与类型；0046 一次性软删含无法唯一映射活动格位的空柜；
    // 0047 把系统/家庭标签模板升级到唯一 60×40 尺寸与介质；0048 清空 label_prints 历史记录；
    // 0049 新增历史 WebP 迁移映射表与上传会话最终摘要列；0050 新增两套 40×30 系统标签模板
    // （0041–0048 与 0050 为纯数据迁移，不改变表与外键数量）。
    expect(migrations.slice(-11).map((migration) => migration.version)).toEqual([
      '0040',
      '0041',
      '0042',
      '0043',
      '0044',
      '0045',
      '0046',
      '0047',
      '0048',
      '0049',
      '0050',
    ]);
    expect(migrations.at(-1)?.fileName).toBe('0050_label_40x30.sql');
  }, 60_000);

  it("0030 重定义标签函数：函数体 schema 限定 + SET search_path（dump/restore search_path=''）", async () => {
    await freshDatabase();
    await applyMigrations(pool, { embeddingEnabled: false });

    const definitions = await pool.query<{ name: string; definition: string }>(
      `SELECT p.proname AS name, pg_get_functiondef(p.oid) AS definition
         FROM pg_proc p
         JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'public'
          AND p.proname IN ('gw_label_check_digit', 'gw_label_format', 'gw_retire_codes_for_deleted_entity')`,
    );
    const byName = new Map(definitions.rows.map((row) => [row.name, row.definition]));
    expect([...byName.keys()].sort()).toEqual([
      'gw_label_check_digit',
      'gw_label_format',
      'gw_retire_codes_for_deleted_entity',
    ]);

    // PG17 pg_dump 在转储头部写入 set_config('search_path','',false)，恢复会话内 search_path 为空；
    // 函数体引用必须在创建时不依赖会话 search_path：显式 public. 限定 + 函数级 SET search_path。
    for (const name of ['gw_label_check_digit', 'gw_label_format', 'gw_retire_codes_for_deleted_entity']) {
      const definition = byName.get(name) ?? '';
      expect(definition, `${name} 缺 SET search_path`).toContain('SET search_path');
      expect(definition, `${name} 缺 pg_catalog/public search_path`).toMatch(
        /SET search_path TO 'pg_catalog', 'public'/u,
      );
    }
    const formatDefinition = byName.get('gw_label_format') ?? '';
    expect(formatDefinition).toContain('public.gw_label_check_digit');
    expect(formatDefinition).not.toMatch(/(?<!public\.)\bgw_label_check_digit\s*\(/u);

    const triggerDefinition = byName.get('gw_retire_codes_for_deleted_entity') ?? '';
    expect(triggerDefinition).toContain('public.code_bindings');
    expect(triggerDefinition).toContain('public.codes');
    expect(triggerDefinition).toContain('FOR UPDATE');
    expect(triggerDefinition).toContain('ORDER BY c.id');
  }, 120_000);

  it('0029 重定义实体硬删触发器：先按 id 升序锁 codes 行再关闭绑定', async () => {
    await freshDatabase();
    await applyMigrations(pool, { embeddingEnabled: false });

    const definitionResult = await pool.query<{ definition: string }>(
      "SELECT pg_get_functiondef('gw_retire_codes_for_deleted_entity()'::regprocedure) AS definition",
    );
    const definition = definitionResult.rows[0]?.definition ?? '';
    // 锁序必须与 transfer/retire 写路径一致：先锁码（按 id 升序）再关闭绑定，避免并发
    // 「转移/退役 × 实体硬删」以相反顺序持有码/绑定行而死锁。
    expect(definition).toContain('FOR UPDATE');
    expect(definition).toContain('ORDER BY c.id');
    const lockIndex = definition.indexOf('FOR UPDATE');
    const closeBindingIndex = definition.indexOf("close_reason = 'entity_purged'");
    expect(lockIndex).toBeGreaterThanOrEqual(0);
    expect(closeBindingIndex).toBeGreaterThan(lockIndex);

    const triggers = await pool.query<{ table_name: string }>(
      `SELECT tgrelid::regclass::text AS table_name
         FROM pg_trigger
        WHERE tgname IN ('trg_items_retire_codes', 'trg_containers_retire_codes')
          AND NOT tgisinternal
        ORDER BY table_name`,
    );
    expect(triggers.rows.map((row) => row.table_name)).toEqual(['containers', 'items']);
  }, 120_000);

  it('并发执行由 advisory lock 串行化，不产生重复版本', async () => {
    await freshDatabase();

    const [first, second] = await Promise.all([
      applyMigrations(pool, { embeddingEnabled: false }),
      applyMigrations(pool, { embeddingEnabled: false }),
    ]);

    expect(first.applied.length + second.applied.length).toBe(EXPECTED_VERSIONS_OFF.length);
    expect(Math.max(first.applied.length, second.applied.length)).toBe(EXPECTED_VERSIONS_OFF.length);

    const status = await getMigrationStatus(pool, { embeddingEnabled: false });
    expect(status.ok).toBe(true);
  }, 180_000);

  it('空库状态检查报告待执行迁移并拒绝 assert', async () => {
    await freshDatabase();

    const status = await getMigrationStatus(pool, { embeddingEnabled: false });
    expect(status.ok).toBe(false);
    expect(status.currentVersion).toBeNull();
    expect(status.pending.map((migration) => migration.version)).toEqual(EXPECTED_VERSIONS_OFF);

    await expect(assertMigrationsCurrent(pool, { embeddingEnabled: false })).rejects.toThrow(
      MigrationError,
    );
  }, 60_000);
});
