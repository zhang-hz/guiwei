import type { JobType } from '@guiwei/shared';

import type { UnitOfWork } from '../db/uow.js';
import type { AppLogger } from '../observability/logger.js';
import type { RunsService } from '../runs/service.js';
import { JobCanceledSignal, JobExecutionError } from './errors.js';
import {
  assertFamilyTransactionScope,
  assertSystemFamilyTransactionScope,
  resolveJobFamilyScope,
} from './family-scope.js';
import type { JobsService } from './service.js';
import type { ClaimedJob, JobHandler, JobHandlerContext, JobHandlerResult } from './types.js';

/**
 * Worker 运行时：单进程、单并发的任务宿主内核。
 *
 * 职责（backend.md §7）：
 * - 轮询并领取任务（claim → execute → settle → 下一条），空闲按 200ms→1s 指数退避；
 * - 按任务类型分派已注册 handler，注入上下文（短事务、进度、超时/取消信号、日志）；
 * - 超时/取消/异常分别进入可重试失败、取消结算或死信；
 * - 优雅停机：停止领取、abort 在途 handler、等待宽限期，超时把任务释放回 queued（attempts 不增加）；
 * - 启动恢复：遗留 running 任务回 queued、遗留 running 生产 Run 置 failed（WORKER_RESTART）；
 * - 内置定时器骨架：按固定间隔幂等入队（slotKey 作为幂等键），不做业务处理。
 *
 * 边界：Worker 不监听端口；handler 只通过 `withTransaction` 打开短事务并经模块 service 写数据；
 * 没有 handler 的任务显式进入死信（`JOB_HANDLER_MISSING`），不静默丢弃。
 *
 * 权威文档：`docs/architecture/implementation/backend.md` §7.1–§7.6、§8.1。
 */

/** 内置定时器定义：到点只做幂等入队，不做业务处理。 */
export interface WorkerSchedulerDefinition {
  /** 定时器标识（用于幂等键前缀与日志）。 */
  readonly id: string;
  /** 触发间隔（毫秒）。 */
  readonly intervalMs: number;
  /**
   * 入队回调；实现方应使用给定幂等键入队（`type + 时间片`），重复触发不重复执行。
   */
  enqueue(context: { readonly slotKey: string; readonly idempotencyKey: string }): Promise<void>;
}

/** WorkerRuntime 构造选项。 */
export interface WorkerRuntimeOptions {
  /** 任务服务。 */
  readonly jobs: JobsService;
  /** Run 服务（生产 Run 恢复/失败标记）。 */
  readonly runs: RunsService;
  /** 事务边界（handler 短事务）。 */
  readonly uow: UnitOfWork;
  /** 已注册 handler；未注册类型进入死信。 */
  readonly handlers: ReadonlyMap<JobType, JobHandler>;
  /** 结构化日志器。 */
  readonly logger: AppLogger;
  /** 轮询间隔；默认取配置注册表（500ms）。 */
  readonly pollIntervalMs?: number;
  /** 优雅停机在途等待上限；默认 60s。 */
  readonly shutdownGraceMs?: number;
  /** 单任务兜底超时；默认 32.5min（大于 Clay 作者 Run 墙钟 1800s，给渲染/评价/落库留余量）。 */
  readonly jobTimeoutMs?: number;
  /** 内置定时器（缺省为空：handler 就绪后再注册）。 */
  readonly schedulers?: readonly WorkerSchedulerDefinition[];
}

/** Worker 运行统计。 */
export interface WorkerRuntimeStats {
  /** 成功完成的任务数。 */
  readonly processed: number;
  /** 失败/死信的任务数。 */
  readonly failed: number;
  /** 因停机/超时释放回队列的任务数。 */
  readonly released: number;
}

/** 正在执行的任务句柄。 */
interface ActiveExecution {
  readonly jobId: string;
  readonly controller: AbortController;
  readonly settled: Promise<void>;
  readonly markSettled: () => void;
}

/** 可中止的睡眠。 */
function sleep(delayMs: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted === true) return Promise.resolve();
  return new Promise<void>((resolve) => {
    const timer = setTimeout(() => {
      cleanup();
      resolve();
    }, delayMs);
    const onAbort = (): void => {
      cleanup();
      resolve();
    };
    const cleanup = (): void => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/** 单进程任务宿主内核。 */
export class WorkerRuntime {
  private readonly options: WorkerRuntimeOptions;
  private readonly handlers: ReadonlyMap<JobType, JobHandler>;
  private readonly pollIntervalMs: number;
  private readonly shutdownGraceMs: number;
  private readonly jobTimeoutMs: number;
  private active = false;
  private stopping = false;
  private loopPromise: Promise<void> | undefined;
  private current: ActiveExecution | undefined;
  private readonly schedulerTimers: NodeJS.Timeout[] = [];
  private counters = { processed: 0, failed: 0, released: 0 };

  /**
   * @param options 服务、handler 注册表、并发/停机参数与定时器。
   */
  constructor(options: WorkerRuntimeOptions) {
    this.options = options;
    this.handlers = options.handlers;
    this.pollIntervalMs = options.pollIntervalMs ?? 500;
    this.shutdownGraceMs = options.shutdownGraceMs ?? 60_000;
    this.jobTimeoutMs = options.jobTimeoutMs ?? 1_950_000;
  }

  /**
   * 启动前恢复：先把遗留 running 生产 Run 收敛为 failed（同事务清检查点/工作区），再把
   * running 作业放回 queued。
   *
   * @remarks 顺序固定为「先收敛 Run、再重新排队任务」（G-02）：反序会让重排任务在被重新领取时
   * 看到仍为 running 的 Run 而继续执行，形成重复副作用。
   *
   * @returns 恢复统计。
   */
  async recover(): Promise<{ recoveredJobs: number; failedRuns: number }> {
    const failedRuns = await this.options.runs.failRunningProductionRuns();
    const recoveredJobs = await this.options.jobs.recover();
    this.options.logger.info({ recoveredJobs, failedRuns }, 'Worker 启动恢复完成');
    return { recoveredJobs, failedRuns };
  }

  /**
   * 启动轮询循环与内置定时器。
   *
   * @remarks 重复调用无副作用；启动前应已执行 {@link recover}。
   */
  start(): void {
    if (this.active) {
      return;
    }
    this.active = true;
    this.stopping = false;
    this.startSchedulers();
    this.loopPromise = this.loop();
    this.options.logger.info({ pollIntervalMs: this.pollIntervalMs }, 'Worker 已启动（单并发）');
  }

  /**
   * 优雅停机：停止领取 → abort 在途 → 等待宽限期 → 超时释放回队列。
   *
   * @returns 停机统计与因超时释放的任务数。
   */
  async stop(): Promise<WorkerRuntimeStats> {
    if (!this.active && this.loopPromise === undefined && this.current === undefined) {
      return this.stats();
    }
    this.active = false;
    this.stopping = true;
    this.stopSchedulers();

    const current = this.current;
    if (current !== undefined) {
      current.controller.abort(new Error('WORKER_SHUTDOWN'));
      const timedOut = await Promise.race([
        current.settled.then(() => false),
        sleep(this.shutdownGraceMs).then(() => true),
      ]);
      if (timedOut) {
        const released = await this.options.jobs.release(current.jobId);
        this.counters.released += released ? 1 : 0;
        this.options.logger.warn(
          { jobId: current.jobId, shutdownGraceMs: this.shutdownGraceMs },
          '停机宽限期已到，任务释放回队列',
        );
      }
    }

    await this.loopPromise?.catch((error: unknown) => {
      this.options.logger.error({ err: error }, 'Worker 循环异常退出');
    });
    this.loopPromise = undefined;
    this.options.logger.info({ ...this.stats() }, 'Worker 已停止');
    return this.stats();
  }

  /**
   * 执行一轮：领取并执行一个任务（测试与循环共用）。
   *
   * @returns 领到任务并执行完成返回 true；队列为空返回 false。
   */
  async runOnce(): Promise<boolean> {
    let job: ClaimedJob | null;
    try {
      job = await this.options.jobs.claim();
    } catch (error) {
      this.options.logger.error({ err: error }, '领取任务失败');
      return false;
    }
    if (job === null) {
      return false;
    }
    await this.execute(job);
    return true;
  }

  /**
   * 读取运行统计。
   *
   * @returns 统计快照。
   */
  stats(): WorkerRuntimeStats {
    return { ...this.counters };
  }

  /** 轮询循环：空闲按 200ms→1s 指数退避。 */
  private async loop(): Promise<void> {
    let idleDelayMs = 200;
    while (this.active) {
      try {
        const processed = await this.runOnce();
        if (processed) {
          idleDelayMs = 200;
          continue;
        }
      } catch (error) {
        this.options.logger.error({ err: error }, 'Worker 轮询循环异常');
      }
      await sleep(idleDelayMs);
      idleDelayMs = Math.min(idleDelayMs * 2, 1_000);
    }
  }

  /** 执行单个任务：handler 分派、超时/取消/失败结算。 */
  private async execute(job: ClaimedJob): Promise<void> {
    const logger = this.options.logger.child({ jobId: job.id, jobType: job.type });
    const controller = new AbortController();
    const timeoutTimer = setTimeout(() => {
      controller.abort(new Error('JOB_TIMEOUT'));
    }, this.jobTimeoutMs);
    timeoutTimer.unref?.();

    let markSettled!: () => void;
    const settled = new Promise<void>((resolve) => {
      markSettled = resolve;
    });
    const execution: ActiveExecution = {
      jobId: job.id,
      controller,
      settled,
      markSettled: () => markSettled(),
    };
    this.current = execution;

    try {
      const handler = this.handlers.get(job.type);
      if (handler === undefined) {
        logger.error({ jobType: job.type }, '未注册 handler，任务进入死信');
        await this.options.jobs.fail(job.id, {
          code: 'JOB_HANDLER_MISSING',
          message: `未注册的任务 handler：${job.type}`,
          stage: null,
          retryable: false,
        });
        this.counters.failed += 1;
        return;
      }

      logger.info({ attempts: job.attempts }, '任务开始执行');
      const context: JobHandlerContext = {
        job,
        withTransaction: (work) =>
          this.options.uow.runSystem({ requestId: `job:${job.id}` }, work),
        withFamilyTransaction: async (familyId, work) => {
          assertFamilyTransactionScope(job.familyId, familyId);
          const scope = await resolveJobFamilyScope(this.options.uow.pool, familyId);
          return this.options.uow.run(scope, { requestId: `job:${job.id}` }, work);
        },
        // 系统任务（family_id = NULL）按家庭 fan-out：显式允许为“任务自己选定的家庭”开家庭作用域
        // 事务，作用域仍是该家庭 owner 快照；家庭任务不得借用此入口（避免跨家庭写入）。
        withSystemFamilyTransaction: async (familyId, work) => {
          assertSystemFamilyTransactionScope(job.familyId);
          const scope = await resolveJobFamilyScope(this.options.uow.pool, familyId);
          return this.options.uow.run(scope, { requestId: `job:${job.id}` }, work);
        },
        signal: controller.signal,
        progress: (input) => this.options.jobs.progress(job.id, input).then(() => undefined),
        logger,
      };

      const result: JobHandlerResult | void = await handler(context);

      if (this.stopping) {
        await this.releaseForShutdown(job, logger);
        return;
      }
      if (controller.signal.aborted) {
        await this.failTimedOut(job, logger);
        return;
      }
      if (await this.options.jobs.isCancelRequested(job.id)) {
        await this.options.jobs.settleCanceled(job.id);
        logger.info('任务已按取消请求结算');
        return;
      }

      const completed = await this.options.jobs.complete(job.id, result);
      if (completed === null) {
        logger.warn('任务完成结算未生效（状态已变化）');
      } else {
        this.counters.processed += 1;
        logger.info('任务完成');
      }
    } catch (error) {
      await this.handleExecutionError(job, error, controller, logger);
    } finally {
      clearTimeout(timeoutTimer);
      execution.markSettled();
      if (this.current?.jobId === job.id) {
        this.current = undefined;
      }
    }
  }

  /** 停机导致的在途中断：任务释放回队列。 */
  private async releaseForShutdown(job: ClaimedJob, logger: AppLogger): Promise<void> {
    const released = await this.options.jobs.release(job.id);
    this.counters.released += released ? 1 : 0;
    logger.info({ released }, 'Worker 停机，在途任务释放回队列');
  }

  /** 超时失败：按可重试错误结算，并记录任务类型/尝试次数以便区分 Run 预算与兜底超时。 */
  private async failTimedOut(job: ClaimedJob, logger: AppLogger): Promise<void> {
    await this.options.jobs.fail(job.id, {
      code: 'JOB_TIMEOUT',
      message: `任务执行超时（${this.jobTimeoutMs}ms；type=${job.type}，attempts=${job.attempts}）`,
      stage: null,
      retryable: true,
    });
    this.counters.failed += 1;
    logger.warn(
      { jobTimeoutMs: this.jobTimeoutMs, jobType: job.type, attempts: job.attempts },
      '任务执行超时（兜底预算，非 Run 墙钟）',
    );
  }

  /** handler 抛错的分类结算：取消 / 停机 / 可重试失败 / 不可重试失败。 */
  private async handleExecutionError(
    job: ClaimedJob,
    error: unknown,
    controller: AbortController,
    logger: AppLogger,
  ): Promise<void> {
    if (error instanceof JobCanceledSignal) {
      await this.options.jobs.settleCanceled(job.id);
      logger.info('任务在检查点按取消请求结算');
      return;
    }
    if (this.stopping) {
      await this.releaseForShutdown(job, logger);
      return;
    }
    if (controller.signal.aborted) {
      await this.failTimedOut(job, logger);
      return;
    }

    const failure =
      error instanceof JobExecutionError
        ? {
            code: error.code,
            message: error.message,
            stage: error.stage,
            retryable: error.retryable,
            ...(error.details === undefined ? {} : { details: error.details }),
          }
        : {
            code: 'INTERNAL',
            message: error instanceof Error ? error.message : String(error),
            stage: null,
            // 未知错误（网络/临时冲突等）按可重试处理，超过上限后进入死信并可观测。
            retryable: true,
          };
    await this.options.jobs.fail(job.id, failure);
    this.counters.failed += 1;
    logger.error({ err: error, retryable: failure.retryable }, '任务执行失败');
  }

  /** 启动内置定时器（重复触发由实现方用幂等键入队去重）。 */
  private startSchedulers(): void {
    for (const scheduler of this.options.schedulers ?? []) {
      const timer = setInterval(() => {
        const slot = Math.floor(Date.now() / scheduler.intervalMs);
        const slotKey = `${scheduler.id}:${slot}`;
        void scheduler.enqueue({ slotKey, idempotencyKey: slotKey }).catch((error: unknown) => {
          this.options.logger.error({ err: error, scheduler: scheduler.id }, '定时器入队失败');
        });
      }, scheduler.intervalMs);
      timer.unref?.();
      this.schedulerTimers.push(timer);
    }
  }

  /** 停止内置定时器。 */
  private stopSchedulers(): void {
    for (const timer of this.schedulerTimers.splice(0)) {
      clearInterval(timer);
    }
  }
}
