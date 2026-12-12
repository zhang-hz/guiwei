/**
 * 模型库工作台终态清理（model_targets / model_runs / model_batches）。
 *
 * 职责：为 `ops.cleanup` 的 `model-library` 目标提供分批、条件删除：
 * - `model_runs`：只删除终态（`succeeded`/`failed`/`cancelled`）且 `finished_at` 早于
 *   「当前时刻 - 90 天」的运行；删除前把 `model_revisions.registered_by_run_id` 置空（保留 revision）；
 * - `model_targets`：只删除终态（`done`/`failed`/`cancelled`）且 `updated_at` 早于
 *   「当前时刻 - 30 天」的目标；删除目标前先删除其 run（并清 revision 的 `registered_by_run_id`）；
 * - `model_batches`：只删除终态（`done`/`failed`/`cancelled`）且 `updated_at` 早于
 *   「当前时刻 - 30 天」的批次；删除前把 target.batch_id 置空（不删仍被引用的 target）。
 *
 * 约束：单次只删一批（LIMIT），由调用方循环并上报进度；条件删除幂等；不删除非终态目标/运行/
 * 批次，不改变 revision 内容、当前发布指针与物品绑定；清理不写产品可见记录与业务审计
 * （设计 §6.2），执行计数由 `ops.cleanup` 结果与逐批 job progress 事件体现。
 *
 * 边界：不删除模型/修订/资产引用（由模型硬删除与媒体 GC 负责）；不推进状态机；不做 dry-run
 * （`ops.cleanup` 是执行型任务，预演由测试夹具与只读 count 函数覆盖）。
 *
 * 依赖方向：只依赖 `SqlExecutor` 与 jobs 保留期的通用截止时刻工具；不反向依赖模型库 service。
 *
 * 权威文档：`docs/architecture/implementation/model-library.md` §6.2；
 * `docs/architecture/backend/jobs-and-events.md` §6；`0037_model_library.sql`（表与状态约束）。
 *
 * 维护归属：平台域后端（backend-platform）。
 */
import type { SqlExecutor } from '../db/query.js';
import { retentionCutoff } from '../jobs/retention.js';

/** 终态运行保留期（天）：操作数据，不是发布记录。 */
export const DEFAULT_MODEL_RUN_RETENTION_DAYS = 90;
/** 终态 target/batch 保留期（天）。 */
export const DEFAULT_MODEL_WORKBENCH_RETENTION_DAYS = 30;
/** 单批默认删除上限（避免长事务）。 */
export const MODEL_LIBRARY_RETENTION_BATCH_LIMIT = 500;

/** 可清理的终态运行状态。 */
export const MODEL_RUN_TERMINAL_STATES = Object.freeze([
  'succeeded',
  'failed',
  'cancelled',
] as const);

/** 可清理的终态 target 状态（`queued`/`running`/`review_pending` 为进行中，永不清理）。 */
export const MODEL_TARGET_TERMINAL_STATES = Object.freeze([
  'done',
  'failed',
  'cancelled',
] as const);

/** 可清理的终态批次状态。 */
export const MODEL_BATCH_TERMINAL_STATES = Object.freeze([
  'done',
  'failed',
  'cancelled',
] as const);

/** 模型库工作台清理截止时刻。 */
export interface ModelLibraryRetentionCutoffs {
  /** 终态运行截止时刻：`finished_at` 早于该时刻才删除。 */
  readonly runsBefore: Date;
  /** 终态 target/batch 截止时刻：`updated_at` 早于该时刻才删除。 */
  readonly workbenchBefore: Date;
}

/**
 * 计算模型库工作台清理截止时刻。
 *
 * @param now 判定基准时刻（活库清理传当前时间）。
 * @param options 保留期覆盖（天）；缺省取 90/30。
 * @returns 运行与工作台两组截止时刻。
 */
export function modelLibraryRetentionCutoffs(
  now: Date,
  options: {
    readonly runDays?: number;
    readonly workbenchDays?: number;
  } = {},
): ModelLibraryRetentionCutoffs {
  return {
    runsBefore: retentionCutoff(now, options.runDays ?? DEFAULT_MODEL_RUN_RETENTION_DAYS),
    workbenchBefore: retentionCutoff(
      now,
      options.workbenchDays ?? DEFAULT_MODEL_WORKBENCH_RETENTION_DAYS,
    ),
  };
}

/** 单批上限收敛到 1..5000；非法/非正值回落默认批次。 */
function normalizeBatchLimit(limit: number): number {
  const requested = Number.isFinite(limit) ? Math.trunc(limit) : 0;
  return requested >= 1 ? Math.min(5000, requested) : MODEL_LIBRARY_RETENTION_BATCH_LIMIT;
}

/**
 * 删除一批超过保留期的终态模型运行。
 *
 * @param executor SQL 执行器（调用方事务内）。
 * @param cutoff 终态截止时刻（见 {@link modelLibraryRetentionCutoffs}）。
 * @param limit 单批上限（正整数；越界收敛到 1..5000）。
 * @returns 实际删除的运行行数（0 表示已无超期终态运行）。
 * @remarks
 * 同一条语句内先清空 `model_revisions.registered_by_run_id` 再删除运行；revision 内容/审核/
 * 当前指针不受影响。外键本身的 `ON DELETE SET NULL` 只作兜底，显式清理保证顺序可断言。
 */
export async function deleteTerminalModelRunsBatch(
  executor: SqlExecutor,
  cutoff: Date,
  limit: number = MODEL_LIBRARY_RETENTION_BATCH_LIMIT,
): Promise<number> {
  const batchSize = normalizeBatchLimit(limit);
  const result = await executor.query(
    `WITH expired AS (
       SELECT id FROM model_runs
        WHERE status IN ('succeeded', 'failed', 'cancelled')
          AND finished_at IS NOT NULL
          AND finished_at < $1
        ORDER BY finished_at ASC, id ASC
        LIMIT $2
     ), cleared AS (
       UPDATE model_revisions rev
          SET registered_by_run_id = NULL
         FROM expired
        WHERE rev.registered_by_run_id = expired.id
       RETURNING 1
     )
     DELETE FROM model_runs WHERE id IN (SELECT id FROM expired)`,
    [cutoff, batchSize],
  );
  return result.rowCount ?? 0;
}

/**
 * 删除一批超过保留期的终态 target（先删其 run 并清 revision 引用）。
 *
 * @param executor SQL 执行器（调用方事务内）。
 * @param cutoff 终态截止时刻（见 {@link modelLibraryRetentionCutoffs}）。
 * @param limit 单批上限（正整数；越界收敛到 1..5000）。
 * @returns 实际删除的 target 行数（0 表示已无超期终态 target）。
 * @remarks
 * 设计 §6.2 要求“清理 target 前先删除其 run”；run 可能是 review_pending 关联的已终态 run，
 * 这里按 target 级联删除，不改变 target 之外的运行与 revision。
 */
export async function deleteTerminalModelTargetsBatch(
  executor: SqlExecutor,
  cutoff: Date,
  limit: number = MODEL_LIBRARY_RETENTION_BATCH_LIMIT,
): Promise<number> {
  const batchSize = normalizeBatchLimit(limit);
  const result = await executor.query(
    `WITH expired AS (
       SELECT id FROM model_targets
        WHERE status IN ('done', 'failed', 'cancelled')
          AND updated_at < $1
        ORDER BY updated_at ASC, id ASC
        LIMIT $2
     ), expired_runs AS (
       SELECT id FROM model_runs WHERE target_id IN (SELECT id FROM expired)
     ), cleared AS (
       UPDATE model_revisions rev
          SET registered_by_run_id = NULL
         FROM expired_runs
        WHERE rev.registered_by_run_id = expired_runs.id
       RETURNING 1
     ), deleted_runs AS (
       DELETE FROM model_runs WHERE id IN (SELECT id FROM expired_runs) RETURNING 1
     )
     DELETE FROM model_targets WHERE id IN (SELECT id FROM expired)`,
    [cutoff, batchSize],
  );
  return result.rowCount ?? 0;
}

/**
 * 删除一批超过保留期的终态 batch（删除前解除 target.batch_id 引用）。
 *
 * @param executor SQL 执行器（调用方事务内）。
 * @param cutoff 终态截止时刻（见 {@link modelLibraryRetentionCutoffs}）。
 * @param limit 单批上限（正整数；越界收敛到 1..5000）。
 * @returns 实际删除的 batch 行数（0 表示已无超期终态 batch）。
 */
export async function deleteTerminalModelBatchesBatch(
  executor: SqlExecutor,
  cutoff: Date,
  limit: number = MODEL_LIBRARY_RETENTION_BATCH_LIMIT,
): Promise<number> {
  const batchSize = normalizeBatchLimit(limit);
  const result = await executor.query(
    `WITH expired AS (
       SELECT id FROM model_batches
        WHERE status IN ('done', 'failed', 'cancelled')
          AND updated_at < $1
        ORDER BY updated_at ASC, id ASC
        LIMIT $2
     ), detached AS (
       UPDATE model_targets
          SET batch_id = NULL
        WHERE batch_id IN (SELECT id FROM expired)
       RETURNING 1
     )
     DELETE FROM model_batches WHERE id IN (SELECT id FROM expired)`,
    [cutoff, batchSize],
  );
  return result.rowCount ?? 0;
}
