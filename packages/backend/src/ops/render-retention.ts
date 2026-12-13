/**
 * 客户端渲染保留期清理（clay_render_tasks / clay_render_clients）。
 *
 * 职责：为 `ops.cleanup` 的 `render-retention` 目标提供分批、条件删除：
 * - `clay_render_tasks`：只删除**终态**任务（`validated`/`expired`/`server_fallback`/`failed`/
 *   `canceled`）且 `COALESCE(completed_at, updated_at)` 早于「当前时刻 - 30 天」的行；排队/领取中的
 *   在途任务永不删除（租约到期由租约扫描器重排或兜底，不归保留清理处理）；
 * - `clay_render_clients`：只删除 `state='offline'` 且 `updated_at` 早于「当前时刻 - 7 天」的行；
 *   在线/排空中（draining）客户端不删除（租约扫描器在 leases 到期后将其置 offline，随后进入保留期）。
 *
 * 约束：单次只删一批（LIMIT），由调用方循环并上报进度；条件删除幂等；内部对象无用户 UI，
 * 删除不影响模型 revision/发布台账（渲染任务与客户端不承载业务状态）。
 *
 * 边界：不改任务状态机（不负责租约重排/兜底，那是 `render-lease` 扫描器职责）；不删除模型库内容
 * （`models`/`model_revisions`/资产引用由模型库与媒体 GC 按引用管理）；不写审计（由 handler 按表按批
 * 写 `ops.render.cleanup`）。
 *
 * 依赖方向：只依赖 `SqlExecutor` 与 jobs 保留期的通用截止时刻工具；不反向依赖 clay 域 service
 * （保留期执行面统一在 ops 层）。
 *
 * 权威文档：`docs/architecture/backend/persistence.md` §8；`backend.md` §7.5；
 * `0018_clay_render_client_leases.sql`（状态机与租约列）。
 *
 * 维护归属：平台域后端（backend-platform）。
 */
import type { SqlExecutor } from '../db/query.js';
import { retentionCutoff } from '../jobs/retention.js';

/** 终态渲染任务默认保留期（天）。 */
export const DEFAULT_RENDER_TASK_RETENTION_DAYS = 30;
/** 离线渲染客户端默认保留期（天）：超过即从表内删除，重连会重新注册。 */
export const DEFAULT_RENDER_CLIENT_RETENTION_DAYS = 7;
/** 单批默认删除上限（避免长事务）。 */
export const RENDER_RETENTION_BATCH_LIMIT = 500;

/**
 * 渲染任务终态集合（可被保留清理删除的状态）。
 *
 * @remarks 与 `0018_clay_render_client_leases.sql` 的 `state` CHECK 一致；`queued`/`claimed`/
 * `server_fallback` 中的 `claimed` 等非终态不在其中。
 */
export const RENDER_TASK_TERMINAL_STATES = Object.freeze([
  'validated',
  'expired',
  'server_fallback',
  'failed',
  'canceled',
] as const);

/** 渲染清理截止时刻。 */
export interface RenderRetentionCutoffs {
  /** 终态任务截止时刻：`COALESCE(completed_at, updated_at)` 早于该时刻才删除。 */
  readonly tasksBefore: Date;
  /** 离线客户端截止时刻：`updated_at` 早于该时刻才删除。 */
  readonly clientsBefore: Date;
}

/**
 * 计算渲染清理截止时刻。
 *
 * @param now 判定基准时刻（活库清理传当前时间）。
 * @param options 保留期覆盖（天）；缺省取 30/7。
 * @returns 任务与客户端两组截止时刻。
 */
export function renderRetentionCutoffs(
  now: Date,
  options: {
    readonly taskDays?: number;
    readonly clientDays?: number;
  } = {},
): RenderRetentionCutoffs {
  return {
    tasksBefore: retentionCutoff(now, options.taskDays ?? DEFAULT_RENDER_TASK_RETENTION_DAYS),
    clientsBefore: retentionCutoff(now, options.clientDays ?? DEFAULT_RENDER_CLIENT_RETENTION_DAYS),
  };
}

/** 单批上限收敛到 1..5000；非法/非正值回落默认批次。 */
function normalizeBatchLimit(limit: number): number {
  const requested = Number.isFinite(limit) ? Math.trunc(limit) : 0;
  return requested >= 1 ? Math.min(5000, requested) : RENDER_RETENTION_BATCH_LIMIT;
}

/**
 * 删除一批超过保留期的终态渲染任务。
 *
 * @param executor SQL 执行器（调用方事务内）。
 * @param cutoff 终态截止时刻（见 {@link renderRetentionCutoffs}）。
 * @param limit 单批上限（正整数；越界收敛到 1..5000）。
 * @returns 实际删除行数（0 表示已无超期终态任务）。
 */
export async function deleteTerminalRenderTasksBatch(
  executor: SqlExecutor,
  cutoff: Date,
  limit: number = RENDER_RETENTION_BATCH_LIMIT,
): Promise<number> {
  const batchSize = normalizeBatchLimit(limit);
  const result = await executor.query(
    `DELETE FROM clay_render_tasks
      WHERE ctid IN (
        SELECT ctid FROM clay_render_tasks
         WHERE state IN ('validated', 'expired', 'server_fallback', 'failed', 'canceled')
           AND COALESCE(completed_at, updated_at) < $1
         ORDER BY COALESCE(completed_at, updated_at) ASC
         LIMIT $2
      )`,
    [cutoff, batchSize],
  );
  return result.rowCount ?? 0;
}

/**
 * 删除一批超过保留期的离线渲染客户端。
 *
 * @param executor SQL 执行器（调用方事务内）。
 * @param cutoff 离线截止时刻（见 {@link renderRetentionCutoffs}）。
 * @param limit 单批上限（正整数；越界收敛到 1..5000）。
 * @returns 实际删除行数（0 表示已无超期离线客户端）。
 */
export async function deleteOfflineRenderClientsBatch(
  executor: SqlExecutor,
  cutoff: Date,
  limit: number = RENDER_RETENTION_BATCH_LIMIT,
): Promise<number> {
  const batchSize = normalizeBatchLimit(limit);
  const result = await executor.query(
    `DELETE FROM clay_render_clients
      WHERE ctid IN (
        SELECT ctid FROM clay_render_clients
         WHERE state = 'offline' AND updated_at < $1
         ORDER BY updated_at ASC
         LIMIT $2
      )`,
    [cutoff, batchSize],
  );
  return result.rowCount ?? 0;
}
