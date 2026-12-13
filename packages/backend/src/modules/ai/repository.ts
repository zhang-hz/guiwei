/**
 * AI 用量/配额/缓存仓储：`ai_usage`、`ai_quotas`、`ai_cache` 的参数化 SQL。
 *
 * 约束：AI 模块只写这三张基础表，不写业务表；计量与配额同事务
 * （并发下用行级 UPDATE 条件保证不超卖）。
 */
import { randomUUID } from 'node:crypto';

import type { AiCapability } from '@guiwei/shared';

import type { SqlExecutor } from '../../db/query.js';
import type { AiUsageRecord, QuotaConsumeResult } from './types.js';

/** 当前配额周期（UTC 自然月，`YYYY-MM`）。 */
export function currentPeriod(now: Date): string {
  return `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
}

/** 周期起止与重置时刻。 */
export function periodRange(now: Date): { start: Date; end: Date; resetAt: Date } {
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1, 0, 0, 0, 0));
  const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1, 0, 0, 0, 0));
  return { start, end, resetAt: end };
}

/**
 * 消耗一次能力额度（原子；超额返回 allowed=false）。
 *
 * @param executor 事务执行器。
 * @param familyId 家庭。
 * @param capability 能力。
 * @param period 周期 `YYYY-MM`。
 * @param defaultLimit 初始化额度（行不存在时写入）。
 * @returns 消耗结果。
 */
export async function consumeQuota(
  executor: SqlExecutor,
  familyId: string,
  capability: AiCapability,
  period: string,
  defaultLimit: number,
): Promise<QuotaConsumeResult> {
  const result = await executor.query<{ used: number; limit_value: number }>(
    `INSERT INTO ai_quotas (family_id, period, kind, used, limit_value)
     VALUES ($1, $2, $3, 1, $4)
     ON CONFLICT (family_id, period, kind)
     DO UPDATE SET used = ai_quotas.used + 1
       WHERE ai_quotas.used < ai_quotas.limit_value
     RETURNING used, limit_value`,
    [familyId, period, capability, defaultLimit],
  );
  const row = result.rows[0];
  if (row === undefined) {
    const current = await executor.query<{ used: number; limit_value: number }>(
      'SELECT used, limit_value FROM ai_quotas WHERE family_id = $1 AND period = $2 AND kind = $3',
      [familyId, period, capability],
    );
    const existing = current.rows[0];
    return { allowed: false, used: existing?.used ?? 0, limit: existing?.limit_value ?? defaultLimit };
  }
  return { allowed: true, used: Number(row.used), limit: Number(row.limit_value) };
}

/** 读取周期内已有额度行（含 used/limit）。 */
export async function listQuotas(
  executor: SqlExecutor,
  familyId: string,
  period: string,
): Promise<ReadonlyMap<string, { used: number; limit: number }>> {
  const result = await executor.query<{ kind: string; used: number; limit_value: number }>(
    'SELECT kind, used, limit_value FROM ai_quotas WHERE family_id = $1 AND period = $2',
    [familyId, period],
  );
  const map = new Map<string, { used: number; limit: number }>();
  for (const row of result.rows) {
    map.set(row.kind, { used: Number(row.used), limit: Number(row.limit_value) });
  }
  return map;
}

/** 写入一条用量记录。 */
export async function insertUsage(executor: SqlExecutor, record: AiUsageRecord): Promise<void> {
  const scope = record.scope ?? (record.familyId === null ? 'system' : 'family');
  await executor.query(
    `INSERT INTO ai_usage
       (id, family_id, scope, user_id, kind, provider, model, call_version, input_tokens, output_tokens,
        image_count, estimated_cost_micros, latency_ms, status, cache_hit, run_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)`,
    [
      randomUUID(),
      record.familyId,
      scope,
      record.userId,
      record.kind,
      record.provider,
      record.model,
      record.callVersion,
      record.inputTokens,
      record.outputTokens,
      record.imageCount,
      record.estimatedCostMicros,
      record.latencyMs,
      record.status,
      record.cacheHit,
      record.runId,
    ],
  );
}

/** 周期内按能力计数。 */
export async function countUsageByCapability(
  executor: SqlExecutor,
  familyId: string,
  start: Date,
): Promise<ReadonlyMap<string, number>> {
  const result = await executor.query<{ kind: string; count: string }>(
    `SELECT kind, count(*)::text AS count FROM ai_usage
      WHERE family_id = $1 AND created_at >= $2
      GROUP BY kind`,
    [familyId, start],
  );
  return new Map(result.rows.map((row) => [row.kind, Number(row.count)]));
}

/** 读取缓存响应；命中时 `hit_count+1` 后再返回。 */
export async function takeCachedResponse(
  executor: SqlExecutor,
  familyId: string,
  capability: AiCapability,
  cacheKey: string,
): Promise<unknown | null> {
  const result = await executor.query<{ response: unknown }>(
    `UPDATE ai_cache SET hit_count = hit_count + 1
      WHERE family_id = $1 AND capability = $2 AND cache_key = $3 AND expires_at > now()
      RETURNING response`,
    [familyId, capability, cacheKey],
  );
  const row = result.rows[0];
  return row === undefined ? null : row.response;
}

/** 写入缓存（同键覆盖，重置过期时间；不记录正文到日志）。 */
export async function putCachedResponse(
  executor: SqlExecutor,
  familyId: string,
  capability: AiCapability,
  cacheKey: string,
  requestHash: Buffer,
  response: unknown,
  ttlMs: number,
): Promise<void> {
  await executor.query(
    `INSERT INTO ai_cache (id, family_id, capability, cache_key, request_hash, response, expires_at)
     VALUES ($1, $2, $3, $4, $5, $6::jsonb, now() + make_interval(secs => $7))
     ON CONFLICT (family_id, capability, cache_key)
     DO UPDATE SET response = EXCLUDED.response, request_hash = EXCLUDED.request_hash,
                   expires_at = EXCLUDED.expires_at`,
    [randomUUID(), familyId, capability, cacheKey, requestHash, JSON.stringify(response), ttlMs / 1000],
  );
}
