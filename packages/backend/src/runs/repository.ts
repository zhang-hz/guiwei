import { randomUUID } from 'node:crypto';

import type { RunStatus, RunStepType } from '@guiwei/shared';

import type { SqlExecutor } from '../db/query.js';
import type { CreateProductionRunInput, CreateRuntimeRunInput, RunErrorInfo, RunRow, RunStepRow } from './types.js';

/**
 * Run 仓储：`runs` / `run_steps` 的唯一 SQL 出口。
 *
 * 职责：封装运行时 Run 摘要、生产 Run 状态迁移、检查点、步骤追加与启动恢复的 SQL；
 * 任务基础设施（Worker claim）对关联 Run 的 queued→running 更新也集中在这里，避免多处手写 SQL。
 *
 * 约束：`runs` 摘要与 `run_steps` 均按保留策略清理（30/90 天），本任务不实现清理；
 * `run_steps` 只追加，应用层不得 UPDATE/DELETE。
 *
 * 权威文档：`docs/architecture/implementation/backend.md` §8.2；DDL：data-and-api §4.7。
 */

/**
 * 插入运行时 Run 摘要（API 调用 AI 时）。
 *
 * @param tx 系统作用域事务。
 * @param input 运行时 Run 参数。
 * @returns 新 Run 行；状态为 running。
 */
export async function insertRuntimeRun(
  tx: SqlExecutor,
  input: CreateRuntimeRunInput,
): Promise<RunRow> {
  const scope =
    input.scope ?? (input.familyId === null ? ('system' as const) : ('family' as const));
  const result = await tx.query<RunRow>(
    `INSERT INTO runs
       (id, job_id, family_id, scope, kind, capability, profile, profile_version, call_version,
        status, input)
     VALUES ($1, NULL, $2, $3, 'runtime', $4, $5, $6, $7, 'running', $8::jsonb)
     RETURNING *`,
    [
      randomUUID(),
      input.familyId,
      scope,
      input.capability,
      input.profile,
      input.profileVersion ?? null,
      input.callVersion ?? null,
      JSON.stringify(input.input ?? {}),
    ],
  );
  const row = result.rows[0];
  if (row === undefined) {
    throw new Error('运行时 Run 写入失败');
  }
  return row;
}

/**
 * 插入生产 Run（与 job 同事务）。
 *
 * @param tx 系统作用域事务。
 * @param input 生产 Run 参数。
 * @returns 新 Run 行；状态为 queued。
 */
export async function insertProductionRun(
  tx: SqlExecutor,
  input: CreateProductionRunInput,
): Promise<RunRow> {
  const scope =
    input.scope ?? (input.familyId === null ? ('system' as const) : ('family' as const));
  if ((scope === 'system') !== (input.familyId === null)) {
    throw new Error('Run 作用域与 family_id 不一致');
  }
  const result = await tx.query<RunRow>(
    `INSERT INTO runs
       (id, job_id, family_id, scope, kind, capability, profile, profile_version, call_version,
        status, input)
     VALUES ($1, $2, $3, $4, 'production', $5, $6, $7, $8, 'queued', $9::jsonb)
     RETURNING *`,
    [
      randomUUID(),
      input.jobId,
      input.familyId,
      scope,
      input.capability,
      input.profile,
      input.profileVersion ?? null,
      input.callVersion ?? null,
      JSON.stringify(input.input ?? {}),
    ],
  );
  const row = result.rows[0];
  if (row === undefined) {
    throw new Error('生产 Run 写入失败');
  }
  return row;
}

/**
 * 按 ID 查询 Run。
 *
 * @param executor 执行器。
 * @param runId Run ID。
 * @returns Run 行；不存在时 null。
 */
export async function selectRunById(executor: SqlExecutor, runId: string): Promise<RunRow | null> {
  const result = await executor.query<RunRow>('SELECT * FROM runs WHERE id = $1', [runId]);
  return result.rows[0] ?? null;
}

/**
 * 按 task ID 查询最近一次生产 Run。
 *
 * @param executor 执行器。
 * @param jobId 任务 ID。
 * @returns Run 行；不存在时 null。
 */
export async function selectRunByJobId(executor: SqlExecutor, jobId: string): Promise<RunRow | null> {
  const result = await executor.query<RunRow>(
    `SELECT * FROM runs
      WHERE job_id = $1 AND kind = 'production'
      ORDER BY created_at DESC
      LIMIT 1`,
    [jobId],
  );
  return result.rows[0] ?? null;
}

/**
 * 按 ID 查询并加行锁（状态迁移前使用）。
 *
 * @param tx 事务执行器。
 * @param runId Run ID。
 * @returns Run 行；不存在时 null。
 */
export async function selectRunByIdForUpdate(
  tx: SqlExecutor,
  runId: string,
): Promise<RunRow | null> {
  const result = await tx.query<RunRow>('SELECT * FROM runs WHERE id = $1 FOR UPDATE', [runId]);
  return result.rows[0] ?? null;
}

/** 状态迁移时允许更新的附加字段。 */
export interface RunStatusPatch {
  readonly waitingReason?: string | null;
  readonly output?: Readonly<Record<string, unknown>> | null;
  readonly error?: RunErrorInfo | null;
  readonly checkpoint?: Readonly<Record<string, unknown>> | null;
  readonly fillFinishedAt?: boolean;
}

/**
 * 更新 Run 状态与附加字段。
 *
 * @param tx 事务执行器。
 * @param runId Run ID。
 * @param status 目标状态。
 * @param patch 附加字段。
 * @returns 更新后的 Run 行；Run 不存在时 null。
 */
export async function updateRunStatus(
  tx: SqlExecutor,
  runId: string,
  status: RunStatus,
  patch: RunStatusPatch = {},
): Promise<RunRow | null> {
  const result = await tx.query<RunRow>(
    `UPDATE runs
        SET status = $2,
            waiting_reason = CASE WHEN $3::boolean THEN $4::text ELSE waiting_reason END,
            output = CASE WHEN $5::boolean THEN $6::jsonb ELSE output END,
            error = CASE WHEN $7::boolean THEN $8::jsonb ELSE error END,
            -- 终态必须清空检查点正文：中间内容随终态一起回收（G-02），不依赖调用方记得清理。
            checkpoint = CASE
              WHEN $9::boolean THEN $10::jsonb
              WHEN $2 IN ('done', 'failed', 'canceled') THEN NULL
              ELSE checkpoint
            END,
            updated_at = now(),
            finished_at = CASE WHEN $11::boolean THEN now() ELSE finished_at END
      WHERE id = $1
      RETURNING *`,
    [
      runId,
      status,
      patch.waitingReason !== undefined,
      patch.waitingReason ?? null,
      patch.output !== undefined,
      patch.output === undefined || patch.output === null ? null : JSON.stringify(patch.output),
      patch.error !== undefined,
      patch.error === undefined || patch.error === null ? null : JSON.stringify(patch.error),
      patch.checkpoint !== undefined,
      patch.checkpoint === undefined || patch.checkpoint === null
        ? null
        : JSON.stringify(patch.checkpoint),
      patch.fillFinishedAt ?? false,
    ],
  );
  return result.rows[0] ?? null;
}

/**
 * 保存检查点（不改变状态）。
 *
 * @param tx 事务执行器。
 * @param runId Run ID。
 * @param checkpoint 检查点数据。
 * @returns 更新后的 Run 行；不存在时 null。
 */
export async function updateRunCheckpoint(
  tx: SqlExecutor,
  runId: string,
  checkpoint: Readonly<Record<string, unknown>>,
): Promise<RunRow | null> {
  const result = await tx.query<RunRow>(
    'UPDATE runs SET checkpoint = $2::jsonb, updated_at = now() WHERE id = $1 RETURNING *',
    [runId, JSON.stringify(checkpoint)],
  );
  return result.rows[0] ?? null;
}

/**
 * 清空检查点正文（终态清理使用；只保留状态/错误摘要）。
 *
 * @param tx 事务执行器。
 * @param runId Run ID。
 * @returns 更新后的 Run 行；不存在时 null。
 */
export async function clearRunCheckpoint(
  tx: SqlExecutor,
  runId: string,
): Promise<RunRow | null> {
  const result = await tx.query<RunRow>(
    'UPDATE runs SET checkpoint = NULL, updated_at = now() WHERE id = $1 RETURNING *',
    [runId],
  );
  return result.rows[0] ?? null;
}

/**
 * 把 Run 关联到新的任务（等待用户后 continue/check 以新 job 恢复同一 Run）。
 *
 * @param tx 事务执行器。
 * @param runId Run ID。
 * @param jobId 新任务 id。
 * @returns 更新后的 Run 行；不存在时 null。
 */
export async function updateRunJob(
  tx: SqlExecutor,
  runId: string,
  jobId: string,
): Promise<RunRow | null> {
  const result = await tx.query<RunRow>(
    'UPDATE runs SET job_id = $2, updated_at = now() WHERE id = $1 RETURNING *',
    [runId, jobId],
  );
  return result.rows[0] ?? null;
}

/**
 * 追加运行步骤（seq 在同一 Run 内严格递增）。
 *
 * @param tx 事务执行器。
 * @param runId Run ID。
 * @param type 步骤类型。
 * @param data 步骤数据。
 * @returns 新步骤序号。
 */
export async function insertRunStep(
  tx: SqlExecutor,
  runId: string,
  type: RunStepType,
  data: Readonly<Record<string, unknown>>,
): Promise<number> {
  const result = await tx.query<{ seq: string }>(
    `INSERT INTO run_steps (id, run_id, seq, type, data)
     SELECT $1, $2, COALESCE(MAX(seq), 0) + 1, $3, $4::jsonb
       FROM run_steps
      WHERE run_id = $2
     RETURNING seq`,
    [randomUUID(), runId, type, JSON.stringify(data)],
  );
  return Number(result.rows[0]?.seq ?? '0');
}

/**
 * 读取 Run 的全部步骤（按 seq 升序）。
 *
 * @param executor 执行器。
 * @param runId Run ID。
 * @returns 步骤列表。
 */
export async function selectRunSteps(executor: SqlExecutor, runId: string): Promise<RunStepRow[]> {
  const result = await executor.query<RunStepRow>(
    'SELECT * FROM run_steps WHERE run_id = $1 ORDER BY seq ASC',
    [runId],
  );
  return result.rows;
}

/**
 * 启动恢复：把上次异常退出遗留的 running 生产 Run 置 failed（WORKER_RESTART）。
 *
 * @remarks 终态与检查点清理在**同一条 UPDATE** 内完成（G-02：只改状态会留下
 * checkpoint 直到 90 天保留期）；返回行用于调用方在同一事务内继续清理工作区等域内容。
 *
 * @param tx 事务执行器。
 * @returns 被置失败的 Run 行。
 */
export async function failRunningProductionRuns(tx: SqlExecutor): Promise<RunRow[]> {
  const result = await tx.query<RunRow>(
    `UPDATE runs
        SET status = 'failed',
            error = $1::jsonb,
            checkpoint = NULL,
            updated_at = now(),
            finished_at = now()
      WHERE kind = 'production' AND status = 'running'
      RETURNING *`,
    [JSON.stringify({ code: 'WORKER_RESTART', message: 'Worker 重启，Run 失败', retryable: false })],
  );
  return result.rows;
}

/**
 * 按 task ID 查询生产 Run 并加行锁（任务终结收敛使用）。
 *
 * @param tx 事务执行器。
 * @param jobId 任务 ID。
 * @returns Run 行；不存在时 null。
 */
export async function selectRunByJobIdForUpdate(
  tx: SqlExecutor,
  jobId: string,
): Promise<RunRow | null> {
  const result = await tx.query<RunRow>(
    `SELECT * FROM runs
      WHERE job_id = $1 AND kind = 'production'
      ORDER BY created_at DESC
      LIMIT 1
      FOR UPDATE`,
    [jobId],
  );
  return result.rows[0] ?? null;
}

/**
 * 查询超过 TTL 仍停在 `waiting_human` 的生产 Run（加行锁，跳过已被并发锁定行）。
 *
 * @param tx 事务执行器。
 * @param updatedBefore 只取 `updated_at` 早于该时刻的 Run（TTL 截止）。
 * @param limit 单批上限。
 * @returns 待收尾 Run 行。
 */
export async function selectWaitingHumanRunsBefore(
  tx: SqlExecutor,
  updatedBefore: Date,
  limit: number,
): Promise<RunRow[]> {
  const result = await tx.query<RunRow>(
    `SELECT * FROM runs
      WHERE kind = 'production' AND status = 'waiting_human' AND updated_at < $1
      ORDER BY updated_at ASC
      LIMIT $2
      FOR UPDATE SKIP LOCKED`,
    [updatedBefore, limit],
  );
  return result.rows;
}

/**
 * 清空一批终态 Run 的检查点正文（终态残留收敛；幂等、分批）。
 *
 * @param tx 事务执行器。
 * @param limit 单批上限。
 * @returns 清理行数。
 */
export async function clearTerminalRunCheckpoints(tx: SqlExecutor, limit: number): Promise<number> {
  const result = await tx.query(
    `UPDATE runs
        SET checkpoint = NULL, updated_at = now()
      WHERE id IN (
        SELECT id FROM runs
         WHERE status IN ('done', 'failed', 'canceled') AND checkpoint IS NOT NULL
         ORDER BY updated_at ASC
         LIMIT $1
      )`,
    [limit],
  );
  return result.rowCount ?? 0;
}
