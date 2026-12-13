import type { Pool } from 'pg';

/**
 * 数据库健康检查。
 *
 * 职责：为 `/readyz` 与运维 CLI 提供数据库可连接性、延迟与 schema 版本事实；
 * 不负责判断业务可用性（业务降级由各模块显式返回 `mode/fallback`，见 BIM 失败策略）。
 *
 * 权威文档：`docs/architecture/implementation/backend.md` §11.3。
 */

/** 数据库健康快照。 */
export interface DatabaseHealth {
  /** 能成功执行最小查询时为 true。 */
  readonly ok: boolean;
  /** 健康查询往返延迟（毫秒）；失败时为 -1。 */
  readonly latencyMs: number;
  /** 服务端报告的主版本号（如 `17.11`）；失败或未取到时为 undefined。 */
  readonly serverVersion: string | undefined;
  /** 失败时的 SQLSTATE 或错误标识；成功时为 undefined。 */
  readonly errorCode: string | undefined;
}

/**
 * 执行数据库健康检查。
 *
 * @remarks 使用 `SELECT 1` 与 `SHOW server_version` 两次轻量查询；不检查业务表与迁移版本，
 * 迁移版本由 `getMigrationStatus` 单独校验，便于 `/readyz` 分别报告原因。
 *
 * @param pool 连接池。
 * @returns 健康快照；不抛出异常（错误转换为 `ok:false` 与 `errorCode`）。
 */
export async function checkDatabaseHealth(pool: Pool): Promise<DatabaseHealth> {
  const startedAt = process.hrtime.bigint();
  try {
    const result = await pool.query<{ server_version: string }>('SHOW server_version');
    const elapsedMs = Number(process.hrtime.bigint() - startedAt) / 1_000_000;
    return {
      ok: true,
      latencyMs: Math.round(elapsedMs * 100) / 100,
      serverVersion: result.rows[0]?.server_version,
      errorCode: undefined,
    };
  } catch (error) {
    const record = typeof error === 'object' && error !== null ? (error as { code?: unknown }) : {};
    return {
      ok: false,
      latencyMs: -1,
      serverVersion: undefined,
      errorCode: typeof record.code === 'string' ? record.code : 'DATABASE_UNREACHABLE',
    };
  }
}
