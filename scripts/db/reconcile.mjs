#!/usr/bin/env node
/**
 * 数据库不变量对账执行器：依次执行 `scripts/db/reconcile/NN_*.sql`。
 *
 * 职责：按文件名顺序执行 7 条不变量（01–06 + 标签域 07a–07g，共 13 个）只读检查 SQL，
 * 把每个非 0 计数打印为 `check<TAB>计数`，供 `ops test --profile db`（空库必须全 0）
 * 与 `ops doctor`（活库差异只报 WARN）共用。
 *
 * 边界：只执行 `SELECT` 类检查；不生成 SQL、不修数据、不建表、不写文件、不执行迁移。
 * 连接串只指向调用方给出的数据库（db profile 为一次性库，doctor 为活库），不猜测环境。
 *
 * 依赖方向：Node 内置模块与仓库 devDependency `pg`；不导入 `scripts/ci` 编排层，
 * 也不被业务代码导入。
 *
 * 关键不变量：
 * - 会话级 `default_transaction_read_only=on`：任何写语句立即失败，而不是静默生效；
 * - 无差异时 stdout 为空且退出 0；有差异打印 `check<TAB>计数` 并退出 1；
 * - 连接串密码在日志与错误中一律脱敏；SQL 执行失败按其本身退出码语义 fail-loud；
 * - 检查文件集合与顺序由 SQL 目录决定，脚本不维护第二份清单；
 * - 目标库 schema < 0028（无 `public.codes`）时跳过 07a–07g 并输出
 *   `reconcile.skipped=label-domain(pre-0028)`，不判失败（覆盖旧备份恢复库）。
 *
 * 用法：
 *   node scripts/db/reconcile.mjs [--database-url <url>] [--json] [--verbose]
 *
 * 环境变量：`GUIWEI_RECONCILE_DATABASE_URL` > `DATABASE_URL`。
 * 退出码：0 无差异；1 有差异；2 用法/连接/SQL 执行错误。
 */

import { readdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

import pg from 'pg';

const { Client } = pg;

/** 仓库根目录：本模块位于 `<repo>/scripts/db/`。 */
const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url)).replace(/\/$/u, '');
/** 检查 SQL 目录；文件即清单，按文件名排序执行。 */
const SQL_DIRECTORY = fileURLToPath(new URL('./reconcile/', import.meta.url)).replace(/\/$/u, '');
/** 退出码约定。 */
const EXIT = Object.freeze({ OK: 0, VIOLATION: 1, ERROR: 2 });
/** 单条检查 SQL 的语句超时；只读统计不应长时间占用活库。 */
const STATEMENT_TIMEOUT = '30s';
/** 等锁超时；避免对账阻塞正常写入。 */
const LOCK_TIMEOUT = '5s';

/** 输出一行到 stderr；stdout 只保留检查结果，便于 `ops doctor`/db profile 解析。 */
function log(message) {
  process.stderr.write(`[reconcile] ${message}\n`);
}

/** 输出错误到 stderr。 */
function logError(message) {
  process.stderr.write(`[reconcile] ${message}\n`);
}

/** 把连接串中的密码替换为 `***`，用于日志与错误。 */
function redactDatabaseUrl(url) {
  try {
    const parsed = new URL(url);
    if (parsed.password) parsed.password = '***';
    return parsed.toString();
  } catch {
    return '<无法解析的连接串>';
  }
}

/** 解析命令行参数；未知参数按用法错误退出 2。 */
function parseArgs(argv) {
  const options = { databaseUrl: null, json: false, verbose: false };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--database-url') {
      const value = argv[index + 1];
      if (value === undefined || value.startsWith('--')) {
        throw new UsageError('--database-url 需要一个连接串参数');
      }
      options.databaseUrl = value;
      index += 1;
    } else if (arg === '--json') {
      options.json = true;
    } else if (arg === '--verbose') {
      options.verbose = true;
    } else if (arg === '--help' || arg === '-h') {
      throw new UsageError('用法：node scripts/db/reconcile.mjs [--database-url <url>] [--json] [--verbose]');
    } else {
      throw new UsageError(`未知参数：${arg}`);
    }
  }
  return options;
}

/** 用法错误：以退出码 2 结束，不连数据库。 */
class UsageError extends Error {}

/** 解析目标数据库连接串：显式参数优先，其次环境变量。 */
function resolveDatabaseUrl(options) {
  const url =
    options.databaseUrl ??
    process.env['GUIWEI_RECONCILE_DATABASE_URL'] ??
    process.env['DATABASE_URL'] ??
    '';
  if (url.trim().length === 0) {
    throw new UsageError(
      '缺少数据库连接串：传 --database-url 或设置 GUIWEI_RECONCILE_DATABASE_URL / DATABASE_URL',
    );
  }
  if (!/^postgres(?:ql)?:\/\//u.test(url)) {
    throw new UsageError('数据库连接串必须以 postgres:// 或 postgresql:// 开头');
  }
  return url;
}

/** 读取检查 SQL 文件，按文件名升序返回。 */
async function loadCheckFiles() {
  let entries;
  try {
    entries = await readdir(SQL_DIRECTORY, { withFileTypes: true });
  } catch (error) {
    throw new Error(`无法读取检查 SQL 目录：${SQL_DIRECTORY.replace(REPO_ROOT, '<repo>')}（${error.message}）`);
  }
  const files = entries
    .filter((entry) => entry.isFile() && /^\d{2}[a-z]?_[a-z0-9_]+\.sql$/u.test(entry.name))
    .map((entry) => entry.name)
    .sort();
  if (files.length === 0) {
    throw new Error(`检查 SQL 目录为空：${SQL_DIRECTORY.replace(REPO_ROOT, '<repo>')}`);
  }
  const contents = [];
  for (const fileName of files) {
    contents.push({ fileName, sql: await readFile(`${SQL_DIRECTORY}/${fileName}`, 'utf8') });
  }
  return contents;
}

/** 校验单条查询返回结构必须是 `{check, n}` 行。 */
function validateRows(fileName, rows) {
  for (const row of rows) {
    const keys = Object.keys(row);
    if (!keys.includes('check') || !keys.includes('n')) {
      throw new Error(`检查文件 ${fileName} 返回了非 {check, n} 结构：${JSON.stringify(row).slice(0, 200)}`);
    }
    const count = Number(row.n);
    if (!Number.isFinite(count) || count < 0) {
      throw new Error(`检查文件 ${fileName} 的计数非法：${JSON.stringify(row).slice(0, 200)}`);
    }
  }
}

/** 执行全部检查，返回违反项（空数组即通过）。 */
async function runChecks(options) {
  const databaseUrl = resolveDatabaseUrl(options);
  const files = await loadCheckFiles();
  const client = new Client({
    connectionString: databaseUrl,
    application_name: 'guiwei-db-reconcile',
    statement_timeout: 30_000,
    connectionTimeoutMillis: 10_000,
  });
  try {
    await client.connect();
    await client.query('SET default_transaction_read_only = on');
    await client.query(`SET statement_timeout = '${STATEMENT_TIMEOUT}'`);
    await client.query(`SET lock_timeout = '${LOCK_TIMEOUT}'`);
    if (options.verbose) {
      log(`数据库：${redactDatabaseUrl(databaseUrl)}`);
      log(`检查文件：${files.map((file) => file.fileName).join('、')}`);
    }
    // pre-0028 备份恢复库没有标签域：跳过 07a–07g，只报告跳过原因，不判失败。
    const labelDomainProbe = await client.query(
      "SELECT to_regclass('public.codes') IS NOT NULL AS present",
    );
    const labelDomainPresent = labelDomainProbe.rows[0]?.present === true;
    const skipped = labelDomainPresent
      ? []
      : files.filter((file) => file.fileName.startsWith('07')).map((file) => file.fileName);
    const effectiveFiles = skipped.length > 0
      ? files.filter((file) => !skipped.includes(file.fileName))
      : files;
    if (skipped.length > 0) {
      log(`跳过标签域检查（pre-0028 无 public.codes）：${skipped.join('、')}`);
    }
    const violations = [];
    for (const file of effectiveFiles) {
      let rows;
      try {
        rows = (await client.query(file.sql)).rows;
      } catch (error) {
        throw new Error(
          `执行 ${file.fileName} 失败：${error instanceof Error ? error.message : String(error)}`,
        );
      }
      validateRows(file.fileName, rows);
      for (const row of rows) {
        violations.push({ file: file.fileName, check: String(row.check), count: Number(row.n) });
      }
    }
    return { files: effectiveFiles, skipped, violations };
  } finally {
    await client.end().catch(() => undefined);
  }
}

/** 主流程：执行并输出结果；返回值即进程退出码。 */
async function main() {
  let options;
  let result;
  try {
    options = parseArgs(process.argv.slice(2));
    result = await runChecks(options);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logError(message);
    if (options?.verbose) {
      const databaseUrl =
        options.databaseUrl ??
        process.env['GUIWEI_RECONCILE_DATABASE_URL'] ??
        process.env['DATABASE_URL'] ??
        '';
      if (databaseUrl) logError(`目标：${redactDatabaseUrl(databaseUrl)}`);
    }
    return EXIT.ERROR;
  }

  if (options.json) {
    process.stdout.write(
      `${JSON.stringify(
        {
          ok: result.violations.length === 0,
          files: result.files.map((file) => file.fileName),
          skipped: result.skipped,
          labelDomain: result.skipped.length > 0 ? 'pre-0028' : 'present',
          violations: result.violations,
        },
        null,
        2,
      )}\n`,
    );
  } else {
    if (result.skipped.length > 0) {
      process.stdout.write('reconcile.skipped=label-domain(pre-0028)\n');
    }
    for (const violation of result.violations) {
      process.stdout.write(`${violation.check}\t${violation.count}\n`);
    }
  }

  if (result.violations.length > 0) {
    logError(
      `发现 ${result.violations.length} 项差异（${result.files.length} 个检查文件中的 ${
        new Set(result.violations.map((violation) => violation.file)).size
      } 个）：只报计数，不自动修数据`,
    );
    return EXIT.VIOLATION;
  }
  if (options.verbose) log(`通过：${result.files.length} 个检查文件、0 项差异`);
  return EXIT.OK;
}

main().then(
  (code) => {
    process.exitCode = code;
  },
  (error) => {
    logError(`未处理异常：${error instanceof Error ? (error.stack ?? error.message) : String(error)}`);
    process.exitCode = EXIT.ERROR;
  },
);
