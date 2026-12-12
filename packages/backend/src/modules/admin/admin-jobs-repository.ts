/**
 * 任务管理仓储：家庭内任务列表/详情投影与 dead→queued 重试。
 *
 * 职责：为管理台任务看板与 CLI 运维提供任务读模型（含生产 Run/最近事件摘要）与重试状态迁移；
 * 只操作 `jobs`/`job_events`/`runs` 基础设施表（任务域，非业务数据）。
 *
 * 权威文档：`docs/architecture/implementation/data-and-api.md` §7.14、§7.16；
 * `docs/architecture/implementation/backend.md` §7.3、§8.1；ADR-162（跨模块只读聚合例外）。
 *
 * 边界（BIM-4 例外，ADR-162）：任务/Run/事件投影是管理台**只读聚合读模型**；唯一的写是管理台
 * 运维重试的状态迁移（`dead → queued`，经任务状态机语义、写 job 事件，不写业务模块表）。
 * 不修改任务业务载荷、不删除任务/事件行；新增跨模块读取需评审。
 *
 * 维护归属：管理与运维。
 */
import type { JobStatus, JobType, RunStatus, RunWaitReason } from '@guiwei/shared';

import type { SqlExecutor } from '../../db/query.js';
import type { AdminJobRow, AdminJobsFilter } from './types.js';

/** 任务管理列表行：`AdminJobRow` 附加数据库原始微秒时间；只用于生成稳定 keyset 游标。 */
interface AdminJobListRow extends AdminJobRow {
  readonly cursor_at: string;
}

/** 任务管理列表原始行。 */
interface RawAdminJobRow {
  id: string;
  family_id: string | null;
  type: JobType;
  status: JobStatus;
  stage: string | null;
  progress: number;
  attempts: number;
  max_attempts: number;
  last_error: unknown;
  created_at: Date;
  updated_at: Date;
  finished_at: Date | null;
  cancel_requested_at: Date | null;
  run_id: string | null;
  run_status: RunStatus | null;
  waiting_reason: RunWaitReason | null;
  progress_message: string | null;
  done_result: unknown;
  cursor_at: string;
}

/** 行映射：任务管理列表。 */
function mapAdminJob(row: RawAdminJobRow): AdminJobListRow {
  return {
    id: row.id,
    family_id: row.family_id,
    type: row.type,
    status: row.status,
    stage: row.stage,
    progress: row.progress,
    attempts: row.attempts,
    max_attempts: row.max_attempts,
    last_error: row.last_error,
    created_at: row.created_at,
    updated_at: row.updated_at,
    finished_at: row.finished_at,
    cancel_requested_at: row.cancel_requested_at,
    run_id: row.run_id,
    run_status: row.run_status,
    waiting_reason: row.waiting_reason,
    progress_message: row.progress_message,
    done_result: row.done_result,
    cursor_at: row.cursor_at,
  };
}

/** 任务管理列表查询（与模型工作室共用投影）。 */
const ADMIN_JOB_SELECT = `
  SELECT j.id, j.family_id, j.type, j.status, j.stage, j.progress, j.attempts, j.max_attempts,
         j.last_error, j.cancel_requested_at, j.created_at, j.updated_at, j.finished_at,
         r.id AS run_id, r.status AS run_status, r.waiting_reason,
         p.message AS progress_message,
         d.result AS done_result,
         to_char(j.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS cursor_at
    FROM jobs j
    LEFT JOIN LATERAL (
      SELECT r.id, r.status, r.waiting_reason
        FROM runs r WHERE r.job_id = j.id ORDER BY r.created_at DESC LIMIT 1
    ) r ON true
    LEFT JOIN LATERAL (
      SELECT e.data->>'message' AS message
        FROM job_events e WHERE e.job_id = j.id AND e.event = 'progress'
       ORDER BY e.seq DESC LIMIT 1
    ) p ON true
    LEFT JOIN LATERAL (
      SELECT e.data->'result' AS result
        FROM job_events e WHERE e.job_id = j.id AND e.event = 'done'
       ORDER BY e.seq DESC LIMIT 1
    ) d ON true`;

/**
 * 查询任务列表（家庭内、可筛状态/类型/类型前缀、游标分页）。
 *
 * @param executor 事务/池执行器。
 * @param filter 家庭与筛选。
 * @returns 本页行与是否还有下一页。
 */
export async function listAdminJobRows(
  executor: SqlExecutor,
  filter: AdminJobsFilter,
): Promise<{ readonly rows: AdminJobListRow[]; readonly hasMore: boolean }> {
  const params: unknown[] = [filter.familyId];
  const conditions = ['j.family_id = $1'];
  if (filter.status !== undefined) {
    params.push(filter.status);
    conditions.push(`j.status = $${params.length}`);
  }
  if (filter.type !== undefined) {
    params.push(filter.type);
    conditions.push(`j.type = $${params.length}`);
  }
  if (filter.typePrefix !== undefined && filter.typePrefix.length > 0) {
    params.push(`${filter.typePrefix}%`);
    conditions.push(`j.type LIKE $${params.length}`);
  }
  if (filter.cursor !== null && filter.cursor !== undefined) {
    params.push(filter.cursor.createdAt, filter.cursor.id);
    conditions.push(
      `(j.created_at, j.id) < ($${params.length - 1}::timestamptz, $${params.length}::uuid)`,
    );
  }
  params.push(filter.limit + 1);
  const result = await executor.query<RawAdminJobRow>(
    `${ADMIN_JOB_SELECT} WHERE ${conditions.join(' AND ')}
      ORDER BY j.created_at DESC, j.id DESC
      LIMIT $${params.length}`,
    params,
  );
  const rows = result.rows.map(mapAdminJob);
  const hasMore = rows.length > filter.limit;
  return { rows: hasMore ? rows.slice(0, filter.limit) : rows, hasMore };
}

/**
 * 读取任务详情（家庭内）。
 *
 * @param executor 事务/池执行器。
 * @param familyId 家庭 id。
 * @param jobId 任务 id。
 * @returns 行或 null。
 */
export async function selectAdminJobRow(
  executor: SqlExecutor,
  familyId: string,
  jobId: string,
): Promise<AdminJobRow | null> {
  const result = await executor.query<RawAdminJobRow>(
    `${ADMIN_JOB_SELECT} WHERE j.family_id = $1 AND j.id = $2 LIMIT 1`,
    [familyId, jobId],
  );
  const row = result.rows[0];
  return row === undefined ? null : mapAdminJob(row);
}

/**
 * 读取任务关联生产 Run 的状态（重试白名单判定）。
 *
 * @param executor 事务执行器。
 * @param jobId 任务 id。
 * @returns 最近生产 Run 的状态；没有 Run 时 null。
 */
export async function selectProductionRunStatusForJob(
  executor: SqlExecutor,
  jobId: string,
): Promise<RunStatus | null> {
  const result = await executor.query<{ status: RunStatus }>(
    `SELECT status FROM runs
      WHERE job_id = $1 AND kind = 'production'
      ORDER BY created_at DESC
      LIMIT 1`,
    [jobId],
  );
  return result.rows[0]?.status ?? null;
}

/**
 * 任务重试（`dead → queued`，重置尝试次数与终结字段）。
 *
 * @param executor 事务执行器。
 * @param familyId 家庭 id。
 * @param jobId 任务 id。
 * @returns 更新后的任务行；非 dead/跨家庭返回 null。
 */
export async function retryDeadJob(
  executor: SqlExecutor,
  familyId: string,
  jobId: string,
): Promise<{ id: string; type: JobType; status: JobStatus; attempts: number } | null> {
  const result = await executor.query<{
    id: string;
    type: JobType;
    status: JobStatus;
    attempts: number;
  }>(
    `UPDATE jobs
        SET status = 'queued', attempts = 0, last_error = NULL, run_at = now(),
            finished_at = NULL, updated_at = now()
      WHERE id = $1 AND family_id = $2 AND status = 'dead'
        -- G-12：Clay 任务不得复活终态 Run 的副作用（模型域重试应新建生成，而不是重放旧 job）。
        AND (
          type NOT LIKE 'clay.%'
          OR NOT EXISTS (
            SELECT 1 FROM runs r
             WHERE r.job_id = jobs.id
               AND r.kind = 'production'
               AND r.status IN ('done', 'failed', 'canceled')
          )
        )
      RETURNING id, type, status, attempts`,
    [jobId, familyId],
  );
  const row = result.rows[0];
  if (row === undefined) {
    return null;
  }
  await executor.query(
    `INSERT INTO job_events (job_id, seq, event, data)
     SELECT $1, COALESCE(max(seq), 0) + 1, 'progress', $2::jsonb FROM job_events WHERE job_id = $1`,
    [jobId, JSON.stringify({ jobId, status: 'queued', stage: null, progress: 0, message: '管理员重试' })],
  );
  return row;
}

