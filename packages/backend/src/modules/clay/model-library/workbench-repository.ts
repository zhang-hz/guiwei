/**
 * 模型库工作台仓储：`model_targets`、`model_batches`、`model_runs` 的参数化 SQL 与行映射。
 *
 * 职责：工作台聚合（target/batch/run）的行锁读写、状态迁移写入、列表分页与活跃计数；
 * 状态机语义由命令服务持有，仓储只保证「同一模型至多一个未终结 target」「每个 target 至多一个
 * run」由唯一索引 + 行锁兜底。
 *
 * 边界：不写 models/revisions（`repository.ts`）；不判断权限；不解释内容链 spec/阶段结构。
 * 禁止：事务外写、跨家庭查询（模型可见性过滤在调用方）。
 *
 * 依赖方向：只依赖 `db/*` 执行器类型与本地类型；禁止依赖 HTTP 或内容生产链内部。
 *
 * 关键不变量：
 * - target 未终结（queued/running/review_pending）时同模型唯一（部分唯一索引 `uq_model_targets_active`）；
 * - 每个 target 至多一个 run（唯一索引 `uq_model_runs_target`）；
 * - run `succeeded` 必须有 `content_digest`，终态必须有 `finished_at`（数据库 CHECK）。
 *
 * 权威文档：`docs/architecture/implementation/model-library.md` §3.4–§3.6、§4.2、§10。
 */
import type { ModelReviewStatus, ModelTargetStatus } from '@guiwei/shared';

import type {
  ModelBatchRow,
  ModelBatchStatusRow,
  ModelLibrarySqlExecutor,
  ModelRunRow,
  ModelRunStatusRow,
  ModelTargetRow,
  ModelTargetStatusRow,
} from './types.js';

/** 原始行形状。 */
type Raw = Record<string, unknown>;

/** 未终结 target 状态集合。 */
export const ACTIVE_TARGET_STATUSES: readonly ModelTargetStatusRow[] = [
  'queued',
  'running',
  'review_pending',
];

/** 活跃 run 状态集合。 */
export const ACTIVE_RUN_STATUSES: readonly ModelRunStatusRow[] = ['queued', 'running'];

/**
 * 插入 target（`queued`）。
 *
 * @param executor 事务执行器。
 * @param input target 字段。
 * @returns 插入后的 target 行。
 */
export async function insertTarget(
  executor: ModelLibrarySqlExecutor,
  input: {
    readonly id: string;
    readonly modelId: string;
    readonly batchId: string | null;
    readonly itemId: string | null;
    readonly spec: Readonly<Record<string, unknown>>;
    readonly createdBy: string;
    readonly now: Date;
  },
): Promise<ModelTargetRow> {
  const result = await executor.query<Raw>(
    `INSERT INTO model_targets (id, model_id, batch_id, item_id, spec, status, created_by, created_at, updated_at)
     VALUES ($1, $2, $3, $4, $5::jsonb, 'queued', $6, $7, $7)
     RETURNING *`,
    [input.id, input.modelId, input.batchId, input.itemId, JSON.stringify(input.spec), input.createdBy, input.now],
  );
  return mapTarget(requireRow(result.rows[0]));
}

/**
 * 按 `(model_id, target_id)` 读取 target（不加锁）。
 *
 * @param executor 事务执行器。
 * @param modelId 模型 id。
 * @param targetId target id。
 * @returns target 行；不存在返回 null。
 */
export async function selectTarget(
  executor: ModelLibrarySqlExecutor,
  modelId: string,
  targetId: string,
): Promise<ModelTargetRow | null> {
  const result = await executor.query<Raw>(
    `SELECT * FROM model_targets WHERE id = $1 AND model_id = $2`,
    [targetId, modelId],
  );
  const row = result.rows[0];
  return row === undefined ? null : mapTarget(row);
}

/**
 * 锁定 target 行（`SELECT ... FOR UPDATE`）。
 *
 * @param executor 事务执行器。
 * @param targetId target id。
 * @returns target 行；不存在返回 null。
 */
export async function lockTarget(
  executor: ModelLibrarySqlExecutor,
  targetId: string,
): Promise<ModelTargetRow | null> {
  const result = await executor.query<Raw>(`SELECT * FROM model_targets WHERE id = $1 FOR UPDATE`, [
    targetId,
  ]);
  const row = result.rows[0];
  return row === undefined ? null : mapTarget(row);
}

/**
 * 读取模型当前的未终结 target（若有）。
 *
 * @param executor 事务执行器。
 * @param modelId 模型 id。
 * @returns 未终结 target 行；无则 null。
 */
export async function selectActiveTarget(
  executor: ModelLibrarySqlExecutor,
  modelId: string,
): Promise<ModelTargetRow | null> {
  const result = await executor.query<Raw>(
    `SELECT * FROM model_targets
      WHERE model_id = $1 AND status IN ('queued', 'running', 'review_pending')
      LIMIT 1`,
    [modelId],
  );
  const row = result.rows[0];
  return row === undefined ? null : mapTarget(row);
}

/**
 * 更新 target 状态。
 *
 * @param executor 事务执行器。
 * @param targetId target id。
 * @param status 目标状态。
 * @param now 更新时间。
 * @returns 更新后的 target 行；不存在返回 null。
 */
export async function updateTargetStatus(
  executor: ModelLibrarySqlExecutor,
  targetId: string,
  status: ModelTargetStatusRow,
  now: Date,
): Promise<ModelTargetRow | null> {
  const result = await executor.query<Raw>(
    `UPDATE model_targets SET status = $2, updated_at = $3 WHERE id = $1 RETURNING *`,
    [targetId, status, now],
  );
  const row = result.rows[0];
  return row === undefined ? null : mapTarget(row);
}

/**
 * 分页读取模型 target 列表（`created_at DESC, id DESC`）。
 *
 * @param executor 事务执行器。
 * @param modelId 模型 id。
 * @param filter 状态过滤（可空）。
 * @param cursor 游标。
 * @param fetchLimit 多取一条。
 * @returns target 行。
 */
export async function listTargets(
  executor: ModelLibrarySqlExecutor,
  modelId: string,
  filter: { readonly status: ModelTargetStatus | null },
  cursor: { readonly createdAt: Date; readonly id: string } | null,
  fetchLimit: number,
): Promise<ModelTargetRow[]> {
  const params: unknown[] = [modelId, filter.status, fetchLimit];
  let where = `model_id = $1 AND ($2::text IS NULL OR status = $2)`;
  if (cursor !== null) {
    params.push(cursor.createdAt, cursor.id);
    where += ` AND (created_at, id) < ($4, $5)`;
  }
  const result = await executor.query<Raw>(
    `SELECT * FROM model_targets WHERE ${where}
      ORDER BY created_at DESC, id DESC LIMIT $3`,
    params,
  );
  return result.rows.map(mapTarget);
}

/**
 * 统计模型未终结 target 数（删除守卫/详情摘要）。
 *
 * @param executor 事务执行器。
 * @param modelId 模型 id。
 * @returns 未终结 target 数。
 */
export async function countActiveTargets(
  executor: ModelLibrarySqlExecutor,
  modelId: string,
): Promise<number> {
  const result = await executor.query<{ count: string }>(
    `SELECT count(*)::text AS count FROM model_targets
      WHERE model_id = $1 AND status IN ('queued', 'running', 'review_pending')`,
    [modelId],
  );
  return Number(result.rows[0]?.count ?? '0');
}

/**
 * 读取模型最近 target 行（工作台列表派生）。
 *
 * @param executor 事务执行器。
 * @param modelIds 模型 id 集合。
 * @returns 模型 id → 最近 target 行。
 */
export async function selectLatestTargets(
  executor: ModelLibrarySqlExecutor,
  modelIds: readonly string[],
): Promise<ReadonlyMap<string, ModelTargetRow>> {
  if (modelIds.length === 0) {
    return new Map();
  }
  const result = await executor.query<Raw>(
    `SELECT DISTINCT ON (model_id) *
       FROM model_targets
      WHERE model_id = ANY($1::uuid[])
      ORDER BY model_id, created_at DESC, id DESC`,
    [[...modelIds]],
  );
  const map = new Map<string, ModelTargetRow>();
  for (const row of result.rows) {
    const target = mapTarget(row);
    map.set(target.model_id, target);
  }
  return map;
}

/**
 * 插入批次（`open`）。
 *
 * @param executor 事务执行器。
 * @param input 批次字段。
 * @returns 批次行。
 */
export async function insertBatch(
  executor: ModelLibrarySqlExecutor,
  input: { readonly id: string; readonly name: string; readonly createdBy: string; readonly now: Date },
): Promise<ModelBatchRow> {
  const result = await executor.query<Raw>(
    `INSERT INTO model_batches (id, name, status, created_by, created_at, updated_at)
     VALUES ($1, $2, 'open', $3, $4, $4) RETURNING *`,
    [input.id, input.name, input.createdBy, input.now],
  );
  return mapBatch(requireRow(result.rows[0]));
}

/**
 * 按 id 读取批次（不加锁）。
 *
 * @param executor 事务执行器。
 * @param batchId 批次 id。
 * @returns 批次行；不存在返回 null。
 */
export async function selectBatch(
  executor: ModelLibrarySqlExecutor,
  batchId: string,
): Promise<ModelBatchRow | null> {
  const result = await executor.query<Raw>(`SELECT * FROM model_batches WHERE id = $1`, [batchId]);
  const row = result.rows[0];
  return row === undefined ? null : mapBatch(row);
}

/**
 * 锁定批次行。
 *
 * @param executor 事务执行器。
 * @param batchId 批次 id。
 * @returns 批次行；不存在返回 null。
 */
export async function lockBatch(
  executor: ModelLibrarySqlExecutor,
  batchId: string,
): Promise<ModelBatchRow | null> {
  const result = await executor.query<Raw>(
    `SELECT * FROM model_batches WHERE id = $1 FOR UPDATE`,
    [batchId],
  );
  const row = result.rows[0];
  return row === undefined ? null : mapBatch(row);
}

/**
 * 更新批次状态。
 *
 * @param executor 事务执行器。
 * @param batchId 批次 id。
 * @param status 目标状态。
 * @param now 更新时间。
 */
export async function updateBatchStatus(
  executor: ModelLibrarySqlExecutor,
  batchId: string,
  status: ModelBatchStatusRow,
  now: Date,
): Promise<void> {
  await executor.query(`UPDATE model_batches SET status = $2, updated_at = $3 WHERE id = $1`, [
    batchId,
    status,
    now,
  ]);
}

/**
 * 读取批次内 target 状态集合（批次状态重算输入）。
 *
 * @param executor 事务执行器。
 * @param batchId 批次 id。
 * @returns target 状态列表。
 */
export async function selectBatchTargetStatuses(
  executor: ModelLibrarySqlExecutor,
  batchId: string,
): Promise<readonly ModelTargetStatusRow[]> {
  const result = await executor.query<{ status: ModelTargetStatusRow }>(
    `SELECT status FROM model_targets WHERE batch_id = $1`,
    [batchId],
  );
  return result.rows.map((row) => row.status);
}

/**
 * 把 target 加入批次（重复加入 no-op）。
 *
 * @param executor 事务执行器。
 * @param targetId target id。
 * @param batchId 批次 id。
 */
export async function setTargetBatch(
  executor: ModelLibrarySqlExecutor,
  targetId: string,
  batchId: string,
): Promise<void> {
  await executor.query(
    `UPDATE model_targets SET batch_id = $2, updated_at = now() WHERE id = $1 AND batch_id IS DISTINCT FROM $2`,
    [targetId, batchId],
  );
}

/**
 * 插入 run（`queued`；唯一索引保证每个 target 至多一个 run）。
 *
 * @param executor 事务执行器。
 * @param input run 字段。
 * @returns run 行。
 */
export async function insertRun(
  executor: ModelLibrarySqlExecutor,
  input: { readonly id: string; readonly targetId: string; readonly createdBy: string; readonly now: Date },
): Promise<ModelRunRow> {
  const result = await executor.query<Raw>(
    `INSERT INTO model_runs (id, target_id, status, created_by, created_at)
     VALUES ($1, $2, 'queued', $3, $4) RETURNING *`,
    [input.id, input.targetId, input.createdBy, input.now],
  );
  return mapRun(requireRow(result.rows[0]));
}

/**
 * 按 run id 读取 run（不加锁）。
 *
 * @param executor 事务执行器。
 * @param runId run id。
 * @returns run 行；不存在返回 null。
 */
export async function selectRun(
  executor: ModelLibrarySqlExecutor,
  runId: string,
): Promise<ModelRunRow | null> {
  const result = await executor.query<Raw>(`SELECT * FROM model_runs WHERE id = $1`, [runId]);
  const row = result.rows[0];
  return row === undefined ? null : mapRun(row);
}

/**
 * 锁定 run 行。
 *
 * @param executor 事务执行器。
 * @param runId run id。
 * @returns run 行；不存在返回 null。
 */
export async function lockRun(
  executor: ModelLibrarySqlExecutor,
  runId: string,
): Promise<ModelRunRow | null> {
  const result = await executor.query<Raw>(`SELECT * FROM model_runs WHERE id = $1 FOR UPDATE`, [runId]);
  const row = result.rows[0];
  return row === undefined ? null : mapRun(row);
}

/**
 * 按 target 读取 run（0..1）。
 *
 * @param executor 事务执行器。
 * @param targetId target id。
 * @returns run 行；不存在返回 null。
 */
export async function selectRunByTarget(
  executor: ModelLibrarySqlExecutor,
  targetId: string,
): Promise<ModelRunRow | null> {
  const result = await executor.query<Raw>(
    `SELECT * FROM model_runs WHERE target_id = $1 LIMIT 1`,
    [targetId],
  );
  const row = result.rows[0];
  return row === undefined ? null : mapRun(row);
}

/**
 * 读取模型当前活跃 run（`queued`/`running`；工作台派生）。
 *
 * @param executor 事务执行器。
 * @param modelIds 模型 id 集合。
 * @returns 模型 id → 活跃 run 行。
 */
export async function selectActiveRuns(
  executor: ModelLibrarySqlExecutor,
  modelIds: readonly string[],
): Promise<ReadonlyMap<string, ModelRunRow>> {
  if (modelIds.length === 0) {
    return new Map();
  }
  const result = await executor.query<Raw>(
    `SELECT DISTINCT ON (ti.model_id) r.*, ti.model_id AS target_model_id
       FROM model_runs r
       JOIN model_targets ti ON ti.id = r.target_id
      WHERE ti.model_id = ANY($1::uuid[])
        AND r.status IN ('queued', 'running')
      ORDER BY ti.model_id, r.created_at DESC, r.id DESC`,
    [[...modelIds]],
  );
  const map = new Map<string, ModelRunRow>();
  for (const row of result.rows) {
    const run = mapRun(row);
    map.set(String(row.target_model_id), run);
  }
  return map;
}

/**
 * 统计模型活跃 run 数（删除守卫/详情摘要）。
 *
 * @param executor 事务执行器。
 * @param modelId 模型 id。
 * @returns 活跃 run 数。
 */
export async function countActiveRuns(
  executor: ModelLibrarySqlExecutor,
  modelId: string,
): Promise<number> {
  const result = await executor.query<{ count: string }>(
    `SELECT count(*)::text AS count
       FROM model_runs r
       JOIN model_targets ti ON ti.id = r.target_id
      WHERE ti.model_id = $1 AND r.status IN ('queued', 'running')`,
    [modelId],
  );
  return Number(result.rows[0]?.count ?? '0');
}

/**
 * 统计全局活跃 run 数（健康视图）。
 *
 * @param executor 事务执行器。
 * @returns 活跃 run 数。
 */
export async function countGlobalActiveRuns(executor: ModelLibrarySqlExecutor): Promise<number> {
  const result = await executor.query<{ count: string }>(
    `SELECT count(*)::text AS count FROM model_runs WHERE status IN ('queued', 'running')`,
  );
  return Number(result.rows[0]?.count ?? '0');
}

/**
 * 标记 run 开始执行（仅 `queued` 可迁移；按 runId 幂等，已开始/终态不改）。
 *
 * @param executor 事务执行器。
 * @param runId run id。
 * @param now 开始时间。
 * @returns 更新后的 run 行；状态不允许返回 null。
 */
export async function markRunRunning(
  executor: ModelLibrarySqlExecutor,
  runId: string,
  now: Date,
): Promise<ModelRunRow | null> {
  const result = await executor.query<Raw>(
    `UPDATE model_runs SET status = 'running', started_at = COALESCE(started_at, $2)
      WHERE id = $1 AND status = 'queued'
    RETURNING *`,
    [runId, now],
  );
  const row = result.rows[0];
  return row === undefined ? null : mapRun(row);
}

/**
 * 标记 run 成功并登记候选摘要（仅活跃 run 可迁移）。
 *
 * @param executor 事务执行器。
 * @param runId run id。
 * @param contentDigest 候选 revision 摘要。
 * @param now 结束时间。
 * @returns 更新后的 run 行；状态不允许返回 null。
 */
export async function markRunSucceeded(
  executor: ModelLibrarySqlExecutor,
  runId: string,
  contentDigest: string,
  now: Date,
): Promise<ModelRunRow | null> {
  const result = await executor.query<Raw>(
    `UPDATE model_runs
        SET status = 'succeeded', content_digest = $2, finished_at = $3, error_code = NULL, error_summary = NULL
      WHERE id = $1 AND status IN ('queued', 'running')
    RETURNING *`,
    [runId, contentDigest, now],
  );
  const row = result.rows[0];
  return row === undefined ? null : mapRun(row);
}

/**
 * 标记 run 失败/取消（仅活跃 run 可迁移；终态不可逆）。
 *
 * @param executor 事务执行器。
 * @param input run id、终态、错误码与脱敏摘要。
 * @returns 更新后的 run 行；状态不允许返回 null。
 */
export async function markRunFinished(
  executor: ModelLibrarySqlExecutor,
  input: {
    readonly runId: string;
    readonly status: 'failed' | 'cancelled';
    readonly errorCode: string | null;
    readonly errorSummary: string | null;
    readonly now: Date;
  },
): Promise<ModelRunRow | null> {
  const result = await executor.query<Raw>(
    `UPDATE model_runs
        SET status = $2, error_code = $3, error_summary = $4, finished_at = $5
      WHERE id = $1 AND status IN ('queued', 'running')
    RETURNING *`,
    [input.runId, input.status, input.errorCode, input.errorSummary, input.now],
  );
  const row = result.rows[0];
  return row === undefined ? null : mapRun(row);
}

/**
 * 登记取消请求时间（执行中的 run；重复请求 no-op）。
 *
 * @param executor 事务执行器。
 * @param runId run id。
 * @param now 请求时间。
 * @returns 更新后的 run 行；不存在返回 null。
 */
export async function markRunCancelRequested(
  executor: ModelLibrarySqlExecutor,
  runId: string,
  now: Date,
): Promise<ModelRunRow | null> {
  const result = await executor.query<Raw>(
    `UPDATE model_runs SET cancel_requested_at = COALESCE(cancel_requested_at, $2)
      WHERE id = $1 AND status IN ('queued', 'running')
    RETURNING *`,
    [runId, now],
  );
  const row = result.rows[0];
  return row === undefined ? null : mapRun(row);
}

/**
 * 把 revision 的 `registered_by_run_id` 置空（run 清理时；本任务不清理终态 run）。
 *
 * @param executor 事务执行器。
 * @param runId run id。
 */
export async function clearRevisionRunReference(
  executor: ModelLibrarySqlExecutor,
  runId: string,
): Promise<void> {
  await executor.query(
    `UPDATE model_revisions SET registered_by_run_id = NULL WHERE registered_by_run_id = $1`,
    [runId],
  );
}

/**
 * 写入 run 的内容生产链执行标识（端口入队时同事务调用）。
 *
 * @remarks `execution_ref` 只用于排障、取消与执行视图读取，不构成第二套状态；重复写入同一值幂等。
 * @param executor 事务执行器。
 * @param runId run id。
 * @param executionRef 内容链执行引用（生产 Run id）；null 表示无执行引用。
 */
export async function setRunExecutionRef(
  executor: ModelLibrarySqlExecutor,
  runId: string,
  executionRef: string | null,
): Promise<void> {
  await executor.query(
    `UPDATE model_runs SET execution_ref = $2 WHERE id = $1 AND execution_ref IS DISTINCT FROM $2`,
    [runId, executionRef],
  );
}

/**
 * 读取 pending 状态审核值（复审覆盖前置条件使用）。
 *
 * @returns 固定 `pending`（保证与数据库 CHECK 词表一致）。
 */
export function pendingReviewStatus(): ModelReviewStatus {
  return 'pending';
}

/**
 * target 行映射。
 *
 * @param row 原始行。
 * @returns target 行。
 */
export function mapTarget(row: Raw): ModelTargetRow {
  return {
    id: String(row.id),
    model_id: String(row.model_id),
    batch_id: row.batch_id === null || row.batch_id === undefined ? null : String(row.batch_id),
    item_id: row.item_id === null || row.item_id === undefined ? null : String(row.item_id),
    spec: asObject(row.spec),
    status: row.status as ModelTargetStatusRow,
    created_by: row.created_by === null || row.created_by === undefined ? null : String(row.created_by),
    created_at: toDate(row.created_at),
    updated_at: toDate(row.updated_at),
  };
}

/**
 * batch 行映射。
 *
 * @param row 原始行。
 * @returns 批次行。
 */
export function mapBatch(row: Raw): ModelBatchRow {
  return {
    id: String(row.id),
    name: String(row.name),
    status: row.status as ModelBatchStatusRow,
    created_by: row.created_by === null || row.created_by === undefined ? null : String(row.created_by),
    created_at: toDate(row.created_at),
    updated_at: toDate(row.updated_at),
  };
}

/**
 * run 行映射。
 *
 * @param row 原始行。
 * @returns run 行。
 */
export function mapRun(row: Raw): ModelRunRow {
  return {
    id: String(row.id),
    target_id: String(row.target_id),
    status: row.status as ModelRunStatusRow,
    execution_ref: row.execution_ref === null || row.execution_ref === undefined ? null : String(row.execution_ref),
    content_digest:
      row.content_digest === null || row.content_digest === undefined ? null : String(row.content_digest),
    error_code: row.error_code === null || row.error_code === undefined ? null : String(row.error_code),
    error_summary:
      row.error_summary === null || row.error_summary === undefined ? null : String(row.error_summary),
    cancel_requested_at:
      row.cancel_requested_at === null || row.cancel_requested_at === undefined
        ? null
        : toDate(row.cancel_requested_at),
    created_by: row.created_by === null || row.created_by === undefined ? null : String(row.created_by),
    created_at: toDate(row.created_at),
    started_at: row.started_at === null || row.started_at === undefined ? null : toDate(row.started_at),
    finished_at: row.finished_at === null || row.finished_at === undefined ? null : toDate(row.finished_at),
  };
}

/**
 * 读取首行；缺失时抛实现缺陷错误。
 *
 * @param row 原始行。
 * @returns 非空行。
 */
function requireRow(row: Raw | undefined): Raw {
  if (row === undefined) {
    throw new TypeError('工作台写入未返回行');
  }
  return row;
}

/**
 * 时间列 → Date。
 *
 * @param value 原始值。
 * @returns Date。
 */
function toDate(value: unknown): Date {
  return value instanceof Date ? value : new Date(String(value));
}

/**
 * jsonb 对象值规范化。
 *
 * @param value 原始值。
 * @returns JSON 对象。
 */
function asObject(value: unknown): Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Readonly<Record<string, unknown>>)
    : {};
}

/**
 * 按候选 revision 摘要读取等待审核的 target（审核/预览确认收束 target 用）。
 *
 * @param executor 事务执行器。
 * @param modelId 模型 id。
 * @param contentDigest 候选 revision 内容摘要。
 * @returns 匹配的 target 行；不存在返回 null。
 */
export async function selectReviewPendingTargetForRevision(
  executor: ModelLibrarySqlExecutor,
  modelId: string,
  contentDigest: string,
): Promise<ModelTargetRow | null> {
  const result = await executor.query<Raw>(
    `SELECT ti.*
       FROM model_targets ti
       JOIN model_runs r ON r.target_id = ti.id
      WHERE ti.model_id = $1
        AND ti.status = 'review_pending'
        AND r.content_digest = $2
      LIMIT 1`,
    [modelId, contentDigest],
  );
  const row = result.rows[0];
  return row === undefined ? null : mapTarget(row);
}

/**
 * 读取批次内全部 target 行（批次取消/状态重算用）。
 *
 * @param executor 事务执行器。
 * @param batchId 批次 id。
 * @returns target 行。
 */
export async function selectBatchTargets(
  executor: ModelLibrarySqlExecutor,
  batchId: string,
): Promise<ModelTargetRow[]> {
  const result = await executor.query<Raw>(
    `SELECT * FROM model_targets WHERE batch_id = $1 ORDER BY created_at ASC, id ASC`,
    [batchId],
  );
  return result.rows.map(mapTarget);
}

/**
 * 按 target id 读取 target（不按模型过滤；调用方校验模型归属）。
 *
 * @param executor 事务执行器。
 * @param targetId target id。
 * @returns target 行；不存在返回 null。
 */
export async function selectTargetById(
  executor: ModelLibrarySqlExecutor,
  targetId: string,
): Promise<ModelTargetRow | null> {
  const result = await executor.query<Raw>(`SELECT * FROM model_targets WHERE id = $1`, [
    targetId,
  ]);
  const row = result.rows[0];
  return row === undefined ? null : mapTarget(row);
}
