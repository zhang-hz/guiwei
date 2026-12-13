#!/usr/bin/env node
/**
 * 数据库 Schema 快照导出器：从 PostgreSQL `pg_catalog` 只读生成
 * `docs/architecture/backend/schema.generated.md`。
 *
 * 职责：导出表、列（类型/可空/默认值/注释）、主键/唯一/CHECK/外键约束（含 NOT VALID
 * 状态）、索引，生成确定性 Markdown 快照；`--check` 与提交快照逐字节比较，用于
 * `ops test --profile db` 的空库结构门禁。
 *
 * 边界：只读系统目录，不连接业务代码、不执行迁移、不修改数据库；不替代迁移文件
 * （DDL 事实来源仍是 `packages/backend/migrations/`）；不导出 `schema_migrations`
 * 运行器表，也不导出角色/权限/扩展等环境对象。
 *
 * 依赖方向：Node 内置模块与仓库 devDependency `pg`；被 `scripts/ci/db-session.mjs`
 * 以子进程调用，不导入 `scripts/ci` 编排层。
 *
 * 关键不变量：
 * - 快照只由数据库当前结构决定，排序规则固定（表名、列序号、约束名、索引名），同一
 *   schema 多次生成字节一致；不含时间戳、主机名或连接串；
 * - 连接串密码在日志与错误中一律脱敏；
 * - `--check` 只读提交快照，缺失或任何差异都以退出码 1 失败（不自动改写）；
 * - 会话级只读：任何写语句立即失败。
 *
 * 用法：
 *   node scripts/db/schema-export.mjs [--write|--check|--stdout]
 *       [--database-url <url>] [--output <path>]
 *
 * 环境变量：`GUIWEI_SCHEMA_DATABASE_URL` > `DATABASE_URL`。
 * 退出码：0 成功/一致；1 快照漂移或执行失败；2 用法错误。
 */

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import pg from 'pg';

const { Client } = pg;

/** 仓库根目录：本模块位于 `<repo>/scripts/db/`。 */
const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url)).replace(/\/$/u, '');
/** 默认快照路径（相对仓库根）。 */
const DEFAULT_OUTPUT = 'docs/architecture/backend/schema.generated.md';
/** 运行器版本表；属于基础设施，不进入业务 schema 快照。 */
const RUNNER_TABLE = 'schema_migrations';
/** 退出码约定。 */
const EXIT = Object.freeze({ OK: 0, FAIL: 1, USAGE: 2 });
/** 语句超时；只读目录查询。 */
const STATEMENT_TIMEOUT = '30s';

/** 输出一行到 stderr；stdout 只用于 `--stdout` 模式。 */
function log(message) {
  process.stderr.write(`[schema-export] ${message}\n`);
}

/** 用法错误：以退出码 2 结束。 */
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
  const options = { mode: 'write', databaseUrl: null, output: DEFAULT_OUTPUT };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--write') {
      options.mode = 'write';
    } else if (arg === '--check') {
      options.mode = 'check';
    } else if (arg === '--stdout') {
      options.mode = 'stdout';
    } else if (arg === '--database-url' || arg === '--output') {
      const value = argv[index + 1];
      if (value === undefined || value.startsWith('--')) {
        throw new UsageError(`${arg} 需要一个参数`);
      }
      if (arg === '--database-url') options.databaseUrl = value;
      else options.output = value;
      index += 1;
    } else if (arg === '--help' || arg === '-h') {
      throw new UsageError(
        '用法：node scripts/db/schema-export.mjs [--write|--check|--stdout] [--database-url <url>] [--output <path>]',
      );
    } else {
      throw new UsageError(`未知参数：${arg}`);
    }
  }
  return options;
}

/** 解析目标数据库连接串：显式参数优先，其次环境变量。 */
function resolveDatabaseUrl(options) {
  const url =
    options.databaseUrl ??
    process.env['GUIWEI_SCHEMA_DATABASE_URL'] ??
    process.env['DATABASE_URL'] ??
    '';
  if (url.trim().length === 0) {
    throw new UsageError(
      '缺少数据库连接串：传 --database-url 或设置 GUIWEI_SCHEMA_DATABASE_URL / DATABASE_URL',
    );
  }
  if (!/^postgres(?:ql)?:\/\//u.test(url)) {
    throw new UsageError('数据库连接串必须以 postgres:// 或 postgresql:// 开头');
  }
  return url;
}

/** 表、列、约束、索引的系统目录查询；全部只读、结果排序固定。 */
const TABLES_SQL = `
  SELECT c.relname AS name, obj_description(c.oid, 'pg_class') AS comment
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname = 'public'
     AND c.relkind = 'r'
     AND c.relname <> '${RUNNER_TABLE}'
   ORDER BY c.relname
`;

const COLUMNS_SQL = `
  SELECT c.relname AS table_name,
         a.attnum AS position,
         a.attname AS name,
         format_type(a.atttypid, a.atttypmod) AS type,
         NOT a.attnotnull AS nullable,
         pg_get_expr(d.adbin, d.adrelid) AS default_expr,
         col_description(a.attrelid, a.attnum) AS comment
    FROM pg_attribute a
    JOIN pg_class c ON c.oid = a.attrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
   WHERE n.nspname = 'public'
     AND c.relkind = 'r'
     AND c.relname <> '${RUNNER_TABLE}'
     AND a.attnum > 0
     AND NOT a.attisdropped
   ORDER BY c.relname, a.attnum
`;

const CONSTRAINTS_SQL = `
  SELECT c.relname AS table_name,
         con.conname AS name,
         con.contype AS type,
         con.convalidated AS validated,
         pg_get_constraintdef(con.oid, true) AS definition
    FROM pg_constraint con
    JOIN pg_class c ON c.oid = con.conrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname = 'public'
     AND c.relkind = 'r'
     AND c.relname <> '${RUNNER_TABLE}'
     AND con.contype IN ('p', 'u', 'c', 'f', 'x')
   ORDER BY c.relname, con.conname
`;

const INDEXES_SQL = `
  SELECT c.relname AS table_name,
         ic.relname AS name,
         pg_get_indexdef(i.indexrelid) AS definition,
         (con.oid IS NOT NULL) AS constraint_backed
    FROM pg_index i
    JOIN pg_class c ON c.oid = i.indrelid
    JOIN pg_class ic ON ic.oid = i.indexrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    -- FK 的 pg_constraint.conindid 指向被引用表的唯一索引；若不限定 contype，
    -- 每个引用该表的 FK 都会让本索引重复输出一次。
    LEFT JOIN pg_constraint con ON con.conindid = i.indexrelid AND con.contype IN ('p', 'u', 'x')
   WHERE n.nspname = 'public'
     AND c.relkind = 'r'
     AND c.relname <> '${RUNNER_TABLE}'
   ORDER BY c.relname, ic.relname
`;

/** 约束类型到中文标签的固定映射。 */
const CONSTRAINT_LABELS = Object.freeze({
  p: '主键',
  u: '唯一',
  c: 'CHECK',
  f: '外键',
  x: '排除',
});

/** 转义 Markdown 表格单元格。 */
function escapeCell(value) {
  return String(value)
    .replace(/\|/gu, '\\|')
    .replace(/\r?\n/gu, ' ')
    .trim();
}

/** 读取数据库结构快照。 */
async function readCatalog(options) {
  const databaseUrl = resolveDatabaseUrl(options);
  const client = new Client({
    connectionString: databaseUrl,
    application_name: 'guiwei-schema-export',
    statement_timeout: 30_000,
    connectionTimeoutMillis: 10_000,
  });
  try {
    await client.connect();
    await client.query('SET default_transaction_read_only = on');
    await client.query(`SET statement_timeout = '${STATEMENT_TIMEOUT}'`);
    // 同一连接顺序执行：pg 的并发 query() 会在客户端里排队并触发弃用告警。
    const tables = await client.query(TABLES_SQL);
    const columns = await client.query(COLUMNS_SQL);
    const constraints = await client.query(CONSTRAINTS_SQL);
    const indexes = await client.query(INDEXES_SQL);
    return {
      databaseUrl,
      tables: tables.rows,
      columns: columns.rows,
      constraints: constraints.rows,
      indexes: indexes.rows,
    };
  } finally {
    await client.end().catch(() => undefined);
  }
}

/** 按表聚合快照；返回确定性排序的渲染模型。 */
function buildModel(catalog) {
  const tableNames = catalog.tables.map((table) => table.name);
  const byTable = new Map(tableNames.map((name) => [name, { name, comment: null, columns: [], constraints: [], indexes: [] }]));
  for (const table of catalog.tables) byTable.get(table.name).comment = table.comment;
  for (const column of catalog.columns) {
    const entry = byTable.get(column.table_name);
    if (entry) entry.columns.push(column);
  }
  for (const constraint of catalog.constraints) {
    const entry = byTable.get(constraint.table_name);
    if (entry) entry.constraints.push(constraint);
  }
  for (const index of catalog.indexes) {
    const entry = byTable.get(index.table_name);
    if (entry) entry.indexes.push(index);
  }
  const tableModels = [...byTable.values()];
  const constraintCounts = { p: 0, u: 0, c: 0, f: 0, x: 0 };
  let notValidated = 0;
  for (const table of tableModels) {
    for (const constraint of table.constraints) {
      constraintCounts[constraint.type] = (constraintCounts[constraint.type] ?? 0) + 1;
      if (!constraint.validated) notValidated += 1;
    }
  }
  return {
    tables: tableModels,
    counts: {
      tables: tableModels.length,
      columns: catalog.columns.length,
      indexes: catalog.indexes.length,
      primaryKeys: constraintCounts.p,
      uniques: constraintCounts.u,
      checks: constraintCounts.c,
      foreignKeys: constraintCounts.f,
      notValidated,
    },
  };
}

/** 生成确定性 Markdown 快照。 */
function renderMarkdown(model) {
  const lines = [];
  lines.push('# 数据库 Schema 快照');
  lines.push('');
  lines.push('> 生成物，禁止手工编辑。由 `node scripts/db/schema-export.mjs` 从运行库 `pg_catalog` 导出。');
  lines.push('> 事实来源：`packages/backend/migrations/NNNN_<slug>.sql` 按目录顺序执行后的结构；');
  lines.push('> 条件迁移 `0011_search_embedding.sql` 在语义检索关闭时不执行，因此其 pgvector 列与索引不在快照内。');
  lines.push('> 校验：`node scripts/db/schema-export.mjs --check` 要求生成结果与本文件逐字节一致，');
  lines.push('> `ops test --profile db` 在空库迁移与幂等复跑之后执行该检查。');
  lines.push('');
  lines.push('## 汇总');
  lines.push('');
  lines.push('| 项 | 数量 |');
  lines.push('|----|------|');
  lines.push(`| 表（不含运行器表 \`${RUNNER_TABLE}\`） | ${model.counts.tables} |`);
  lines.push(`| 列 | ${model.counts.columns} |`);
  lines.push(`| 主键约束 | ${model.counts.primaryKeys} |`);
  lines.push(`| 唯一约束 | ${model.counts.uniques} |`);
  lines.push(`| 外键约束 | ${model.counts.foreignKeys} |`);
  lines.push(`| CHECK 约束 | ${model.counts.checks} |`);
  lines.push(`| 其中 NOT VALID | ${model.counts.notValidated} |`);
  lines.push(`| 索引（含约束支撑索引） | ${model.counts.indexes} |`);
  lines.push('');
  lines.push('## 表清单');
  lines.push('');
  lines.push('| 表 | 列 | 主键 | 唯一 | 外键 | CHECK | 索引 |');
  lines.push('|----|----|------|------|------|-------|------|');
  for (const table of model.tables) {
    const count = (type) => table.constraints.filter((constraint) => constraint.type === type).length;
    lines.push(
      `| \`${table.name}\` | ${table.columns.length} | ${count('p')} | ${count('u')} | ${count('f')} | ${count('c')} | ${table.indexes.length} |`,
    );
  }
  lines.push('');
  lines.push('## 表结构');
  for (const table of model.tables) {
    lines.push('');
    lines.push(`### \`${table.name}\``);
    lines.push('');
    if (table.comment) {
      lines.push(`> ${escapeCell(table.comment)}`);
      lines.push('');
    }
    lines.push('| 列 | 类型 | 可空 | 默认值 | 注释 |');
    lines.push('|----|------|------|--------|------|');
    for (const column of table.columns) {
      lines.push(
        `| \`${column.name}\` | \`${escapeCell(column.type)}\` | ${column.nullable ? '是' : '否'} | ${
          column.default_expr ? `\`${escapeCell(column.default_expr)}\`` : '—'
        } | ${column.comment ? escapeCell(column.comment) : '—'} |`,
      );
    }
    const constraints = [...table.constraints].sort((left, right) => {
      const rank = (type) => 'pucfx'.indexOf(type);
      if (rank(left.type) !== rank(right.type)) return rank(left.type) - rank(right.type);
      return left.name < right.name ? -1 : left.name > right.name ? 1 : 0;
    });
    lines.push('');
    lines.push('约束：');
    lines.push('');
    if (constraints.length === 0) {
      lines.push('- 无');
    } else {
      for (const constraint of constraints) {
        const label = CONSTRAINT_LABELS[constraint.type] ?? constraint.type;
        const validity = constraint.validated ? '' : '（NOT VALID）';
        lines.push(
          `- \`${constraint.name}\` ${label}：\`${escapeCell(constraint.definition)}\`${validity}`,
        );
      }
    }
    lines.push('');
    lines.push('索引：');
    lines.push('');
    if (table.indexes.length === 0) {
      lines.push('- 无');
    } else {
      for (const index of table.indexes) {
        const suffix = index.constraint_backed ? '（约束支撑索引）' : '';
        lines.push(`- \`${index.name}\`：\`${escapeCell(index.definition)}\`${suffix}`);
      }
    }
  }
  lines.push('');
  return `${lines.join('\n')}`;
}

/** 找到第一处差异，用于 `--check` 的人类可读诊断。 */
function describeDifference(expected, actual) {
  const expectedLines = expected.split('\n');
  const actualLines = actual.split('\n');
  const limit = Math.max(expectedLines.length, actualLines.length);
  for (let index = 0; index < limit; index += 1) {
    if (expectedLines[index] !== actualLines[index]) {
      return {
        line: index + 1,
        expected: expectedLines[index] ?? '<文件结束>',
        actual: actualLines[index] ?? '<文件结束>',
      };
    }
  }
  return null;
}

/** 主流程：导出、按模式写文件/比较/输出；返回进程退出码。 */
async function main() {
  let options;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (error) {
    log(error instanceof Error ? error.message : String(error));
    return EXIT.USAGE;
  }

  const outputPath = resolve(REPO_ROOT, options.output);
  let markdown;
  try {
    const catalog = await readCatalog(options);
    markdown = renderMarkdown(buildModel(catalog));
    if (options.mode !== 'stdout') {
      log(`数据库：${redactDatabaseUrl(catalog.databaseUrl)}`);
    }
  } catch (error) {
    log(error instanceof Error ? error.message : String(error));
    return error instanceof UsageError ? EXIT.USAGE : EXIT.FAIL;
  }

  if (options.mode === 'stdout') {
    process.stdout.write(markdown);
    return EXIT.OK;
  }

  if (options.mode === 'write') {
    await mkdir(dirname(outputPath), { recursive: true });
    await writeFile(outputPath, markdown, 'utf8');
    log(`已写入 ${outputPath.replace(REPO_ROOT, '<repo>')}（${markdown.split('\n').length - 1} 行）`);
    return EXIT.OK;
  }

  let committed;
  try {
    committed = await readFile(outputPath, 'utf8');
  } catch {
    log(`缺少提交快照：${outputPath.replace(REPO_ROOT, '<repo>')}；先生成并提交 schema 快照`);
    return EXIT.FAIL;
  }
  if (committed === markdown) {
    log(`通过：schema 快照与数据库一致（${markdown.split('\n').length - 1} 行）`);
    return EXIT.OK;
  }
  const difference = describeDifference(markdown, committed);
  log(`${outputPath.replace(REPO_ROOT, '<repo>')} 与当前迁移后的 schema 不一致，第 ${difference?.line ?? '?'} 行不同：`);
  if (difference) {
    log(`  生成：${difference.expected}`);
    log(`  提交：${difference.actual}`);
  }
  log('这是结构变更或迁移变更未同步快照的信号：运行 node scripts/db/schema-export.mjs --write 后评审并提交');
  return EXIT.FAIL;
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
