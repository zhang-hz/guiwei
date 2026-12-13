/**
 * 集成测试数据库工厂。
 *
 * 目标：让每个测试文件在自己独占的 PostgreSQL schema 中运行，互不干扰，并在结束后回收；
 * 数据隔离优先使用「只回滚的事务」而不是清库，避免测试之间因执行顺序产生隐性依赖。
 *
 * 并发与资源约束：
 * - 连接池上限默认 4（硬上限 5，含短生命周期的诊断连接），集成测试默认文件串行（fileParallelism=false）；
 * - 所有语句带 30s 语句超时与 5s 锁超时，测试卡死时快速失败而不是挂满开发库；
 * - schema 名带创建时间戳，进程被强杀遗留的 schema 由下一次 globalSetup 按过期时间回收。
 *
 * 安全约束：连接串必须经 `resolveTestDatabaseUrl()` 校验（仅本机回环测试库），
 * 本模块不输出连接串密码，错误信息同样走脱敏。
 */

import { randomUUID } from 'node:crypto';
import { Pool, type PoolClient, type QueryResult, type QueryResultRow } from 'pg';

import { describeTestDatabaseTarget, resolveTestDatabaseUrl } from './test-environment';

/** 测试库连接池硬上限；计划要求数据库连接数 ≤5。 */
export const MAX_TEST_CONNECTIONS = 5;
/** 默认连接池大小，留出余量给 globalSetup 的一次性连通性检查。 */
export const DEFAULT_TEST_CONNECTIONS = 4;
/** schema 名统一前缀，便于 globalSetup 识别并回收中断测试的遗留 schema。 */
export const TEST_SCHEMA_PREFIX = 'guiwei_test_';
/** 遗留 schema 的回收阈值：超过该时长的同名 schema 视为崩溃测试的残留。 */
export const STALE_SCHEMA_MAX_AGE_MS = 2 * 60 * 60 * 1000;

const STATEMENT_TIMEOUT_MS = 30_000;
const LOCK_TIMEOUT_MS = 5_000;
const CONNECTION_TIMEOUT_MS = 5_000;

/** 测试库 QueryResult 的宽松泛型包装，保持调用方拿到 pg 的原始结果结构。 */
export type TestQueryResult<Row extends QueryResultRow = QueryResultRow> = QueryResult<Row>;

/** 独占 schema 的测试数据库句柄。 */
export interface TestDatabase {
  /** 本次测试独占的 schema 名（已校验只含小写字母、数字与下划线）。 */
  readonly schema: string;
  /** 底层连接池；测试可读取 totalCount/idleCount 等指标做资源断言。 */
  readonly pool: Pool;
  /** 在 search_path 指向测试 schema 的连接上执行参数化查询。 */
  query<Row extends QueryResultRow = QueryResultRow>(
    text: string,
    values?: readonly unknown[],
  ): Promise<TestQueryResult<Row>>;
  /**
   * 只回滚的事务：进入事务执行回调，无论成功失败都以 ROLLBACK 结束。
   * 用于「写入后断言、随后丢弃」的隔离型测试；需要保留的数据请直接使用 query 显式提交。
   */
  transaction<T>(work: (client: PoolClient) => Promise<T>): Promise<T>;
  /** 回收：先 DROP schema CASCADE，再关闭连接池；可重复调用。 */
  close(): Promise<void>;
}

function buildSchemaName(): string {
  const timestamp = Date.now().toString(36);
  const random = randomUUID().replace(/-/gu, '').slice(0, 8);
  return `${TEST_SCHEMA_PREFIX}${timestamp}_${random}`;
}

/**
 * 从 schema 名解析创建时间（毫秒时间戳的 36 进制编码）。
 * 非法命名返回 undefined；用于 globalSetup 判断遗留 schema 是否超过回收阈值。
 */
export function parseSchemaCreatedAt(schemaName: string): number | undefined {
  if (!schemaName.startsWith(TEST_SCHEMA_PREFIX)) return undefined;
  const encoded = schemaName.slice(TEST_SCHEMA_PREFIX.length).split('_')[0];
  if (!encoded) return undefined;
  const timestamp = Number.parseInt(encoded, 36);
  return Number.isFinite(timestamp) && timestamp > 0 ? timestamp : undefined;
}

/**
 * 创建独占 schema 的测试数据库句柄。
 * 连接串默认从环境变量/secrets 解析；测试可显式传连接串（仍会经过安全校验）。
 */
export async function createTestDatabase(options: {
  readonly connectionString?: string;
  readonly maxConnections?: number;
} = {}): Promise<TestDatabase> {
  const connectionString = options.connectionString ?? resolveTestDatabaseUrl();
  const requestedConnections = options.maxConnections ?? DEFAULT_TEST_CONNECTIONS;
  const maxConnections = Math.min(Math.max(1, requestedConnections), MAX_TEST_CONNECTIONS);
  const schema = buildSchemaName();
  const target = describeTestDatabaseTarget(connectionString);

  const pool = new Pool({
    connectionString,
    max: maxConnections,
    connectionTimeoutMillis: CONNECTION_TIMEOUT_MS,
    application_name: 'guiwei-tests',
    // search_path 指向尚未创建的 schema 不会阻止连接；schema 创建后同一连接即可解析到它。
    options:
      `-c search_path=${schema}` +
      ` -c statement_timeout=${STATEMENT_TIMEOUT_MS}` +
      ` -c lock_timeout=${LOCK_TIMEOUT_MS}`,
  });
  // 池内连接意外报错时，避免未处理的 error 事件直接终止测试进程。
  pool.on('error', () => undefined);

  const db: TestDatabase = {
    schema,
    pool,
    async query<Row extends QueryResultRow = QueryResultRow>(text: string, values?: readonly unknown[]) {
      return pool.query<Row>(text, values as unknown[] | undefined);
    },
    async transaction<T>(work: (client: PoolClient) => Promise<T>): Promise<T> {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        try {
          return await work(client);
        } finally {
          await client.query('ROLLBACK');
        }
      } finally {
        client.release();
      }
    },
    async close() {
      try {
        await pool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      } finally {
        await pool.end();
      }
    },
  };

  try {
    await pool.query(`CREATE SCHEMA "${schema}"`);
  } catch (error) {
    await pool.end().catch(() => undefined);
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(
      `无法创建测试 schema（目标 ${target.host}:${target.port}/${target.database}）：${reason}。` +
        '请确认 SSH 隧道已启动（pnpm -w dev:db:tunnel）且测试库用户具备 CREATE SCHEMA 权限。',
    );
  }

  return db;
}

/** 数据库连接上使用的标识查询，便于测试断言当前 schema 与 search_path。 */
export function currentSchemaSql(): string {
  return 'SELECT current_schema() AS current_schema, current_setting(\'search_path\') AS search_path';
}

/**
 * 回收超过阈值的遗留测试 schema（进程被强杀时 afterAll 不会执行）。
 * 只处理本仓库测试前缀、且创建时间早于阈值的 schema；删除失败只告警，不阻断测试启动。
 */
export async function cleanupStaleTestSchemas(
  client: { query: (text: string, values?: unknown[]) => Promise<QueryResult<QueryResultRow>> },
  now = Date.now(),
): Promise<string[]> {
  const existing = await client.query(
    'SELECT schema_name FROM information_schema.schemata WHERE schema_name LIKE $1',
    [`${TEST_SCHEMA_PREFIX}%`],
  );
  const dropped: string[] = [];
  for (const row of existing.rows) {
    const schemaName = String(row.schema_name);
    const createdAt = parseSchemaCreatedAt(schemaName);
    if (createdAt === undefined || now - createdAt <= STALE_SCHEMA_MAX_AGE_MS) continue;
    try {
      await client.query(`DROP SCHEMA IF EXISTS "${schemaName}" CASCADE`);
      dropped.push(schemaName);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      console.warn(`[test:integration] 无法回收遗留 schema ${schemaName}：${reason}`);
    }
  }
  return dropped;
}
