import { randomUUID } from 'node:crypto';

import type { JobType } from '@guiwei/shared';

import type { Pool } from 'pg';

import type { SystemTx, UnitOfWork } from '../db/uow.js';
import type { AppLogger } from '../observability/logger.js';
import { notifyJobTerminal } from '../modules/notify/event-notifier.js';
import { JobCanceledSignal, jobNotCancelableError, jobNotFoundError } from './errors.js';
import {
  claimNextJob,
  insertJob,
  insertJobEvent,
  markJobCanceled,
  markJobDone,
  markJobFailed,
  recoverRunningJobs,
  releaseRunningJob,
  requestJobCancel,
  selectCancelRequestedAt,
  selectJobDetail,
  selectJobEvents,
  selectJobRow,
  selectJobRowForUpdate,
  updateJobProgress,
} from './repository.js';
import type {
  CancelJobResult,
  ClaimedJob,
  EnqueueJobInput,
  FailJobResult,
  JobDetailRow,
  JobDto,
  JobErrorInfo,
  JobEventRow,
  JobProgressInput,
  JobRow,
  JobHandlerResult,
  JobSettledInput,
  JobTerminalHook,
} from './types.js';
import { isTerminalJobStatus, mapJobDetailToDto } from './types.js';

/**
 * 任务服务：任务队列的领域入口。
 *
 * 职责：在仓储之上实现任务状态机（queued → running → done/dead/canceled）、重试退避策略、
 * 取消语义、启动恢复与事件读取；API 路由与 WorkerRuntime 只调用本 service，不直接写 SQL。
 *
 * 约束：
 * - 入队必须由调用方传入事务（与业务写/生产 Run 同事务）。
 * - 进度上报与任务终态结算各自使用独立短事务；Worker 单并发下事件 seq 天然有序。
 * - 取消：queued 直接 canceled；running 只登记 `cancel_requested_at`，由 Worker 在检查点结算。
 * - 死信保留 payload 与 last_error，等待离线 CLI 重放（本任务不实现 replay 命令）。
 *
 * 权威文档：`docs/architecture/implementation/backend.md` §7.3、§7.4、§8.1。
 */

/** 可重试任务的退避基数（毫秒）；未列出的类型使用默认 30s（backend.md §7.3）。 */
const RETRY_BASE_DELAY_MS: Readonly<Record<string, number>> = {
  'media.thumbnail': 5_000,
  'search.index.item': 2_000,
};

/** 默认退避基数。 */
const DEFAULT_RETRY_BASE_DELAY_MS = 30_000;

/** 退避上限（10 分钟）。 */
const MAX_RETRY_DELAY_MS = 10 * 60 * 1_000;

/** JobsService 构造选项。 */
export interface JobsServiceOptions {
  /** 连接池（事件读取/短事务）。 */
  readonly pool: Pool;
  /** 事务边界。 */
  readonly uow: UnitOfWork;
  /** 日志器（可选；Worker 注入带 jobId 的子日志器）。 */
  readonly logger?: AppLogger;
  /** 时钟注入（测试确定性）；默认系统时钟。 */
  readonly now?: () => Date;
  /** 抖动随机源（测试确定性，返回 [0,1)）；默认 Math.random。 */
  readonly random?: () => number;
  /** 默认最大尝试次数；默认 3。 */
  readonly defaultMaxAttempts?: number;
  /**
   * 任务终态观察者（按域注入，如 Clay Run 收敛）。
   *
   * @remarks 在终态结算事务内按注册顺序调用；失败回滚结算，由任务重试重放。
   */
  readonly terminalHooks?: readonly JobTerminalHook[];
}

/**
 * 计算一次失败后的重试延迟。
 *
 * @param type 任务类型。
 * @param attempts 已尝试次数（含本次失败）。
 * @param random 抖动随机源。
 * @returns 退避毫秒数：`min(base * 2^(attempts-1), 10min) + jitter(0~20%)`。
 */
export function computeRetryDelayMs(type: JobType, attempts: number, random: () => number): number {
  const base = RETRY_BASE_DELAY_MS[type] ?? DEFAULT_RETRY_BASE_DELAY_MS;
  const exponential = Math.min(base * 2 ** Math.max(0, attempts - 1), MAX_RETRY_DELAY_MS);
  const jitter = Math.floor(exponential * random() * 0.2);
  return exponential + jitter;
}

/** 任务服务实现。 */
export class JobsService {
  private readonly pool: Pool;
  private readonly uow: UnitOfWork;
  private readonly logger: AppLogger | undefined;
  private readonly now: () => Date;
  private readonly random: () => number;
  private readonly defaultMaxAttempts: number;
  private readonly terminalHooks: readonly JobTerminalHook[];

  /**
   * @param options 连接池、UoW、日志、时钟/随机源与终态观察者。
   */
  constructor(options: JobsServiceOptions) {
    this.pool = options.pool;
    this.uow = options.uow;
    this.logger = options.logger;
    this.now = options.now ?? (() => new Date());
    this.random = options.random ?? Math.random;
    this.defaultMaxAttempts = options.defaultMaxAttempts ?? 3;
    this.terminalHooks = options.terminalHooks ?? [];
  }

  /**
   * 入队任务（必须在调用方事务内）。
   *
   * @param tx 系统作用域事务；与业务写/生产 Run 同事务提交。
   * @param input 入队参数。
   * @returns 新建或已存在的活跃任务行。
   */
  async enqueue(tx: SystemTx, input: EnqueueJobInput): Promise<JobRow> {
    return insertJob(tx, {
      ...input,
      familyId: input.familyId ?? null,
      maxAttempts: input.maxAttempts ?? this.defaultMaxAttempts,
    });
  }

  /**
   * 读取任务详情（带家庭可见性过滤）。
   *
   * @param jobId 任务 ID。
   * @param familyId 当前家庭；null 表示系统上下文（不过滤家庭，仅离线运维使用）。
   * @returns 详情行；不存在或跨家庭时 null（API 映射 404）。
   */
  async getJobDetail(jobId: string, familyId: string | null): Promise<JobDetailRow | null> {
    const detail = await selectJobDetail({ query: this.pool.query.bind(this.pool) }, jobId);
    if (detail === null) {
      return null;
    }
    if (familyId !== null && detail.family_id !== familyId) {
      return null;
    }
    return detail;
  }

  /**
   * 读取任务 DTO（API 使用）。
   *
   * @param jobId 任务 ID。
   * @param familyId 当前家庭。
   * @returns DTO；不存在或跨家庭时 null。
   */
  async getJobDto(jobId: string, familyId: string | null): Promise<JobDto | null> {
    const detail = await this.getJobDetail(jobId, familyId);
    return detail === null ? null : mapJobDetailToDto(detail);
  }

  /**
   * 领取下一个可执行任务。
   *
   * @returns 任务快照；队列为空时 null。
   */
  async claim(): Promise<ClaimedJob | null> {
    const row = await this.uow.runSystem(
      { requestId: this.nextRequestId() },
      async (tx) => claimNextJob(tx),
    );
    return row === null ? null : toClaimedJob(row);
  }

  /**
   * 上报任务进度（同时执行取消检查点）。
   *
   * @param jobId 任务 ID。
   * @param input 阶段/进度/文案。
   * @returns 新事件序号。
   * @throws {@link JobCanceledSignal} 检测到取消请求时抛出，由 Worker 结算为 canceled。
   */
  async progress(jobId: string, input: JobProgressInput): Promise<number> {
    return this.uow.runSystem({ requestId: this.nextRequestId() }, async (tx) => {
      const cancelRequestedAt = await selectCancelRequestedAt(tx, jobId);
      if (cancelRequestedAt !== null) {
        throw new JobCanceledSignal(jobId);
      }
      const currentProgress = await updateJobProgress(tx, jobId, input.stage, input.progress ?? null);
      return insertJobEvent(tx, jobId, 'progress', {
        jobId,
        status: 'running',
        stage: input.stage,
        progress: currentProgress ?? 0,
        ...(input.message === undefined ? {} : { message: input.message }),
      });
    });
  }

  /**
   * 任务完成结算。
   *
   * @param jobId 任务 ID。
   * @param result handler 返回结果。
   * @returns 更新后的任务行；任务不在 running 时 null。
   */
  async complete(jobId: string, result: JobHandlerResult | void): Promise<JobRow | null> {
    return this.uow.runSystem({ requestId: this.nextRequestId() }, async (tx) => {
      const row = await markJobDone(tx, jobId, result?.result);
      if (row !== null && row.family_id !== null) {
        await notifyJobTerminal(tx, {
          familyId: row.family_id,
          jobId,
          jobType: row.type,
          status: 'done',
        });
      }
      if (row !== null) {
        await this.settleTerminal(tx, {
          jobId,
          jobType: row.type,
          familyId: row.family_id,
          status: 'done',
        });
      }
      return row;
    });
  }

  /**
   * 任务失败结算（重试或死信）。
   *
   * @param jobId 任务 ID。
   * @param error 结构化错误。
   * @returns 结算结果；任务不在 running 时 null。
   */
  async fail(jobId: string, error: JobErrorInfo): Promise<FailJobResult | null> {
    return this.uow.runSystem({ requestId: this.nextRequestId() }, async (tx) => {
      const row = await selectJobRowForUpdate(tx, jobId);
      if (row === null || row.status !== 'running') {
        return null;
      }
      const canRetry = error.retryable && row.attempts < row.max_attempts;
      const retryDelayMs = canRetry
        ? computeRetryDelayMs(row.type, row.attempts, this.random)
        : undefined;
      const retryAt =
        retryDelayMs === undefined ? undefined : new Date(this.now().getTime() + retryDelayMs);
      const settled = await markJobFailed(tx, jobId, error, retryAt);
      if (settled === null) {
        return null;
      }
      if (settled.outcome === 'dead') {
        if (row.family_id !== null) {
          await notifyJobTerminal(tx, {
            familyId: row.family_id,
            jobId,
            jobType: row.type,
            status: 'dead',
          });
        }
        await this.settleTerminal(tx, {
          jobId,
          jobType: row.type,
          familyId: row.family_id,
          status: 'dead',
          error,
        });
      }
      this.logger?.info(
        { jobId, outcome: settled.outcome, retryAt: retryAt?.toISOString(), errorCode: error.code },
        '任务结算',
      );
      return { outcome: settled.outcome, retryAt };
    });
  }

  /**
   * Worker 检查点检测到取消后结算任务。
   *
   * @param jobId 任务 ID。
   * @returns 是否成功置 canceled。
   */
  async settleCanceled(jobId: string): Promise<boolean> {
    return this.uow.runSystem({ requestId: this.nextRequestId() }, async (tx) => {
      const row = await selectJobRowForUpdate(tx, jobId);
      if (row === null || row.status !== 'running') {
        return false;
      }
      const canceled = await markJobCanceled(tx, jobId, 'running');
      if (canceled !== null && row.family_id !== null) {
        await notifyJobTerminal(tx, {
          familyId: row.family_id,
          jobId,
          jobType: row.type,
          status: 'canceled',
        });
      }
      if (canceled !== null) {
        await this.settleTerminal(tx, {
          jobId,
          jobType: row.type,
          familyId: row.family_id,
          status: 'canceled',
        });
      }
      return canceled !== null;
    });
  }

  /**
   * 取消任务（API 入口）。
   *
   * @param jobId 任务 ID。
   * @param familyId 当前家庭（跨家庭按不存在处理）。
   * @returns 取消结果与最新 DTO。
   * @throws JobDomainError 任务不存在/不可取消。
   */
  async cancel(jobId: string, familyId: string): Promise<CancelJobResult> {
    const outcome = await this.uow.runSystem(
      { requestId: this.nextRequestId() },
      async (tx): Promise<'canceled' | 'cancel_requested'> => {
        const row = await selectJobRowForUpdate(tx, jobId);
        if (row === null || row.family_id !== familyId) {
          throw jobNotFoundError();
        }
        if (isTerminalJobStatus(row.status)) {
          throw jobNotCancelableError();
        }
        if (row.status === 'queued') {
          const canceled = await markJobCanceled(tx, jobId, 'queued');
          if (canceled === null) {
            throw jobNotCancelableError();
          }
          if (row.family_id !== null) {
            await notifyJobTerminal(tx, {
              familyId: row.family_id,
              jobId,
              jobType: row.type,
              status: 'canceled',
            });
          }
          await this.settleTerminal(tx, {
            jobId,
            jobType: row.type,
            familyId: row.family_id,
            status: 'canceled',
          });
          return 'canceled';
        }
        const requested = await requestJobCancel(tx, jobId);
        if (requested === null && row.cancel_requested_at === null) {
          throw jobNotCancelableError();
        }
        return 'cancel_requested';
      },
    );

    const job = await this.getJobDto(jobId, familyId);
    if (job === null) {
      throw jobNotFoundError();
    }
    return { action: outcome, job };
  }

  /**
   * 查询任务是否已登记取消请求（Worker 完成前检查点）。
   *
   * @param jobId 任务 ID。
   * @returns 已请求取消返回 true。
   */
  async isCancelRequested(jobId: string): Promise<boolean> {
    return this.uow.runSystem({ requestId: this.nextRequestId() }, async (tx) => {
      const cancelRequestedAt = await selectCancelRequestedAt(tx, jobId);
      return cancelRequestedAt !== null;
    });
  }

  /**
   * 释放运行中任务回队列（优雅停机/超时），attempts 不增加。
   *
   * @param jobId 任务 ID。
   * @returns 是否释放成功。
   */
  async release(jobId: string): Promise<boolean> {
    return this.uow.runSystem({ requestId: this.nextRequestId() }, async (tx) =>
      releaseRunningJob(tx, jobId),
    );
  }

  /**
   * 启动恢复：把遗留 running 任务放回 queued。
   *
   * @returns 恢复的任务数量。
   */
  async recover(): Promise<number> {
    return this.uow.runSystem({ requestId: this.nextRequestId() }, async (tx) => {
      const recovered = await recoverRunningJobs(tx);
      return recovered.count;
    });
  }

  /**
   * 读取任务事件（SSE 续传）。
   *
   * @param jobId 任务 ID。
   * @param afterSeq 只返回大于该序号的事件。
   * @returns 事件列表。
   */
  async listEvents(jobId: string, afterSeq: number): Promise<JobEventRow[]> {
    return selectJobEvents({ query: this.pool.query.bind(this.pool) }, jobId, afterSeq);
  }

  /**
   * 读取任务行（内部/运维使用，不含家庭过滤）。
   *
   * @param jobId 任务 ID。
   * @returns 任务行；不存在时 null。
   */
  async getRow(jobId: string): Promise<JobRow | null> {
    return selectJobRow({ query: this.pool.query.bind(this.pool) }, jobId);
  }

  /**
   * 调用任务终态观察者（同事务；钩子失败回滚任务结算）。
   *
   * @param tx 结算事务执行器。
   * @param input 终态输入。
   */
  private async settleTerminal(tx: SystemTx, input: JobSettledInput): Promise<void> {
    for (const hook of this.terminalHooks) {
      await hook.onJobSettled(tx, input);
    }
  }

  /** 内部事务关联标识：优先当前请求上下文，否则生成任务级标识。 */
  private nextRequestId(): string {
    return `job-infra:${randomUUID()}`;
  }
}

/**
 * 把任务行转换为 Worker 领取快照。
 *
 * @param row 任务行。
 * @returns 领取快照。
 */
function toClaimedJob(row: JobRow): ClaimedJob {
  return {
    id: row.id,
    type: row.type,
    payload: row.payload,
    familyId: row.family_id,
    attempts: row.attempts,
    maxAttempts: row.max_attempts,
    idempotencyKey: row.idempotency_key,
  };
}
