/**
 * 测试用数据库连接配置解析。
 *
 * 约束：
 * - 集成测试只允许连接本机回环地址（开发机经 SSH 隧道访问 `.51` 开发库），
 *   禁止把测试指向部署实例、开发主机直连地址或任何非回环主机；
 * - 数据库名必须包含 `test`，避免误把测试 schema 建到非测试库；
 * - 连接串可以来自环境变量，也可以来自仓库外的本机 secrets 文件（本机开发约定），
 *   错误信息与日志只输出脱敏后的地址（host/port/database），绝不输出密码。
 */

import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** 仓库根目录：本文件位于 `<repo>/tests/helpers/`。 */
export const REPO_ROOT = fileURLToPath(new URL('../../', import.meta.url));

/** 显式覆盖用的环境变量名；优先于 secrets 文件。 */
const PRIMARY_ENV_NAME = 'GUIWEI_TEST_DATABASE_URL';
/** 兼容 devops 与本机 secrets 文件使用的键名。 */
const FALLBACK_ENV_NAME = 'DATABASE_URL_TEST';
/** 仓库外本机 secrets 文件：与仓库同级（本机开发约定的凭据位置）。 */
const SECRETS_ENV_FILE = path.resolve(REPO_ROOT, '..', 'secrets', 'db.env');

/** 允许的测试库主机：仅本机回环，保证流量走 SSH 隧道而不是局域网直连。 */
const LOOPBACK_HOSTNAMES = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);

/** 测试库脱敏描述，用于日志与断言，不包含凭据。 */
export interface TestDatabaseTarget {
  readonly host: string;
  readonly port: string;
  readonly database: string;
  readonly user: string;
}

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
    if (key.length > 0) entries.set(key, value);
  }
  return entries;
}

/** 读取仓库外 secrets 文件中的测试库连接串；文件不存在或键缺失时返回 undefined。 */
function readDatabaseUrlFromSecretsFile(): { url: string; source: string } | undefined {
  if (!existsSync(SECRETS_ENV_FILE)) return undefined;
  const entries = parseEnvFile(readFileSync(SECRETS_ENV_FILE, 'utf8'));
  const url = entries.get(FALLBACK_ENV_NAME);
  if (!url) return undefined;
  return { url, source: SECRETS_ENV_FILE };
}

/**
 * 解析测试库连接串：环境变量优先，其次仓库外 secrets 文件。
 * 解析失败时抛出可操作错误（提示启动隧道与配置方式），不输出任何凭据。
 */
export function resolveTestDatabaseUrl(): string {
  const fromPrimaryEnv = process.env[PRIMARY_ENV_NAME];
  const fromFallbackEnv = process.env[FALLBACK_ENV_NAME];
  const fromSecrets = readDatabaseUrlFromSecretsFile();
  const resolved = fromPrimaryEnv
    ? { url: fromPrimaryEnv, source: PRIMARY_ENV_NAME }
    : fromFallbackEnv
      ? { url: fromFallbackEnv, source: FALLBACK_ENV_NAME }
      : fromSecrets;

  if (!resolved) {
    throw new Error(
      '未找到测试数据库连接串。请启动本机 SSH 隧道（pnpm -w dev:db:tunnel），' +
        `并设置环境变量 ${PRIMARY_ENV_NAME}，或在本机 secrets 文件 ${SECRETS_ENV_FILE} 中配置 ${FALLBACK_ENV_NAME}。`,
    );
  }

  assertSafeTestDatabaseUrl(resolved.url, resolved.source);
  return resolved.url;
}

/**
 * 校验连接串只指向本机测试库，并把错误定位到具体的越界项。
 * 该校验是防止「测试误连部署实例/生产库」的最后一道闸，任何新配置都必须先通过它。
 */
export function assertSafeTestDatabaseUrl(rawUrl: string, source = '测试数据库配置'): void {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error(`${source} 不是合法的 URL；期望 postgresql:// 连接串。`);
  }
  if (parsed.protocol !== 'postgresql:' && parsed.protocol !== 'postgres:') {
    throw new Error(`${source} 协议必须为 postgresql:// 或 postgres://，实际为 ${parsed.protocol}`);
  }
  const hostname = decodeURIComponent(parsed.hostname).toLowerCase();
  if (!LOOPBACK_HOSTNAMES.has(hostname)) {
    throw new Error(
      `${source} 只能连接本机回环地址（127.0.0.1/localhost/::1），实际主机为 ${hostname}；` +
        '测试库必须经本机 SSH 隧道访问，禁止直连部署实例或开发主机。',
    );
  }
  const port = parsed.port === '' ? '5432' : parsed.port;
  if (port !== '5432') {
    throw new Error(`${source} 端口必须为 5432（SSH 隧道映射端口），实际为 ${port}。`);
  }
  const database = parsed.pathname.replace(/^\//u, '');
  if (!/test/u.test(database)) {
    throw new Error(`${source} 数据库名必须包含 test（安全护栏），实际为 ${database || '<空>'}。`);
  }
}

/** 脱敏描述测试库目标；用于日志、门禁与文档输出，不包含密码。 */
export function describeTestDatabaseTarget(rawUrl: string): TestDatabaseTarget {
  const parsed = new URL(rawUrl);
  return {
    host: parsed.hostname,
    port: parsed.port === '' ? '5432' : parsed.port,
    database: decodeURIComponent(parsed.pathname.replace(/^\//u, '')),
    user: decodeURIComponent(parsed.username),
  };
}

/** 生成脱敏连接串（密码替换为 ***），供错误信息与断言失败信息使用。 */
export function redactDatabaseUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.password) parsed.password = '***';
    return parsed.toString();
  } catch {
    return '<无法解析的数据库连接串>';
  }
}
