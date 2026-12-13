#!/usr/bin/env node
/**
 * 迁移检查器：校验迁移清单、命名、顺序、校验和与运行器兼容性，并提示空库预演。
 *
 * 职责：在 `ops test --profile db` 迁移前打印检查提示，也可由开发者单独执行：
 * 1. 文件名必须是 `NNNN_<slug>.sql`，编号从 `0001` 连续、无重复；
 * 2. 迁移正文不得包含运行器事务内无法执行或破坏“单迁移单事务”的语句
 *    （`CREATE INDEX CONCURRENTLY`、顶层 `BEGIN;`/`COMMIT;`/`ROLLBACK;`）；
 * 3. 可选传入数据库连接串时，与 `schema_migrations` 对比校验和与清单：
 *    已应用迁移被修改、仓库缺失已应用迁移即为错误；
 * 4. 输出破坏性语句提示（删除/改类型/rename/无 WHERE 改数），提示按迁移检查单处理。
 *
 * 边界：只读扫描与只读查询；不执行迁移、不改数据库、不生成文件、不阻断其他门禁。
 * 本脚本是提示面，不是第二套迁移执行器；实际执行仍由官方运行器（`ops` 迁移包）负责。
 *
 * 依赖方向：Node 内置模块与仓库 devDependency `pg`；被 `scripts/ci/db-session.mjs`
 * 以子进程调用，不导入 `scripts/ci` 编排层。
 *
 * 关键不变量：
 * - 硬错误（命名/编号/运行器不兼容/校验和漂移）退出 1；破坏性语句只告警，退出 0；
 *   `--strict` 时告警也退出 1；
 * - 注释不参与语句扫描（注释里的示例不能误报）；
 * - 校验和口径与运行器一致：CRLF 归一化为 LF 后的 SHA-256；
 * - 连接串密码在日志与错误中一律脱敏。
 *
 * 用法：
 *   node scripts/db/migration-check.mjs [--dir <path>] [--database-url <url>]
 *       [--strict] [--json]
 *
 * 环境变量：`GUIWEI_MIGRATION_CHECK_DATABASE_URL` > `DATABASE_URL`。
 * 退出码：0 通过（可含告警）；1 硬错误（或 --strict 下的告警）；2 用法错误。
 */

import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { isAbsolute, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import pg from 'pg';

const { Client } = pg;

/** 仓库根目录：本模块位于 `<repo>/scripts/db/`。 */
const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url)).replace(/\/$/u, '');
/** 默认迁移目录（相对仓库根）。 */
const DEFAULT_MIGRATIONS_DIR = 'packages/backend/migrations';
/** 迁移文件名规则：与运行器一致。 */
const MIGRATION_FILE_PATTERN = /^(\d{4})_([a-z0-9_]+)\.sql$/u;
/** 退出码约定。 */
const EXIT = Object.freeze({ OK: 0, FAIL: 1, USAGE: 2 });

/** 输出一行到 stderr（人类模式）。 */
function log(message) {
  process.stderr.write(`[migration-check] ${message}\n`);
}

/** 用法错误：退出码 2。 */
class UsageError extends Error {}

/** 把连接串中的密码替换为 `***`。 */
function redactDatabaseUrl(url) {
  try {
    const parsed = new URL(url);
    if (parsed.password) parsed.password = '***';
    return parsed.toString();
  } catch {
    return '<无法解析的连接串>';
  }
}

/** 解析命令行参数。 */
function parseArgs(argv) {
  const options = { directory: DEFAULT_MIGRATIONS_DIR, databaseUrl: null, strict: false, json: false };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--dir') {
      const value = argv[index + 1];
      if (value === undefined || value.startsWith('--')) throw new UsageError('--dir 需要一个目录参数');
      options.directory = value;
      index += 1;
    } else if (arg === '--database-url') {
      const value = argv[index + 1];
      if (value === undefined || value.startsWith('--')) throw new UsageError('--database-url 需要一个连接串参数');
      options.databaseUrl = value;
      index += 1;
    } else if (arg === '--strict') {
      options.strict = true;
    } else if (arg === '--json') {
      options.json = true;
    } else if (arg === '--help' || arg === '-h') {
      throw new UsageError(
        '用法：node scripts/db/migration-check.mjs [--dir <path>] [--database-url <url>] [--strict] [--json]',
      );
    } else {
      throw new UsageError(`未知参数：${arg}`);
    }
  }
  return options;
}

/** 把 SQL 注释替换为等长空白并保留换行，使行号与原文一致。 */
function stripSqlComments(sql) {
  const blockComments = sql.replace(/\/\*[\s\S]*?\*\//gu, (match) => match.replace(/[^\n]/gu, ' '));
  return blockComments.replace(/--[^\n]*/gu, (match) => ' '.repeat(match.length));
}

/** 计算迁移校验和：与运行器一致，CRLF 归一化为 LF 后取 SHA-256。 */
function computeChecksum(content) {
  return createHash('sha256').update(content.replace(/\r\n/gu, '\n'), 'utf8').digest('hex');
}

/** 在扫描文本中定位命中位置的行号。 */
function lineOf(content, index) {
  return content.slice(0, index).split('\n').length;
}

/** 运行器事务内不兼容、或破坏单迁移单事务语义的硬错误模式。 */
const HARD_ERROR_PATTERNS = Object.freeze([
  {
    pattern: /\bCONCURRENTLY\b/iu,
    label: 'CONCURRENTLY',
    detail: '运行器在事务内执行迁移，不得包含 CONCURRENTLY；需要时先扩展运行器的非事务模式并单独立项',
  },
  {
    pattern: /^[ \t]*(?:BEGIN|START\s+TRANSACTION|COMMIT|ROLLBACK|SAVEPOINT|RELEASE\s+SAVEPOINT)[ \t]*;/imu,
    label: '顶层事务控制',
    detail: '迁移本身由运行器包在独立事务内，不得出现顶层 BEGIN/COMMIT/ROLLBACK/SAVEPOINT',
  },
]);

/** 破坏性/数据变更语句提示模式；均只告警，提醒按迁移检查单第 5 项处理。 */
const WARNING_PATTERNS = Object.freeze([
  { pattern: /\bDROP\s+(?:TABLE|COLUMN|INDEX|CONSTRAINT|TYPE|SCHEMA|EXTENSION)\b/iu, label: '删除对象' },
  { pattern: /\bTRUNCATE\b/iu, label: '清空表' },
  { pattern: /\bALTER\s+COLUMN\s+\w+\s+TYPE\b/iu, label: '修改列类型' },
  { pattern: /\bRENAME\s+(?:TO|COLUMN)\b/iu, label: '重命名' },
  { pattern: /\bSET\s+NOT\s+NULL\b/iu, label: '收紧非空约束' },
  { pattern: /\bDELETE\s+FROM\b/iu, label: '删除数据' },
  { pattern: /\bUPDATE\s+[a-z_"]+\s+SET\b/iu, label: '更新数据' },
]);

/** 逐文件做命名、顺序、静态语句扫描。 */
function inspectMigrationFiles(fileNames, loaded) {
  const errors = [];
  const warnings = [];
  const infos = [];
  const versions = new Map();

  for (const fileName of fileNames) {
    const match = MIGRATION_FILE_PATTERN.exec(fileName);
    if (match === null) {
      errors.push({ fileName, message: '迁移文件名不符合 NNNN_<slug>.sql 规则' });
      continue;
    }
    const version = match[1];
    if (versions.has(version)) {
      errors.push({ fileName, message: `迁移版本重复：${version}（已由 ${versions.get(version)} 使用）` });
    } else {
      versions.set(version, fileName);
    }
  }

  const sortedVersions = [...versions.keys()].sort();
  for (let index = 0; index < sortedVersions.length; index += 1) {
    const expected = String(index + 1).padStart(4, '0');
    const actual = sortedVersions[index];
    if (actual !== expected) {
      errors.push({
        fileName: versions.get(actual),
        message: `迁移版本不连续：期望 ${expected}，实际 ${actual}（必须从 0001 连续编号）`,
      });
      break;
    }
  }

  for (const migration of loaded) {
    const scanned = stripSqlComments(migration.content);
    for (const rule of HARD_ERROR_PATTERNS) {
      const match = rule.pattern.exec(scanned);
      if (match === null) continue;
      errors.push({
        fileName: migration.fileName,
        line: lineOf(scanned, match.index),
        message: `${rule.label}：${rule.detail}`,
      });
    }
    const seenWarnings = new Set();
    for (const rule of WARNING_PATTERNS) {
      const match = rule.pattern.exec(scanned);
      if (match === null || seenWarnings.has(rule.label)) continue;
      seenWarnings.add(rule.label);
      warnings.push({
        fileName: migration.fileName,
        line: lineOf(scanned, match.index),
        message: `${rule.label}：按迁移检查单确认 expand→contract、备份与引用处理`,
      });
    }
    if (/\bNOT\s+VALID\b/iu.test(scanned)) {
      // 同一迁移内先 NOT VALID 再 VALIDATE 是升级路径的兼容写法；只有未在同一文件内
      // VALIDATE 的约束才需要在后续迁移处理。
      const validatedInFile = /\bVALIDATE\s+CONSTRAINT\b/iu.test(scanned);
      infos.push({
        fileName: migration.fileName,
        message: validatedInFile
          ? '含 NOT VALID 约束：已在同一迁移内 VALIDATE'
          : '含 NOT VALID 约束：需在后续迁移中 VALIDATE',
      });
    }
  }

  return { errors, warnings, infos, versions: sortedVersions };
}

/** 可选：与数据库 `schema_migrations` 对比校验和与清单。 */
async function compareWithDatabase(options, loaded, errors, infos) {
  const databaseUrl =
    options.databaseUrl ??
    process.env['GUIWEI_MIGRATION_CHECK_DATABASE_URL'] ??
    process.env['DATABASE_URL'] ??
    '';
  if (databaseUrl.trim().length === 0) {
    infos.push({ message: '未提供数据库连接串：跳过“已应用迁移校验和”对比（运行器仍会在迁移时强制校验）' });
    return null;
  }
  if (!/^postgres(?:ql)?:\/\//u.test(databaseUrl)) {
    throw new UsageError('数据库连接串必须以 postgres:// 或 postgresql:// 开头');
  }
  const client = new Client({
    connectionString: databaseUrl,
    application_name: 'guiwei-migration-check',
    statement_timeout: 15_000,
    connectionTimeoutMillis: 10_000,
  });
  try {
    await client.connect();
    await client.query('SET default_transaction_read_only = on');
    const exists = await client.query('SELECT to_regclass($1)::text AS regclass', ['schema_migrations']);
    if (exists.rows[0]?.regclass === null) {
      infos.push({ message: '数据库尚未初始化（schema_migrations 不存在）：跳过已应用迁移对比' });
      return { databaseUrl, appliedCount: 0 };
    }
    const applied = (
      await client.query('SELECT version, name, checksum FROM schema_migrations ORDER BY version')
    ).rows;
    const byVersion = new Map(loaded.map((migration) => [migration.version, migration]));
    const appliedVersions = new Set(applied.map((row) => String(row.version)));
    for (const row of applied) {
      const migration = byVersion.get(String(row.version));
      if (migration === undefined) {
        errors.push({
          fileName: `schema_migrations:${row.version}`,
          message: `已应用迁移在仓库中缺失：${row.version}_${row.name}`,
        });
        continue;
      }
      if (migration.checksum !== row.checksum) {
        errors.push({
          fileName: migration.fileName,
          message: '迁移校验和不一致（禁止修改已发布迁移：先回滚仓库改动，前向修复另写新迁移）',
        });
      }
    }
    const pending = loaded.filter((migration) => !appliedVersions.has(migration.version));
    if (pending.length > 0) {
      infos.push({
        message: `数据库待应用迁移：${pending.map((migration) => migration.fileName).join('、')}`,
      });
    }
    return { databaseUrl, appliedCount: applied.length };
  } finally {
    await client.end().catch(() => undefined);
  }
}

/** 主流程；返回进程退出码。 */
async function main() {
  let options;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (error) {
    log(error instanceof Error ? error.message : String(error));
    return EXIT.USAGE;
  }

  const directory = isAbsolute(options.directory)
    ? options.directory
    : resolve(REPO_ROOT, options.directory);

  let fileNames;
  try {
    fileNames = (await readdir(directory)).filter((name) => name.endsWith('.sql')).sort();
  } catch (error) {
    log(`无法读取迁移目录：${directory}（${error instanceof Error ? error.message : String(error)}）`);
    return EXIT.USAGE;
  }
  if (fileNames.length === 0) {
    log(`迁移目录为空：${directory}`);
    return EXIT.FAIL;
  }

  const loaded = [];
  for (const fileName of fileNames) {
    const content = await readFile(`${directory}/${fileName}`, 'utf8');
    loaded.push({
      fileName,
      content,
      checksum: computeChecksum(content),
      version: (MIGRATION_FILE_PATTERN.exec(fileName) ?? [])[1] ?? null,
    });
  }

  const { errors, warnings, infos, versions } = inspectMigrationFiles(fileNames, loaded);
  let database = null;
  try {
    database = await compareWithDatabase(options, loaded, errors, infos);
  } catch (error) {
    log(error instanceof Error ? error.message : String(error));
    return EXIT.USAGE;
  }

  const latest = versions[versions.length - 1] ?? '无';
  const fatal = errors.length > 0 || (options.strict && warnings.length > 0);

  if (options.json) {
    process.stdout.write(
      `${JSON.stringify(
        {
          ok: !fatal,
          directory: directory.replace(REPO_ROOT, '<repo>'),
          migrationCount: fileNames.length,
          latestVersion: latest,
          checksumsVerified: database !== null,
          errors,
          warnings,
          infos,
        },
        null,
        2,
      )}\n`,
    );
  } else {
    log(`迁移目录：${directory.replace(REPO_ROOT, '<repo>')}`);
    log(`迁移数量：${fileNames.length}；最新版本：${latest}；编号连续：${versions.length === fileNames.length ? '是' : '见错误'}`);
    if (database !== null) log(`已应用迁移对比：${database.appliedCount} 条（${redactDatabaseUrl(database.databaseUrl)}）`);
    for (const error of errors) {
      log(`ERROR ${error.fileName}${error.line ? `:${error.line}` : ''} ${error.message}`);
    }
    for (const warning of warnings) {
      log(`WARN  ${warning.fileName}${warning.line ? `:${warning.line}` : ''} ${warning.message}`);
    }
    for (const info of infos) log(`INFO  ${info.message}`);
    log('空库预演：结构变更提交前执行 ops test --profile db（空库 0001→latest + 幂等复跑 + schema 快照 + 对账）');
    log(fatal ? `结果：存在 ${errors.length} 个硬错误${options.strict ? `、${warnings.length} 个告警` : ''}` : '结果：通过（告警按迁移检查单人工确认）');
  }

  return fatal ? EXIT.FAIL : EXIT.OK;
}

main().then(
  (code) => {
    process.exitCode = code;
  },
  (error) => {
    log(`未处理异常：${error instanceof Error ? (error.stack ?? error.message) : String(error)}`);
    process.exitCode = EXIT.FAIL;
  },
);
