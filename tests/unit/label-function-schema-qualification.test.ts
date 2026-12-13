/**
 * 静态回归锁：迁移脚本内 PL/pgSQL 函数定义的 schema 限定与 search_path 自包含。
 *
 * 职责：不连数据库，从 `packages/backend/migrations/` 解析全部函数定义，按版本取每个函数的
 * **最终**定义并断言：
 * 1. 带 `SET search_path = pg_catalog, public`（函数级 search_path 自包含）；
 * 2. 函数体内调用迁移创建的用户函数必须 `public.` 限定；
 * 3. 函数体内 FROM/JOIN/UPDATE/INTO 引用迁移创建的表必须 `public.` 限定。
 * 另用 0028 的历史（未修复）定义做负向断言，证明检测器能识别“缺 schema 限定”的回归。
 *
 * 背景：PostgreSQL 17 pg_dump 在转储头部写入 `set_config('search_path', '', false)`，pg_restore
 * 会话内 search_path 为空；PL/pgSQL 函数体创建时不校验对象引用、执行时才解析。迁移 0028 的
 * gw_label_format 未限定调用 gw_label_check_digit，导致 COPY codes 恢复失败（迁移 0030 修复）。
 * 本测试锁住最终定义，避免后续迁移重新引入未限定引用。
 *
 * 边界：只读迁移文件；不执行 SQL、不依赖数据库/Docker；不覆盖非迁移目录的普通查询 SQL
 * （reconcile/repair 脚本在受控会话 search_path 下执行，不属于函数体定义）。
 *
 * 依赖方向：Node 内置模块 + Vitest；不导入业务源码。
 */

import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

/** 仓库根目录：本文件位于 `<repo>/tests/unit/`。 */
const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url));
/** 迁移目录。 */
const MIGRATIONS_DIRECTORY = join(REPO_ROOT, 'packages', 'backend', 'migrations');
/** 迁移文件名规则。 */
const MIGRATION_FILE_PATTERN = /^(\d{4})_[a-z0-9_]+\.sql$/u;

/** 一条迁移文件。 */
interface MigrationFile {
  /** 四位版本号。 */
  readonly version: string;
  /** 文件名。 */
  readonly fileName: string;
  /** 文件正文。 */
  readonly content: string;
}

/** 一条 `CREATE [OR REPLACE] FUNCTION` 定义。 */
interface FunctionDefinition {
  /** 函数名（不含 schema）。 */
  readonly name: string;
  /** 所属迁移版本。 */
  readonly version: string;
  /** 完整 DDL（含函数级配置与函数体）。 */
  readonly ddl: string;
  /** `$$ ... $$` 之间的函数体。 */
  readonly body: string;
}

/**
 * 校验单条函数定义是否满足 schema 限定约定。
 *
 * @param definition 函数定义。
 * @param knownFunctions 迁移创建的全部用户函数名。
 * @param knownTables 迁移创建的全部表名。
 * @returns 人类可读的违规列表；空数组表示通过。
 */
function auditFunctionDefinition(
  definition: FunctionDefinition,
  knownFunctions: ReadonlySet<string>,
  knownTables: ReadonlySet<string>,
): string[] {
  const violations: string[] = [];
  if (!/SET\s+search_path\s*=/iu.test(definition.ddl)) {
    violations.push(`${definition.name}：缺少函数级 SET search_path`);
  }

  for (const functionName of knownFunctions) {
    // 负向后行断言排除 `public.`/其它 schema 限定与标识符内部出现；只命中未限定调用。
    const callPattern = new RegExp(`(?<![\\w.$])${functionName}\\s*\\(`, 'gu');
    for (const match of definition.body.matchAll(callPattern)) {
      violations.push(
        `${definition.name}：函数体内未限定调用 ${functionName}(（位置 ${String(match.index)}）`,
      );
    }
  }

  const tableReferencePattern = /\b(FROM|JOIN|UPDATE|INTO)\s+(?:ONLY\s+)?([a-z_][a-z0-9_.]*)/giu;
  for (const match of definition.body.matchAll(tableReferencePattern)) {
    const reference = (match[2] ?? '').toLowerCase();
    if (reference.startsWith('public.')) continue;
    if (knownTables.has(reference)) {
      violations.push(
        `${definition.name}：函数体内未限定引用表 ${reference}（${match[1] ?? ''} 子句）`,
      );
    }
  }
  return violations;
}

/** 读取迁移文件（按版本升序）。 */
async function loadMigrations(): Promise<MigrationFile[]> {
  const fileNames = (await readdir(MIGRATIONS_DIRECTORY)).filter((fileName) =>
    MIGRATION_FILE_PATTERN.test(fileName),
  );
  const migrations: MigrationFile[] = [];
  for (const fileName of fileNames.sort()) {
    const match = MIGRATION_FILE_PATTERN.exec(fileName);
    migrations.push({
      version: match?.[1] ?? '',
      fileName,
      content: await readFile(join(MIGRATIONS_DIRECTORY, fileName), 'utf8'),
    });
  }
  return migrations;
}

/** 提取单个文件内的全部函数定义。 */
function extractFunctionDefinitions(migration: MigrationFile): FunctionDefinition[] {
  const pattern =
    /CREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\s+(?:public\.)?([a-z_][a-z0-9_]*)\s*\([\s\S]*?\)[\s\S]*?AS\s+\$\$([\s\S]*?)\$\$\s*;/giu;
  const definitions: FunctionDefinition[] = [];
  for (const match of migration.content.matchAll(pattern)) {
    definitions.push({
      name: (match[1] ?? '').toLowerCase(),
      version: migration.version,
      ddl: match[0],
      body: match[2] ?? '',
    });
  }
  return definitions;
}

/** 提取迁移创建的表名。 */
function extractTableNames(migrations: readonly MigrationFile[]): Set<string> {
  const names = new Set<string>();
  const pattern = /CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(?:public\.)?([a-z_][a-z0-9_]*)/giu;
  for (const migration of migrations) {
    for (const match of migration.content.matchAll(pattern)) {
      names.add((match[1] ?? '').toLowerCase());
    }
  }
  return names;
}

describe('迁移 PL/pgSQL 函数 schema 限定', () => {
  it('最终函数定义具备 SET search_path 且用户对象引用均 public. 限定', async () => {
    const migrations = await loadMigrations();
    expect(migrations.length).toBeGreaterThanOrEqual(30);

    const allDefinitions = migrations.flatMap((migration) =>
      extractFunctionDefinitions(migration),
    );
    expect(allDefinitions.length).toBeGreaterThan(0);

    const knownFunctions = new Set(allDefinitions.map((definition) => definition.name));
    const knownTables = extractTableNames(migrations);

    // 按迁移顺序取每个函数的最终定义：历史定义（0028/0029）由 0030 CREATE OR REPLACE 覆盖。
    const finalDefinitions = new Map<string, FunctionDefinition>();
    for (const definition of allDefinitions) {
      finalDefinitions.set(definition.name, definition);
    }

    const problems: string[] = [];
    for (const [name, definition] of finalDefinitions) {
      for (const violation of auditFunctionDefinition(definition, knownFunctions, knownTables)) {
        problems.push(`[${definition.version}] ${violation}`);
      }
      // 正向锚点：标签域三个函数必须由 0030 修复为限定实现。
      if (name === 'gw_label_format') {
        expect(definition.body).toContain('public.gw_label_check_digit');
      }
      if (name === 'gw_retire_codes_for_deleted_entity') {
        expect(definition.body).toContain('public.code_bindings');
        expect(definition.body).toContain('public.codes');
      }
    }
    expect(problems).toEqual([]);
  });

  it('负向：0028 历史定义缺少 schema 限定会被检测（防止回归漏检）', async () => {
    const migrations = await loadMigrations();
    const allDefinitions = migrations.flatMap((migration) =>
      extractFunctionDefinitions(migration),
    );
    const knownFunctions = new Set(allDefinitions.map((definition) => definition.name));
    const knownTables = extractTableNames(migrations);

    const historicalFormat = allDefinitions.find(
      (definition) => definition.version === '0028' && definition.name === 'gw_label_format',
    );
    expect(historicalFormat, '缺少 0028 gw_label_format 历史定义').toBeDefined();
    const formatViolations = auditFunctionDefinition(
      historicalFormat as FunctionDefinition,
      knownFunctions,
      knownTables,
    );
    expect(formatViolations.join('\n')).toContain('未限定调用 gw_label_check_digit');
    expect(formatViolations.join('\n')).toContain('缺少函数级 SET search_path');

    const historicalTrigger = allDefinitions.find(
      (definition) =>
        definition.version === '0028' && definition.name === 'gw_retire_codes_for_deleted_entity',
    );
    expect(historicalTrigger, '缺少 0028 触发器函数历史定义').toBeDefined();
    const triggerViolations = auditFunctionDefinition(
      historicalTrigger as FunctionDefinition,
      knownFunctions,
      knownTables,
    );
    expect(triggerViolations.join('\n')).toContain('未限定引用表 code_bindings');
    expect(triggerViolations.join('\n')).toContain('未限定引用表 codes');
  });
});
