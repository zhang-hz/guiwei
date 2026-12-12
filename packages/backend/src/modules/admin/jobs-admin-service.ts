/**
 * 任务管理服务：列表（家庭内筛选/游标）、详情、重试（dead→queued）与取消委托。
 *
 * 职责：
 * - `list`/`get`：管理台任务投影（复用共享 `Job` DTO 口径，模型工作室 `typePrefix=clay.` 与全量任务共用；
 *   旧 `model.*` 任务不迁移、不做前缀兼容，只在全量视图中作为历史出现）；
 * - `retry`：仅 `dead → queued`（共享 `JOB_TRANSITIONS`），重置 attempts/last_error 并写审计与任务事件；
 * - `cancel`：委托既有 `JobsService.cancel`（排队期直接取消、运行期登记 cancel_requested）。
 *
 * 权威文档：`docs/architecture/implementation/data-and-api.md` §7.14（任务 DTO/状态机）、§7.16（任务列表）；
 * `docs/architecture/implementation/backend.md` §7.3、§8.1；ADR-151（全量任务看板为 P1 边界）。
 *
 * 约束：重试/取消不改写业务数据；失败/非法状态返回明确错误码（404/409）；重试只经 CLI/服务骨架
 * （契约未注册 Web retry 端点）。
 *
 * 维护归属：管理与运维。
 */
import type { AdminJobsResponse, Job } from '@guiwei/shared';

import type { SqlExecutor } from '../../db/query.js';
import type { UnitOfWork } from '../../db/uow.js';
import type { JobsService } from '../../jobs/service.js';
import type { JobDto } from '../../jobs/types.js';
import { insertAdminAudit } from './admin-repository.js';
import { evaluateJobRetry } from '../../jobs/retry-policy.js';
import {
  listAdminJobRows,
  retryDeadJob,
  selectAdminJobRow,
  selectProductionRunStatusForJob,
} from './admin-jobs-repository.js';
import { decodeAdminCursor, encodeAdminCursor } from './cursor.js';
import { adminNotFound, adminStateConflict, invalidAdminCursor } from './errors.js';
import type { AdminJobRow } from './types.js';

/** 任务管理服务选项。 */
export interface JobsAdminServiceOptions {
  /** 事务边界。 */
  readonly uow: UnitOfWork;
  /** 任务服务（取消语义复用既有实现）。 */
  readonly jobs: JobsService;
  /** 时钟注入（测试确定性）。 */
  readonly clock?: () => Date;
}

/** 任务列表查询。 */
export interface AdminJobsQueryInput {
  readonly status?: Job['status'];
  readonly type?: Job['type'];
  readonly typePrefix?: string;
  readonly cursor?: string;
  readonly limit: number;
}

/** 读取对象字段。 */
function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/** 行 → 共享 `Job` DTO。 */
export function toAdminJobDto(row: AdminJobRow): Job {
  const doneResult = asRecord(row.done_result);
  const error = asRecord(row.last_error);
  return {
    id: row.id,
    type: row.type,
    status: row.status,
    stage: row.stage,
    progress: row.progress,
    message: row.progress_message,
    runId: row.run_id,
    waitingHuman: row.run_status === 'waiting_human' || doneResult?.['waitingHuman'] === true,
    runStatus: row.run_status,
    waitingReason: row.waiting_reason,
    result: doneResult,
    error:
      error === null
        ? null
        : {
            code: typeof error['code'] === 'string' ? error['code'] : 'INTERNAL',
            message: typeof error['message'] === 'string' ? error['message'] : '任务失败',
            stage: typeof error['stage'] === 'string' ? error['stage'] : null,
          },
    attempts: row.attempts,
    maxAttempts: row.max_attempts,
    cancelRequestedAt: row.cancel_requested_at?.toISOString() ?? null,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
    finishedAt: row.finished_at?.toISOString() ?? null,
  };
}

/** 任务管理服务。 */
export class JobsAdminService {
  private readonly uow: UnitOfWork;
  private readonly jobs: JobsService;

  /**
   * @param options 事务与任务服务。
   */
  public constructor(options: JobsAdminServiceOptions) {
    this.uow = options.uow;
    this.jobs = options.jobs;
  }

  /** 只读执行器。 */
  private executor(): SqlExecutor {
    return { query: this.uow.pool.query.bind(this.uow.pool) };
  }

  /**
   * 任务列表（家庭内、游标分页）。
   *
   * @param familyId 家庭 id。
   * @param query 状态/类型/前缀筛选与游标。
   * @returns 契约 `AdminJobsResponse`。
   * @throws {@link import('./errors.js').AdminDomainError} 游标非法（400）。
   */
  public async list(familyId: string, query: AdminJobsQueryInput): Promise<AdminJobsResponse> {
    const cursor = decodeAdminCursor(query.cursor);
    if (cursor === 'invalid') {
      throw invalidAdminCursor();
    }
    const page = await listAdminJobRows(this.executor(), {
      familyId,
      ...(query.status === undefined ? {} : { status: query.status }),
      ...(query.type === undefined ? {} : { type: query.type }),
      ...(query.typePrefix === undefined ? {} : { typePrefix: query.typePrefix }),
      ...(cursor === null ? {} : { cursor }),
      limit: query.limit,
    });
    const last = page.rows[page.rows.length - 1];
    return {
      items: page.rows.map(toAdminJobDto),
      nextCursor:
        page.hasMore && last !== undefined
          ? encodeAdminCursor({ createdAt: last.cursor_at, id: last.id })
          : null,
      hasMore: page.hasMore,
    };
  }

  /**
   * 任务详情（家庭内）。
   *
   * @param familyId 家庭 id。
   * @param jobId 任务 id。
   * @returns 共享 `Job` DTO。
   * @throws {@link import('./errors.js').AdminDomainError} 不存在/跨家庭（404）。
   */
  public async get(familyId: string, jobId: string): Promise<Job> {
    const row = await selectAdminJobRow(this.executor(), familyId, jobId);
    if (row === null) {
      throw adminNotFound('任务');
    }
    return toAdminJobDto(row);
  }

  /**
   * 重试死信任务（`dead → queued`，幂等：重复重试已非 dead 返回 409）。
   *
   * @param input 家庭、任务、操作者与请求 id。
   * @returns 重试后的任务 DTO。
   * @throws {@link import('./errors.js').AdminDomainError} 不存在（404）或状态不允许（409）。
   */
  public async retry(input: {
    readonly familyId: string;
    readonly jobId: string;
    readonly actorUserId: string | null;
    readonly requestId: string | null;
  }): Promise<Job> {
    return this.uow.runSystem({ requestId: input.requestId ?? 'admin.jobs.retry' }, async (tx) => {
      const existing = await selectAdminJobRow(tx, input.familyId, input.jobId);
      if (existing === null) {
        throw adminNotFound('任务');
      }
      if (existing.status !== 'dead') {
        throw adminStateConflict(`任务状态 ${existing.status} 不允许重试（仅 dead 可重试）`);
      }
      // G-12：通用任务重试不得复活终态 Run 的副作用（Clay 任务请走模型域“新建生成”）。
      const runStatus = await selectProductionRunStatusForJob(tx, input.jobId);
      const retryPolicy = evaluateJobRetry({
        jobType: existing.type,
        jobStatus: existing.status,
        runStatus,
      });
      if (!retryPolicy.allowed) {
        throw adminStateConflict(
          retryPolicy.reason === 'RUN_TERMINAL'
            ? '该任务关联的模型 Run 已进入终态，通用重试会复活终态副作用；请在模型任务页新建生成'
            : '任务状态不允许重试',
        );
      }
      const retried = await retryDeadJob(tx, input.familyId, input.jobId);
      if (retried === null) {
        throw adminStateConflict('任务状态已变化，重试失败');
      }
      await insertAdminAudit(tx, {
        familyId: input.familyId,
        actorUserId: input.actorUserId,
        action: 'ops.jobs_retry',
        entityType: 'job',
        entityId: input.jobId,
        requestId: input.requestId,
        summary: { type: existing.type, fromStatus: 'dead', toStatus: 'queued' },
      });
      const updated = await selectAdminJobRow(tx, input.familyId, input.jobId);
      if (updated === null) {
        throw adminNotFound('任务');
      }
      return toAdminJobDto(updated);
    });
  }

  /**
   * 取消任务（委托既有取消语义：queued 立即、running 登记请求、waiting_human 可在检查点取消）。
   *
   * @param familyId 家庭 id。
   * @param jobId 任务 id。
   * @returns 任务 DTO（取消后状态）。
   */
  public async cancel(familyId: string, jobId: string): Promise<Job> {
    const result = await this.jobs.cancel(jobId, familyId);
    return result.job as JobDto as Job;
  }
}

/** 创建任务管理服务。 */
export function createJobsAdminService(options: JobsAdminServiceOptions): JobsAdminService {
  return new JobsAdminService(options);
}
