import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { Pool } from 'pg';

import { createPool } from '../../src/db/pool';

/**
 * 后端集成测试的数据库解析与重置。
 *
 * 背景：迁移测试必须验证「空库从 0001 顺序执行到 0012」，因此使用独立的 `guiwei_test` 数据库，
 * 每个用例前重建 `public` schema；这与 qa 测试基建「每文件独占 schema」的隔离方式不同，
 * 但两者共享同一个测试库互不影响（qa 的 schema 前缀为 `guiwei_test_`）。
 *
 * 安全约束（fail-closed）：
 * - 只允许本机回环地址（`127.0.0.1`/`localhost`/`::1`）与 5432 端口，流量必须走 SSH 隧道；
 * - 数据库名必须包含 `test`，防止误连 `guiwei_dev` 或部署库；
 * - 连接串只从环境变量或仓库外 secrets 文件读取，不打印、不写入仓库（实现计划 §4.9）。
 *
 * 连接来源优先级：`GUIWEI_TEST_DATABASE_URL` → `DATABASE_URL_TEST` → 仓库外 `secrets/db.env`。
 */

/** 仓库根目录：本文件位于 `<repo>/packages/backend/test/support/`。 */
const REPO_ROOT = fileURLToPath(new URL('../../../../', import.meta.url));

/** 仓库外本机 secrets 文件（与 qa 测试基建一致的本机开发约定）。 */
const SECRETS_ENV_FILE = resolve(REPO_ROOT, '..', 'secrets', 'db.env');

/** 显式覆盖用环境变量名。 */
const PRIMARY_ENV_NAME = 'GUIWEI_TEST_DATABASE_URL';

/** 兼容 devops secrets 文件使用的键名。 */
const FALLBACK_ENV_NAME = 'DATABASE_URL_TEST';

/** 允许的测试库主机：仅本机回环。 */
const LOOPBACK_HOSTNAMES = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);

/** 测试库脱敏描述（不含密码），用于错误信息与日志。 */
export interface TestDatabaseTarget {
  readonly host: string;
  readonly port: string;
  readonly database: string;
}

/**
 * 解析 KEY=VALUE 格式的 env 文件。
 *
 * @param content 文件内容。
 * @returns 键值映射。
 */
function parseEnvFile(content: string): Map<string, string> {
  const entries = new Map<string, string>();
  for (const rawLine of content.split(/\r?\n/u)) {
    const line = rawLine.trim();
    if (line.length === 0 || line.startsWith('#')) continue;
    const separatorIndex = line.indexOf('=');
    if (separatorIndex <= 0) continue;
    const key = line.slice(0, separatorIndex).trim();
    let value = line.slice(separatorIndex + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    entries.set(key, value);
  }
  return entries;
}

/**
 * 校验连接串只指向本机测试库。
 *
 * @param rawUrl 连接串。
 * @throws {Error} 主机非回环、端口非 5432、库名不含 test 或协议非法时抛出。
 */
export function assertSafeTestDatabaseUrl(rawUrl: string): void {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('测试数据库连接串不是合法 URL；期望 postgresql:// 连接串。');
  }
  if (parsed.protocol !== 'postgresql:' && parsed.protocol !== 'postgres:') {
    throw new Error(`测试数据库连接串协议必须为 postgresql://，实际为 ${parsed.protocol}`);
  }
  const hostname = decodeURIComponent(parsed.hostname).toLowerCase();
  if (!LOOPBACK_HOSTNAMES.has(hostname)) {
    throw new Error(
      `测试数据库只允许本机回环地址（127.0.0.1/localhost/::1），实际为 ${hostname}；` +
        '测试必须经本机 SSH 隧道访问，禁止直连部署/开发主机。',
    );
  }
  const port = parsed.port === '' ? '5432' : parsed.port;
  if (port !== '5432') {
    throw new Error(`测试数据库端口必须为 5432（SSH 隧道映射端口），实际为 ${port}。`);
  }
  const database = parsed.pathname.replace(/^\//u, '');
  if (!/test/u.test(database)) {
    throw new Error(`测试数据库名必须包含 test（安全护栏），实际为 ${database || '<空>'}。`);
  }
}

/**
 * 解析测试数据库连接串。
 *
 * @returns 本机 `guiwei_test` 连接串。
 * @throws {Error} 未配置或配置不安全时抛出可操作错误（不含凭据）。
 */
export function resolveTestDatabaseUrl(): string {
  const fromPrimaryEnv = process.env[PRIMARY_ENV_NAME];
  const fromFallbackEnv = process.env[FALLBACK_ENV_NAME];
  let resolved: string | undefined = fromPrimaryEnv ?? fromFallbackEnv;

  if (resolved === undefined && existsSync(SECRETS_ENV_FILE)) {
    resolved = parseEnvFile(readFileSync(SECRETS_ENV_FILE, 'utf8')).get(FALLBACK_ENV_NAME);
  }
  if (resolved === undefined || resolved.length === 0) {
    throw new Error(
      '未找到测试数据库连接串。请先启动本机 SSH 隧道（pnpm -w dev:db:tunnel），' +
        `并设置 ${PRIMARY_ENV_NAME}，或在仓库外 secrets 文件配置 ${FALLBACK_ENV_NAME}。`,
    );
  }
  assertSafeTestDatabaseUrl(resolved);
  return resolved;
}

/**
 * 生成脱敏的测试库目标描述。
 *
 * @param rawUrl 连接串。
 * @returns 主机/端口/库名；不含用户名与密码。
 */
export function describeTestDatabaseTarget(rawUrl: string): TestDatabaseTarget {
  const parsed = new URL(rawUrl);
  return {
    host: parsed.hostname,
    port: parsed.port === '' ? '5432' : parsed.port,
    database: decodeURIComponent(parsed.pathname.replace(/^\//u, '')),
  };
}

/**
 * 创建迁移测试用连接池（上限 4，满足「连接数 ≤5」约束）。
 *
 * @param connectionString 连接串；缺省从环境/secrets 解析。
 * @returns `pg.Pool`；调用方负责关闭。
 */
export function createTestPool(connectionString: string = resolveTestDatabaseUrl()): Pool {
  return createPool(
    {
      url: connectionString,
      poolSize: 4,
      statementTimeoutMs: 30_000,
      lockTimeoutMs: 10_000,
      idleInTransactionTimeoutMs: 60_000,
      transactionTimeoutMs: 30_000,
    },
    {
      applicationName: 'guiwei-backend-tests',
      maxConnections: 4,
      statementTimeoutMs: 30_000,
      lockTimeoutMs: 10_000,
      connectionTimeoutMs: 10_000,
      onError: () => undefined,
    },
  );
}

/**
 * 重置测试库为「空库」状态：删除并重建 `public` schema。
 *
 * @remarks 会删除该库 `public` schema 内的全部对象（含此前安装的扩展）；只允许作用于
 * 经 {@link resolveTestDatabaseUrl} 校验的 `guiwei_test`。qa 测试基建使用的
 * `guiwei_test_*` 独立 schema 不受影响。
 *
 * @param pool 连接池。
 */
export async function resetPublicSchema(pool: Pool): Promise<void> {
  await pool.query('DROP SCHEMA IF EXISTS public CASCADE');
  await pool.query('CREATE SCHEMA public');
}
