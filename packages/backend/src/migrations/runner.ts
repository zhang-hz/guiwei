import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

import type { Pool } from 'pg';

import { ADVISORY_LOCK_NAMESPACES, withSessionAdvisoryLock } from '../db/advisory-lock.js';
import { withPoolClient } from '../db/pool.js';

/**
 * 数据库迁移运行器。
 *
 * 职责：按编号顺序串行执行 `packages/backend/migrations/NNNN_<slug>.sql`，保证：
 * 1. **只前进**：只有 up 脚本，不依赖 down；失败即停止并保持已成功迁移可见（每条迁移单独事务）。
 * 2. **幂等/可重入**：脚本自身使用 `IF NOT EXISTS`/`DO` 守卫；运行器记录版本、文件名与校验和，
 *    已应用迁移不会被重复执行。
 * 3. **漂移检测**：已应用迁移的校验和与磁盘文件不一致、或已应用版本在仓库中缺失时显式失败，
 *    避免「改了已发布迁移」导致的 schema 静默分叉。
 * 4. **串行执行**：整个运行过程持有数据库 advisory lock，多进程同时执行时后来者排队。
 * 5. **条件迁移**：`0011_search_embedding.sql` 仅在 `EMBEDDING_ENABLED=1` 时执行（B-03）。
 *
 * 约束：迁移脚本不得包含 `CREATE INDEX CONCURRENTLY` 等不能在事务内执行的语句（初始迁移均为普通 DDL）；
 * 需要在线加索引的迁移必须拆分为独立脚本并扩展运行器的非事务模式，不得把该类语句混入事务内迁移。
 *
 * 权威文档：`docs/architecture/implementation/backend.md` §10.1–§10.2、§11.3（CLI migrate）；
 * DDL 权威：`packages/backend/migrations/` 与 `docs/architecture/backend/schema.generated.md`；
 * 结构变更检查见 `docs/architecture/backend/migration-checklist.md`。
 */

/** 默认迁移目录：相对本文件解析，编译前后都指向 `packages/backend/migrations`。 */
export const MIGRATIONS_DIRECTORY = fileURLToPath(new URL('../../migrations/', import.meta.url));

/** 迁移版本记录表；由运行器维护，不属于业务 schema。 */
export const SCHEMA_MIGRATIONS_TABLE = 'schema_migrations';

/** 条件迁移版本集合：仅在对应能力开关开启时执行。 */
export const CONDITIONAL_MIGRATION_VERSIONS: readonly string[] = Object.freeze(['0011']);

/** 迁移文件名规则：四位编号 + 小写下划线 slug。 */
const MIGRATION_FILE_PATTERN = /^(\d{4})_([a-z0-9_]+)\.sql$/u;

/** 单条迁移脚本。 */
export interface MigrationFile {
  /** 四位版本号，如 `0001`。 */
  readonly version: string;
  /** 文件名中的 slug，如 `extensions`。 */
  readonly name: string;
  /** 完整文件名。 */
  readonly fileName: string;
  /** 归一化换行后的 SHA-256 校验和（十六进制）。 */
  readonly checksum: string;
  /** 脚本正文（换行已归一化为 `\n`）。 */
  readonly content: string;
  /** 是否属于条件迁移。 */
  readonly conditional: boolean;
}

/** 已应用迁移记录。 */
export interface AppliedMigration {
  readonly version: string;
  readonly name: string;
  readonly checksum: string;
  readonly appliedAt: string;
  readonly durationMs: number;
}

/** 迁移执行选项。 */
export interface MigrationRunOptions {
  /** 迁移目录；测试可指向夹具目录。 */
  readonly directory?: string;
  /** 是否启用 embedding 条件迁移（对应 `EMBEDDING_ENABLED`）。 */
  readonly embeddingEnabled?: boolean;
  /** 进度输出（CLI/测试注入；缺省静默）。 */
  readonly onProgress?: (message: string) => void;
}

/** 迁移执行结果。 */
export interface MigrationRunResult {
  /** 实际执行的版本。 */
  readonly applied: string[];
  /** 已存在、无需重复执行的版本。 */
  readonly alreadyApplied: string[];
  /** 因能力开关关闭而跳过的条件迁移版本。 */
  readonly skipped: string[];
}

/** 迁移状态快照（供 `/readyz` 与运维 CLI 使用）。 */
export interface MigrationStatus {
  /** 已应用迁移中的最大版本号；空库为 null。 */
  readonly currentVersion: number | null;
  /** 已应用迁移记录（按版本排序）。 */
  readonly applied: readonly AppliedMigration[];
  /** 未应用且能力开关下应执行的迁移。 */
  readonly pending: readonly MigrationFile[];
  /** 因能力关闭跳过的条件迁移。 */
  readonly skipped: readonly MigrationFile[];
  /** 漂移/缺失等问题；非空即视为状态不健康。 */
  readonly issues: readonly string[];
  /** 状态是否健康（无问题且无待执行迁移）。 */
  readonly ok: boolean;
}

/** 迁移错误：携带版本与底层原因，错误消息不包含连接串等敏感信息。 */
export class MigrationError extends Error {
  /**
   * @param message 错误说明（不含凭据）。
   * @param version 相关迁移版本（目录级错误时为 undefined）。
   * @param cause 底层错误。
   */
  constructor(
    message: string,
    readonly version: string | undefined = undefined,
    cause?: unknown,
  ) {
    super(message, { cause });
    this.name = 'MigrationError';
  }
}

/**
 * 读取迁移目录并校验文件名/版本唯一性。
 *
 * @param directory 迁移目录；缺省 {@link MIGRATIONS_DIRECTORY}。
 * @returns 按版本升序排列的迁移文件列表。
 * @throws {@link MigrationError} 文件名不合规、版本重复或目录不可读时抛出。
 */
export async function loadMigrations(directory: string = MIGRATIONS_DIRECTORY): Promise<MigrationFile[]> {
  let fileNames: string[];
  try {
    fileNames = await readdir(directory);
  } catch (error) {
    throw new MigrationError(`无法读取迁移目录：${directory}`, undefined, error);
  }

  const migrations: MigrationFile[] = [];
  const versions = new Set<string>();

  for (const fileName of fileNames.sort()) {
    const match = MIGRATION_FILE_PATTERN.exec(fileName);
    if (!match) {
      if (fileName.endsWith('.sql')) {
        throw new MigrationError(`迁移文件名不符合 NNNN_slug.sql 规则：${fileName}`);
      }
      continue;
    }
    const version = match[1];
    const name = match[2];
    if (version === undefined || name === undefined) {
      throw new MigrationError(`无法解析迁移文件名：${fileName}`);
    }
    if (versions.has(version)) {
      throw new MigrationError(`迁移版本重复：${version}`);
    }
    versions.add(version);

    const rawContent = await readFile(`${directory.replace(/[\\/]+$/u, '')}/${fileName}`, 'utf8');
    const content = rawContent.replace(/\r\n/gu, '\n');
    migrations.push({
      version,
      name,
      fileName,
      content,
      checksum: createHash('sha256').update(content, 'utf8').digest('hex'),
      conditional: CONDITIONAL_MIGRATION_VERSIONS.includes(version),
    });
  }

  migrations.sort((left, right) => left.version.localeCompare(right.version));
  return migrations;
}

/**
 * 确保迁移版本表存在。
 *
 * @param pool 连接池。
 */
async function ensureMigrationsTable(pool: Pool): Promise<void> {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS ${SCHEMA_MIGRATIONS_TABLE} (
      version text PRIMARY KEY,
      name text NOT NULL,
      checksum text NOT NULL,
      applied_at timestamptz NOT NULL DEFAULT now(),
      duration_ms integer NOT NULL DEFAULT 0 CHECK (duration_ms >= 0)
    )
  `);
}

/**
 * 读取已应用迁移。
 *
 * @param executor 连接池或连接。
 * @returns 已应用迁移（按版本排序）；版本表不存在时返回空数组。
 */
async function readAppliedMigrations(executor: Pick<Pool, 'query'>): Promise<AppliedMigration[]> {
  const exists = await executor.query<{ regclass: string | null }>(
    'SELECT to_regclass($1)::text AS regclass',
    [SCHEMA_MIGRATIONS_TABLE],
  );
  if (exists.rows[0]?.regclass === null) {
    return [];
  }
  const result = await executor.query<{
    version: string;
    name: string;
    checksum: string;
    applied_at: Date | string;
    duration_ms: number;
  }>(
    `SELECT version, name, checksum, applied_at, duration_ms
       FROM ${SCHEMA_MIGRATIONS_TABLE}
      ORDER BY version`,
  );
  return result.rows.map((row) => ({
    version: row.version,
    name: row.name,
    checksum: row.checksum,
    appliedAt: new Date(row.applied_at).toISOString(),
    durationMs: row.duration_ms,
  }));
}

/**
 * 计算状态：已应用 vs 磁盘文件，输出漂移问题与待执行迁移。
 *
 * @param applied 已应用记录。
 * @param migrations 磁盘迁移列表。
 * @param embeddingEnabled 条件迁移开关。
 * @returns 状态快照。
 */
function buildStatus(
  applied: readonly AppliedMigration[],
  migrations: readonly MigrationFile[],
  embeddingEnabled: boolean,
): MigrationStatus {
  const issues: string[] = [];
  const migrationByVersion = new Map(migrations.map((migration) => [migration.version, migration]));
  const appliedByVersion = new Map(applied.map((record) => [record.version, record]));

  for (const record of applied) {
    const file = migrationByVersion.get(record.version);
    if (!file) {
      issues.push(`已应用迁移在仓库中缺失：${record.version}_${record.name}`);
      continue;
    }
    if (file.checksum !== record.checksum) {
      issues.push(`迁移校验和不一致（禁止修改已发布迁移）：${file.fileName}`);
    }
  }

  const skipped: MigrationFile[] = [];
  const pending: MigrationFile[] = [];
  for (const file of migrations) {
    if (appliedByVersion.has(file.version)) {
      continue;
    }
    if (file.conditional && !embeddingEnabled) {
      skipped.push(file);
      continue;
    }
    pending.push(file);
  }

  const appliedVersions = applied.map((record) => Number.parseInt(record.version, 10));
  const currentVersion =
    appliedVersions.length === 0 ? null : Math.max(...appliedVersions);

  return {
    currentVersion,
    applied,
    pending,
    skipped,
    issues,
    ok: issues.length === 0 && pending.length === 0,
  };
}

/**
 * 执行未应用的迁移。
 *
 * @remarks 整个运行过程持有 `guiwei:migrate` 会话级 advisory lock；每条迁移在独立事务中执行，
 * 成功后写入版本表。条件迁移在能力关闭时跳过（不写版本表，开关开启后仍可补执行）。
 *
 * @param pool 连接池。
 * @param options 目录、条件迁移开关与进度回调。
 * @returns 执行结果。
 * @throws {@link MigrationError} 任一迁移失败、可重入校验失败或版本漂移时抛出。
 */
export async function applyMigrations(
  pool: Pool,
  options: MigrationRunOptions = {},
): Promise<MigrationRunResult> {
  const directory = options.directory ?? MIGRATIONS_DIRECTORY;
  const embeddingEnabled = options.embeddingEnabled ?? false;
  const onProgress = options.onProgress;

  return withPoolClient(pool, (client) =>
    withSessionAdvisoryLock(client, ADVISORY_LOCK_NAMESPACES.migrations, async () => {
      await client.query(`
        CREATE TABLE IF NOT EXISTS ${SCHEMA_MIGRATIONS_TABLE} (
          version text PRIMARY KEY,
          name text NOT NULL,
          checksum text NOT NULL,
          applied_at timestamptz NOT NULL DEFAULT now(),
          duration_ms integer NOT NULL DEFAULT 0 CHECK (duration_ms >= 0)
        )
      `);

      const migrations = await loadMigrations(directory);
      const status = buildStatus(await readAppliedMigrations(client), migrations, embeddingEnabled);
      if (status.issues.length > 0) {
        throw new MigrationError(`迁移状态校验失败：\n${status.issues.map((issue) => `- ${issue}`).join('\n')}`);
      }
      if (status.skipped.length > 0) {
        onProgress?.(
          `跳过条件迁移（EMBEDDING_ENABLED 关闭）：${status.skipped.map((file) => file.fileName).join(', ')}`,
        );
      }

      const applied: string[] = [];
      for (const migration of status.pending) {
        onProgress?.(`执行迁移 ${migration.fileName} …`);
        const startedAt = process.hrtime.bigint();
        await client.query('BEGIN');
        try {
          await client.query(migration.content);
          const durationMs = Math.round(Number(process.hrtime.bigint() - startedAt) / 1_000_000);
          await client.query(
            `INSERT INTO ${SCHEMA_MIGRATIONS_TABLE} (version, name, checksum, duration_ms)
             VALUES ($1, $2, $3, $4)`,
            [migration.version, migration.name, migration.checksum, durationMs],
          );
          await client.query('COMMIT');
          applied.push(migration.version);
          onProgress?.(`迁移完成 ${migration.fileName}（${durationMs}ms）`);
        } catch (error) {
          await client.query('ROLLBACK').catch(() => undefined);
          const record =
            typeof error === 'object' && error !== null
              ? (error as { code?: unknown; message?: unknown })
              : {};
          const code = typeof record.code === 'string' ? ` [${record.code}]` : '';
          const message = typeof record.message === 'string' ? record.message : String(error);
          throw new MigrationError(
            `迁移失败：${migration.fileName}${code} ${message}`,
            migration.version,
            error,
          );
        }
      }

      return {
        applied,
        alreadyApplied: status.applied.filter((record) =>
          migrations.some((file) => file.version === record.version),
        ).map((record) => record.version),
        skipped: status.skipped.map((file) => file.version),
      };
    }),
  );
}

/**
 * 读取迁移状态（不执行迁移）。
 *
 * @param pool 连接池。
 * @param options 目录与条件迁移开关。
 * @returns 状态快照；不抛异常（读取失败以 issues 报告）。
 */
export async function getMigrationStatus(
  pool: Pool,
  options: Pick<MigrationRunOptions, 'directory' | 'embeddingEnabled'> = {},
): Promise<MigrationStatus> {
  const directory = options.directory ?? MIGRATIONS_DIRECTORY;
  const embeddingEnabled = options.embeddingEnabled ?? false;
  const migrations = await loadMigrations(directory);
  let applied: AppliedMigration[] = [];
  let readError: string | undefined;
  try {
    applied = await readAppliedMigrations(pool);
  } catch (error) {
    readError = error instanceof Error ? error.message : String(error);
  }
  const status = buildStatus(applied, migrations, embeddingEnabled);
  if (readError) {
    return {
      ...status,
      issues: [...status.issues, `读取迁移版本表失败：${readError}`],
      ok: false,
    };
  }
  return status;
}

/**
 * 校验数据库 schema 已达到当前代码期望的迁移版本。
 *
 * @remarks API/Worker 启动与 `/readyz` 使用：存在待执行迁移、版本漂移或读取失败时抛错，
 * 由调用方决定拒绝启动/返回 503。
 *
 * @param pool 连接池。
 * @param options 目录与条件迁移开关。
 * @throws {@link MigrationError} 状态不健康时抛出，消息列出待执行/漂移项。
 */
export async function assertMigrationsCurrent(
  pool: Pool,
  options: Pick<MigrationRunOptions, 'directory' | 'embeddingEnabled'> = {},
): Promise<MigrationStatus> {
  const status = await getMigrationStatus(pool, options);
  if (!status.ok) {
    const lines = [
      ...status.issues,
      ...status.pending.map((file) => `待执行迁移：${file.fileName}`),
    ];
    throw new MigrationError(`数据库迁移未就绪：\n${lines.map((line) => `- ${line}`).join('\n')}`);
  }
  return status;
}

export { ensureMigrationsTable };
