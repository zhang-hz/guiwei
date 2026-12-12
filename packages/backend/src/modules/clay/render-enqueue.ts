/**
 * Clay 渲染入队：`clay.render` 任务的提交侧纯函数（API/Worker/source 模式共用）。
 *
 * 职责：校验 revision 可渲染（存在且 `available`），按 `clay.render:<modelId>:<revision>:<force>` 幂等键
 * 入队 `clay.render` job（payload 只放 ID/最小参数）；家庭作用域由调用方事务决定，系统模型由
 * 调用方使用 `runSystem`。不执行渲染（Worker handler → `render-job.ts`）。
 *
 * 边界：不直连 DB（仅经 SQL 执行器与 jobs 服务）；不写业务表；幂等键不包含 rendererVersion/platform
 * （`render-job.ts` 再用 `derivativeKey` 做资产级复用；此处聚焦「同一 revision 不重复入队」）。
 *
 * 权威设计：`implementation/02-data-and-api.md` §7.1（admin render 端点）、§10.1（任务幂等）；
 * `implementation/04-render-and-client.md` §5（渲染任务）；`implementation/10-i2-integration-plan.md` §2.2。
 */
import type { SqlExecutor } from '../../db/query.js';
import type { JobsService } from '../../jobs/service.js';

import { clayRevisionUnavailable, clayValidationFailed } from './errors.js';
import { CLAY_RENDER_JOB_TYPE } from './render-job.js';
import type { ClayRevisionService } from './revision-service.js';

/** 渲染入队输入。 */
export interface EnqueueClayRenderInput {
  /** 模型 id。 */
  readonly modelId: string;
  /** revision 号（≥1，必须 `available`）。 */
  readonly revision: number;
  /** 家庭 id（系统模型为 null）。 */
  readonly familyId: string | null;
  /** 强制重渲（忽略资产复用；仍受同一 revision 幂等键约束）。 */
  readonly force?: boolean;
  /** 请求 id（审计）。 */
  readonly requestId?: string | null;
}

/** 渲染入队结果。 */
export interface EnqueueClayRenderResult {
  /** 任务 id。 */
  readonly jobId: string;
  /** 是否命中已有活跃任务（幂等重放）。 */
  readonly replayed: boolean;
}

/** 渲染入队依赖（结构化窄接口，便于单测/组合根注入）。 */
export interface EnqueueClayRenderDeps {
  /** 任务服务（`jobs.enqueue`）。 */
  readonly jobs: Pick<JobsService, 'enqueue'>;
  /** revision 服务（可用性校验）。 */
  readonly revisions: Pick<ClayRevisionService, 'assertAvailable'>;
}

/** 幂等命中行（SQL 结果）。 */
interface ExistingJobRow {
  readonly id: string;
}

/**
 * 入队 `clay.render` 任务。
 *
 * @param deps 任务服务与 revision 服务。
 * @param executor 事务执行器（家庭用 `Tx`，系统用 `SystemTx`；内部只读 revision/jobs）。
 * @param input 模型/revision/家庭/force。
 * @returns `{jobId, replayed}`。
 * @throws {ClayDomainError} revision 不存在/不可用（CLAY_REVISION_UNAVAILABLE）、参数非法。
 */
export async function enqueueClayRender(
  deps: EnqueueClayRenderDeps,
  executor: SqlExecutor,
  input: EnqueueClayRenderInput,
): Promise<EnqueueClayRenderResult> {
  if (!Number.isInteger(input.revision) || input.revision < 1) {
    throw clayValidationFailed('revision 必须是正整数');
  }
  // 1) 可渲染校验：revision 存在且 available（不可用 → 明确 422，不静默排队后失败）。
  await deps.revisions.assertAvailable(executor, input.modelId, input.revision);

  // 2) 同 revision 的活跃渲染任务幂等复用（force 不改变幂等键语义：同 revision 只排一次）。
  const idempotencyKey = `clay.render:${input.modelId}:${String(input.revision)}:${input.force === true ? '1' : '0'}`;
  const existing = await executor.query<ExistingJobRow>(
    `SELECT id FROM jobs
      WHERE family_id IS NOT DISTINCT FROM $1
        AND idempotency_key = $2
        AND status IN ('queued', 'running')
      LIMIT 1`,
    [input.familyId, idempotencyKey],
  );
  const existingJob = existing.rows[0];
  if (existingJob !== undefined) {
    return { jobId: existingJob.id, replayed: true };
  }

  // 3) 入队：payload 只放 ID/最小参数；familyId=null 表示系统模型（runSystem 事务由调用方保证）。
  const row = await deps.jobs.enqueue(executor as unknown as Parameters<JobsService['enqueue']>[0], {
    type: CLAY_RENDER_JOB_TYPE,
    familyId: input.familyId,
    payload: {
      modelId: input.modelId,
      revision: input.revision,
      ...(input.force === true ? { force: true } : {}),
    },
    idempotencyKey,
    maxAttempts: 10,
    priority: 0,
  });
  if (typeof row.id !== 'string' || row.id.length === 0) {
    throw clayRevisionUnavailable('渲染任务入队未返回 job id');
  }
  return { jobId: row.id, replayed: false };
}
