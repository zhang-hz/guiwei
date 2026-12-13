/**
 * 客户端优先渲染协调器仓储：`clay_render_clients` / `clay_render_tasks` 的 SQL 集中层。
 *
 * 职责：只做参数化 SQL 与行映射；状态机/校验/幂等由 `render-lease.ts` 负责。
 *
 * 边界：本文件不 import 事务类型以外的业务模块；不写日志；单测通过结构假 executor 覆盖条件更新语义。
 *
 * 权威设计：`docs/progress/clay-client-model-system-design.md` §5；迁移 `0018_clay_render_client_leases.sql` 与 `0023_client_render_dispatch.sql`。
 */
import type { SqlExecutor } from '../../db/query.js';

/** 渲染客户端行。 */
export interface ClayRenderClientRow {
  readonly id: string;
  readonly family_id: string;
  readonly user_id: string;
  readonly client_key: string;
  readonly renderer_version: string;
  readonly platform: string;
  readonly max_concurrent: number;
  readonly state: 'online' | 'draining' | 'offline';
  readonly capabilities: Readonly<Record<string, unknown>>;
  readonly session_id: string | null;
  readonly visible: boolean;
  readonly busy: boolean;
  readonly version_manifest: Readonly<Record<string, unknown>>;
  readonly last_heartbeat_at: Date;
  readonly expires_at: Date;
  readonly lease_expires_at: Date;
  readonly created_at: Date;
  readonly updated_at: Date;
}

/** 渲染任务行。 */
export interface ClayRenderTaskRow {
  readonly id: string;
  readonly family_id: string;
  readonly user_id: string | null;
  readonly model_id: string;
  readonly revision: number | null;
  readonly run_id: string | null;
  readonly kind: 'author-check' | 'final-five' | 'preview';
  readonly purpose: 'model_render' | 'authoring_preview';
  readonly ir_hash: string;
  readonly ir: unknown;
  readonly expected: Readonly<Record<string, unknown>>;
  readonly render_key: string | null;
  readonly view_set_version: string;
  readonly views: readonly string[];
  readonly state: 'queued' | 'claimed' | 'validated' | 'expired' | 'server_fallback' | 'failed' | 'canceled';
  readonly attempts: number;
  readonly max_attempts: number;
  readonly claimed_by: string | null;
  readonly lease_token: string | null;
  readonly claimed_at: Date | null;
  readonly lease_expires_at: Date | null;
  readonly deadline_at: Date | null;
  readonly completed_at: Date | null;
  readonly result: unknown;
  readonly error: unknown;
  readonly fallback_job_id: string | null;
  readonly rendered_by: 'client' | 'server' | null;
  readonly fallback_reason: string | null;
  readonly created_at: Date;
  readonly updated_at: Date;
}

/** 注册/复用客户端输入。 */
export interface UpsertClientInput {
  readonly id: string;
  readonly familyId: string;
  readonly userId: string;
  readonly clientKey: string;
  readonly rendererVersion: string;
  readonly platform: string;
  readonly maxConcurrent: number;
  readonly capabilities: Readonly<Record<string, unknown>>;
  readonly sessionId: string | null;
  readonly visible: boolean;
  readonly busy: boolean;
  readonly versionManifest: Readonly<Record<string, unknown>>;
  readonly expiresAt: Date;
  readonly leaseExpiresAt: Date;
  readonly now: Date;
}

/** 插入任务输入。 */
export interface InsertTaskInput {
  readonly id: string;
  readonly familyId: string;
  readonly userId: string | null;
  readonly modelId: string;
  readonly revision: number | null;
  readonly runId: string | null;
  readonly kind: 'author-check' | 'final-five' | 'preview';
  readonly purpose: 'model_render' | 'authoring_preview';
  readonly irHash: string;
  readonly ir: unknown;
  readonly expected: Readonly<Record<string, unknown>>;
  readonly renderKey: string | null;
  readonly viewSetVersion: string;
  readonly views: readonly string[];
  readonly deadlineAt: Date;
  readonly maxAttempts: number;
  readonly now: Date;
}

/** 领取更新输入。 */
export interface ClaimTaskUpdateInput {
  readonly taskId: string;
  readonly clientId: string;
  readonly leaseToken: string;
  readonly leaseExpiresAt: Date;
  readonly now: Date;
}

/**
 * 按 family+user+clientKey upsert 客户端（重连复用同一行，刷新租约与能力）。
 *
 * @param executor 事务执行器。
 * @param input 客户端字段。
 * @returns 客户端行。
 */
export async function upsertRenderClient(
  executor: SqlExecutor,
  input: UpsertClientInput,
): Promise<ClayRenderClientRow> {
  const result = await executor.query<ClayRenderClientRow>(
    `INSERT INTO clay_render_clients
       (id, family_id, user_id, client_key, renderer_version, platform, max_concurrent,
        state, capabilities, session_id, visible, busy, version_manifest,
        last_heartbeat_at, expires_at, lease_expires_at, created_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, 'online', $8::jsonb, $9, $10, $11, $12::jsonb, $13, $14, $14, $13, $13)
     ON CONFLICT (family_id, user_id, client_key) DO UPDATE SET
       renderer_version = EXCLUDED.renderer_version,
       platform = EXCLUDED.platform,
       max_concurrent = EXCLUDED.max_concurrent,
       state = 'online',
       capabilities = EXCLUDED.capabilities,
       session_id = EXCLUDED.session_id,
       visible = EXCLUDED.visible,
       busy = EXCLUDED.busy,
       version_manifest = EXCLUDED.version_manifest,
       last_heartbeat_at = EXCLUDED.last_heartbeat_at,
       expires_at = EXCLUDED.expires_at,
       lease_expires_at = EXCLUDED.lease_expires_at,
       updated_at = EXCLUDED.updated_at
     RETURNING *`,
    [
      input.id,
      input.familyId,
      input.userId,
      input.clientKey,
      input.rendererVersion,
      input.platform,
      input.maxConcurrent,
      JSON.stringify(input.capabilities),
      input.sessionId,
      input.visible,
      input.busy,
      JSON.stringify(input.versionManifest),
      input.now,
      input.expiresAt,
    ],
  );
  const row = result.rows[0];
  if (row === undefined) {
    throw new Error('渲染客户端 upsert 未返回行');
  }
  return row;
}

/** 读取客户端行。 */
export async function selectRenderClient(
  executor: SqlExecutor,
  clientId: string,
  familyId: string,
): Promise<ClayRenderClientRow | null> {
  const result = await executor.query<ClayRenderClientRow>(
    `SELECT * FROM clay_render_clients WHERE id = $1 AND family_id = $2`,
    [clientId, familyId],
  );
  return result.rows[0] ?? null;
}

/**
 * 读取客户端行并加锁（领取任务时串行化同一客户端的并发请求）。
 *
 * @param executor 事务执行器。
 * @param clientId 客户端 id。
 * @param familyId 家庭作用域。
 * @returns 客户端行或 null。
 */
export async function selectRenderClientForUpdate(
  executor: SqlExecutor,
  clientId: string,
  familyId: string,
): Promise<ClayRenderClientRow | null> {
  const result = await executor.query<ClayRenderClientRow>(
    `SELECT * FROM clay_render_clients WHERE id = $1 AND family_id = $2 FOR UPDATE`,
    [clientId, familyId],
  );
  return result.rows[0] ?? null;
}

/** 心跳：刷新在线状态与租约到期时间。 */
export async function touchRenderClient(
  executor: SqlExecutor,
  input: {
    readonly clientId: string;
    readonly now: Date;
    readonly expiresAt: Date;
    readonly state: 'online' | 'draining';
    readonly visible?: boolean;
    readonly busy?: boolean;
  },
): Promise<void> {
  await executor.query(
    `UPDATE clay_render_clients
        SET state = $3, last_heartbeat_at = $2, expires_at = $4, lease_expires_at = $4,
            visible = COALESCE($5, visible), busy = COALESCE($6, busy), updated_at = $2
      WHERE id = $1`,
    [input.clientId, input.now, input.state, input.expiresAt, input.visible ?? null, input.busy ?? null],
  );
}

/** 客户端下线（释放租约；不删除行，保留审计）。 */
export async function markRenderClientOffline(executor: SqlExecutor, clientId: string, now: Date): Promise<void> {
  await executor.query(
    `UPDATE clay_render_clients SET state = 'offline', busy = false, updated_at = $2 WHERE id = $1`,
    [clientId, now],
  );
}

/** 批量把心跳过期的客户端置 offline。 */
export async function expireStaleRenderClients(executor: SqlExecutor, now: Date): Promise<number> {
  const result = await executor.query(
    `UPDATE clay_render_clients SET state = 'offline', busy = false, updated_at = $1
      WHERE state <> 'offline' AND expires_at < $1`,
    [now],
  );
  return result.rowCount ?? 0;
}

/** 在线客户端数（灰度/兜底判断）。 */
export async function countOnlineRenderClients(
  executor: SqlExecutor,
  familyId: string,
  now: Date,
): Promise<number> {
  const result = await executor.query<{ count: string }>(
    `SELECT count(*)::text AS count FROM clay_render_clients
      WHERE family_id = $1 AND state = 'online' AND expires_at > $2
        AND visible = true AND busy = false
        AND (capabilities->>'webgl') = 'true'
        AND COALESCE((capabilities->>'webgl2')::boolean, false) = true`,
    [familyId, now],
  );
  return Number(result.rows[0]?.count ?? '0');
}

/** 客户端当前持有租约数（maxConcurrent 限制）。 */
export async function countClaimedTasks(executor: SqlExecutor, clientId: string): Promise<number> {
  const result = await executor.query<{ count: string }>(
    `SELECT count(*)::text AS count FROM clay_render_tasks WHERE state = 'claimed' AND claimed_by = $1`,
    [clientId],
  );
  return Number(result.rows[0]?.count ?? '0');
}

/**
 * 插入任务（同家庭+revision+用途活跃任务唯一；冲突返回 null 由调用方读既有行）。
 *
 * @param executor 事务执行器。
 * @param input 任务字段。
 * @returns 新行或 null（活跃任务已存在）。
 */
export async function insertRenderTask(
  executor: SqlExecutor,
  input: InsertTaskInput,
): Promise<ClayRenderTaskRow | null> {
  const result = await executor.query<ClayRenderTaskRow>(
    `INSERT INTO clay_render_tasks
       (id, family_id, user_id, model_id, revision, run_id, kind, purpose, ir_hash, ir, expected, render_key,
        view_set_version, views, state, attempts, max_attempts, deadline_at, created_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, $11::jsonb, $12, $13, $14::jsonb,
             'queued', 0, $15, $16, $17, $17)
     ON CONFLICT DO NOTHING
     RETURNING *`,
    [
      input.id,
      input.familyId,
      input.userId,
      input.modelId,
      input.revision,
      input.runId,
      input.kind,
      input.purpose,
      input.irHash,
      input.ir === null || input.ir === undefined ? null : JSON.stringify(input.ir),
      JSON.stringify(input.expected),
      input.renderKey,
      input.viewSetVersion,
      JSON.stringify(input.views),
      input.maxAttempts,
      input.deadlineAt,
      input.now,
    ],
  );
  return result.rows[0] ?? null;
}

/** 读取同用途活跃任务（幂等创建/重复入队）。 */
export async function selectActiveRenderTask(
  executor: SqlExecutor,
  input: {
    readonly familyId: string;
    readonly modelId: string;
    readonly revision: number | null;
    readonly purpose: string;
    readonly runId?: string | null;
    readonly irHash?: string | null;
    readonly kind?: 'author-check' | 'final-five' | 'preview';
  },
): Promise<ClayRenderTaskRow | null> {
  const byAuthoringIdentity = input.runId != null && input.irHash != null;
  const result = await executor.query<ClayRenderTaskRow>(
    byAuthoringIdentity
      ? `SELECT * FROM clay_render_tasks
          WHERE family_id = $1 AND model_id = $2 AND run_id = $3 AND ir_hash = $4
            AND ($5::text IS NULL OR kind = $5::text)
            AND state IN ('queued', 'claimed', 'server_fallback')
          ORDER BY created_at DESC
          LIMIT 1`
      : `SELECT * FROM clay_render_tasks
          WHERE family_id = $1 AND model_id = $2 AND revision IS NOT DISTINCT FROM $3::int AND purpose = $4
            AND state IN ('queued', 'claimed', 'server_fallback')
          LIMIT 1`,
    byAuthoringIdentity
      ? [input.familyId, input.modelId, input.runId, input.irHash, input.kind ?? null]
      : [input.familyId, input.modelId, input.revision, input.purpose],
  );
  return result.rows[0] ?? null;
}

/**
 * 选择可领取任务（单写者：`FOR UPDATE SKIP LOCKED` + 条件更新）。
 *
 * @param executor 事务执行器。
 * @param input 家庭/用途过滤与 now。
 * @returns 已领取行；无任务返回 null。
 */
export async function claimRenderTask(
  executor: SqlExecutor,
  input: {
    readonly familyId: string;
    readonly purpose: string | null;
    readonly clientId: string;
    readonly leaseToken: string;
    readonly leaseExpiresAt: Date;
    readonly now: Date;
  },
): Promise<ClayRenderTaskRow | null> {
  const candidate = await executor.query<{ id: string }>(
    `SELECT id FROM clay_render_tasks
      WHERE state = 'queued'
        AND family_id = $1
        AND ($2::text IS NULL OR purpose = $2::text)
        AND (deadline_at IS NULL OR deadline_at > $3)
        AND attempts < max_attempts
      ORDER BY created_at ASC
      FOR UPDATE SKIP LOCKED
      LIMIT 1`,
    [input.familyId, input.purpose, input.now],
  );
  const taskId = candidate.rows[0]?.id;
  if (taskId === undefined) return null;
  const updated = await executor.query<ClayRenderTaskRow>(
    `UPDATE clay_render_tasks
        SET state = 'claimed', claimed_by = $2, lease_token = $3, claimed_at = $4,
            lease_expires_at = $5, attempts = attempts + 1, updated_at = $4
      WHERE id = $1 AND state = 'queued'
      RETURNING *`,
    [taskId, input.clientId, input.leaseToken, input.now, input.leaseExpiresAt],
  );
  return updated.rows[0] ?? null;
}

/** 读取任务行。 */
export async function selectRenderTask(
  executor: SqlExecutor,
  taskId: string,
): Promise<ClayRenderTaskRow | null> {
  const result = await executor.query<ClayRenderTaskRow>(
    `SELECT * FROM clay_render_tasks WHERE id = $1`,
    [taskId],
  );
  return result.rows[0] ?? null;
}

/** 任务行加锁读取（完成/释放/过期结算）。 */
export async function selectRenderTaskForUpdate(
  executor: SqlExecutor,
  taskId: string,
): Promise<ClayRenderTaskRow | null> {
  const result = await executor.query<ClayRenderTaskRow>(
    `SELECT * FROM clay_render_tasks WHERE id = $1 FOR UPDATE`,
    [taskId],
  );
  return result.rows[0] ?? null;
}

/** 续租（客户端心跳时延长租约）。 */
export async function renewTaskLease(
  executor: SqlExecutor,
  input: {
    readonly taskId: string;
    readonly clientId: string;
    readonly leaseToken: string;
    readonly leaseExpiresAt: Date;
    readonly now: Date;
  },
): Promise<boolean> {
  const result = await executor.query(
    `UPDATE clay_render_tasks
        SET lease_expires_at = $4, updated_at = $5
      WHERE id = $1 AND state = 'claimed' AND claimed_by = $2 AND lease_token = $3`,
    [input.taskId, input.clientId, input.leaseToken, input.leaseExpiresAt, input.now],
  );
  return (result.rowCount ?? 0) > 0;
}

/**
 * 标记任务校验通过（唯一终态；result 为资产 manifest）。
 *
 * 只允许从 claimed 迁移；重复提交返回 false（调用方按幂等重放处理，不再落盘）。
 *
 * @returns 是否由本次调用完成终态迁移。
 */
export async function markTaskValidated(
  executor: SqlExecutor,
  input: { readonly taskId: string; readonly result: unknown; readonly now: Date; readonly renderedBy?: 'client' | 'server' },
): Promise<boolean> {
  const result = await executor.query(
    `UPDATE clay_render_tasks
        SET state = 'validated', completed_at = $2, updated_at = $2,
            claimed_by = NULL, lease_token = NULL, lease_expires_at = NULL,
            result = $3::jsonb, error = NULL,
            rendered_by = COALESCE($4, 'client')
      WHERE id = $1 AND state = 'claimed'`,
    [input.taskId, input.now, JSON.stringify(input.result), input.renderedBy ?? null],
  );
  return (result.rowCount ?? 0) > 0;
}

/** 重新排队（客户端释放/上传失败；不改变 attempts）。 */
export async function requeueRenderTask(
  executor: SqlExecutor,
  input: { readonly taskId: string; readonly error: unknown; readonly now: Date },
): Promise<void> {
  await executor.query(
    `UPDATE clay_render_tasks
        SET state = 'queued', claimed_by = NULL, lease_token = NULL, claimed_at = NULL,
            lease_expires_at = NULL, error = $2::jsonb, updated_at = $3
      WHERE id = $1 AND state IN ('claimed', 'expired')`,
    [input.taskId, JSON.stringify(input.error), input.now],
  );
}

/** 标记服务端兜底（终态由既有 `clay.render` 任务/作者渲染完成）。 */
export async function markTaskServerFallback(
  executor: SqlExecutor,
  input: {
    readonly taskId: string;
    readonly error: unknown;
    readonly now: Date;
    readonly reason?: string;
  },
): Promise<boolean> {
  const result = await executor.query(
    `UPDATE clay_render_tasks
        SET state = 'server_fallback',
            claimed_by = CASE WHEN state = 'claimed' THEN claimed_by ELSE NULL END,
            lease_token = CASE WHEN state = 'claimed' THEN lease_token ELSE NULL END,
            lease_expires_at = NULL,
            error = $2::jsonb, rendered_by = 'server', fallback_reason = $4, updated_at = $3
      WHERE id = $1 AND state IN ('queued', 'claimed', 'expired')`,
    [input.taskId, JSON.stringify(input.error), input.now, input.reason ?? null],
  );
  return (result.rowCount ?? 0) > 0;
}

/**
 * 客户端在途任务取消（服务端兜底/截止）：任务已取消后客户端提交必须被拒绝。
 *
 * @returns 是否由本次调用完成取消。
 */
export async function markTaskCanceled(
  executor: SqlExecutor,
  input: { readonly taskId: string; readonly clientId: string | null; readonly reason: string; readonly now: Date },
): Promise<boolean> {
  const result = await executor.query(
    `UPDATE clay_render_tasks
        SET state = 'canceled',
            claimed_by = CASE WHEN state = 'claimed' THEN claimed_by ELSE NULL END,
            lease_token = CASE WHEN state = 'claimed' THEN lease_token ELSE NULL END,
            lease_expires_at = NULL,
            error = jsonb_build_object('code', 'CLAY_RENDER_TASK_CANCELED', 'message', $3::text),
            fallback_reason = $3, updated_at = $4
      WHERE id = $1
        AND state IN ('queued', 'claimed')
        AND ($2::uuid IS NULL OR claimed_by = $2::uuid)`,
    [input.taskId, input.clientId, input.reason, input.now],
  );
  return (result.rowCount ?? 0) > 0;
}

/** 客户端当前持有任务（心跳返回取消名单）。 */
export async function selectClaimedTasksOfClient(
  executor: SqlExecutor,
  clientId: string,
): Promise<readonly ClayRenderTaskRow[]> {
  const result = await executor.query<ClayRenderTaskRow>(
    `SELECT * FROM clay_render_tasks WHERE claimed_by = $1 AND state IN ('claimed', 'server_fallback', 'canceled')`,
    [clientId],
  );
  return result.rows;
}

/** 客户端确认取消/兜底后清除其任务占用（幂等；不改变任务终态）。 */
export async function ackCanceledTask(
  executor: SqlExecutor,
  input: { readonly taskId: string; readonly clientId: string; readonly now: Date },
): Promise<void> {
  await executor.query(
    `UPDATE clay_render_tasks
        SET claimed_by = NULL, lease_token = NULL, lease_expires_at = NULL, updated_at = $3
      WHERE id = $1 AND claimed_by = $2 AND state IN ('canceled', 'server_fallback')`,
    [input.taskId, input.clientId, input.now],
  );
}

/** 心跳续租客户端在途任务（渲染中 2–5s 心跳，避免长任务租约中途过期）。 */
export async function renewClientTaskLeases(
  executor: SqlExecutor,
  input: { readonly clientId: string; readonly leaseExpiresAt: Date; readonly now: Date },
): Promise<number> {
  const result = await executor.query(
    `UPDATE clay_render_tasks
        SET lease_expires_at = $2, updated_at = $3
      WHERE state = 'claimed' AND claimed_by = $1`,
    [input.clientId, input.leaseExpiresAt, input.now],
  );
  return result.rowCount ?? 0;
}

/** 回填兜底 job（worker 入队 clay.render 后调用）。 */
export async function attachFallbackJob(
  executor: SqlExecutor,
  input: { readonly taskId: string; readonly jobId: string; readonly now: Date },
): Promise<void> {
  await executor.query(
    `UPDATE clay_render_tasks SET fallback_job_id = $2, updated_at = $3 WHERE id = $1`,
    [input.taskId, input.jobId, input.now],
  );
}

/** 读取已过期的领取（租约超时；批量结算）。 */
export async function selectExpiredLeases(
  executor: SqlExecutor,
  input: { readonly now: Date; readonly limit: number },
): Promise<readonly ClayRenderTaskRow[]> {
  const result = await executor.query<ClayRenderTaskRow>(
    `SELECT * FROM clay_render_tasks
      WHERE state = 'claimed' AND lease_expires_at IS NOT NULL AND lease_expires_at < $1
      ORDER BY lease_expires_at ASC
      FOR UPDATE SKIP LOCKED
      LIMIT $2`,
    [input.now, input.limit],
  );
  return result.rows;
}

/** 读取已过截止时间的排队任务（authoring 不得阻塞生成 → 直接兜底）。 */
export async function selectExpiredQueuedTasks(
  executor: SqlExecutor,
  input: { readonly now: Date; readonly limit: number },
): Promise<readonly ClayRenderTaskRow[]> {
  const result = await executor.query<ClayRenderTaskRow>(
    `SELECT * FROM clay_render_tasks
      WHERE state = 'queued' AND deadline_at IS NOT NULL AND deadline_at < $1
      ORDER BY deadline_at ASC
      FOR UPDATE SKIP LOCKED
      LIMIT $2`,
    [input.now, input.limit],
  );
  return result.rows;
}

/** 客户端退出时释放其全部持有任务（尽力而为；仍以租约超时为最终兜底）。 */
export async function releaseTasksOfClient(
  executor: SqlExecutor,
  input: { readonly clientId: string; readonly now: Date },
): Promise<number> {
  const result = await executor.query(
    `UPDATE clay_render_tasks
        SET state = 'queued', claimed_by = NULL, lease_token = NULL, claimed_at = NULL,
            lease_expires_at = NULL, error = '{"code":"CLAY_RENDER_CLIENT_LEFT"}'::jsonb, updated_at = $2
      WHERE state = 'claimed' AND claimed_by = $1`,
    [input.clientId, input.now],
  );
  return result.rowCount ?? 0;
}

/** 统计任务（管理/指标用）。 */
export async function countRenderTasksByState(
  executor: SqlExecutor,
  familyId: string,
): Promise<Readonly<Record<string, number>>> {
  const result = await executor.query<{ state: string; count: string }>(
    `SELECT state, count(*)::text AS count FROM clay_render_tasks WHERE family_id = $1 GROUP BY state`,
    [familyId],
  );
  const counts: Record<string, number> = {};
  for (const row of result.rows) counts[row.state] = Number(row.count);
  return counts;
}


/** 客户端忙碌标记（领取/完成/释放/取消后由服务层同步）。 */
export async function setRenderClientBusy(
  executor: SqlExecutor,
  input: { readonly clientId: string; readonly busy: boolean; readonly now: Date },
): Promise<void> {
  await executor.query(
    `UPDATE clay_render_clients SET busy = $2, updated_at = $3 WHERE id = $1`,
    [input.clientId, input.busy, input.now],
  );
}
