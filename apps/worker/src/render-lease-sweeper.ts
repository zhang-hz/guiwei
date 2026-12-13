/**
 * Worker 端客户端渲染租约扫描器（P3）：租约到期/客户端离线/任务截止 → 重排或服务端兜底。
 *
 * 职责：定时（默认 5s）在系统事务内调用 `clay.expireRenderLeases`：
 * - `model_render` 兜底任务 → 入队既有 `clay.render` 服务端渲染 job（并回填 fallback_job_id）；
 * - `authoring_preview` 兜底任务 → 只标记 `server_fallback`，由生成链路（authoring 端口包装）直接走服务端渲染。
 *
 * 边界：不直接渲染；渲染仍由 `clay.render` handler（服务端 renderer）完成。
 * 与既有内置定时器的关系：本扫描器独立 setInterval 运行（不新增 job 类型/迁移约束），停机时显式 stop。
 *
 * 权威设计：`docs/progress/clay-client-model-system-design.md` §5.8（服务端兜底必须始终可用）。
 */
import { clay, type AppLogger, type JobsService, type UnitOfWork } from '@guiwei/backend';

/** 扫描器选项。 */
export interface ClayRenderLeaseSweeperOptions {
  /** 事务边界（系统作用域短事务）。 */
  readonly uow: UnitOfWork;
  /** 任务服务（兜底 `clay.render` 入队）。 */
  readonly jobs: Pick<JobsService, 'enqueue'>;
  /** revision 服务（兜底入队前置校验）。 */
  readonly revisions: Pick<clay.ClayRevisionService, 'assertAvailable' | 'getIr' | 'getMany'>;
  /** 协调器依赖（租约服务；与 API 同源配置）。 */
  readonly lease: clay.ClayRenderLeaseDeps;
  /** 日志器。 */
  readonly logger: AppLogger;
  /** 扫描间隔（毫秒，默认 5000；<=0 表示不启动，主要用于测试）。 */
  readonly intervalMs?: number;
  /** 单次最多结算行数（默认 20）。 */
  readonly limit?: number;
}

/** 单次扫描结果（测试/指标）。 */
export interface ClayRenderLeaseSweepResult {
  readonly requeued: number;
  readonly fallback: number;
  readonly fallbackJobs: number;
  readonly offlineClients: number;
}

/** 扫描器句柄。 */
export interface ClayRenderLeaseSweeper {
  /** 启动定时扫描（幂等）。 */
  start(): void;
  /** 停止并等待在途扫描完成。 */
  stop(): Promise<void>;
  /** 立即执行一轮（测试/手动触发）。 */
  runOnce(): Promise<ClayRenderLeaseSweepResult>;
}

/**
 * 创建租约扫描器。
 *
 * @param options 事务/任务/revision/租约依赖与间隔。
 * @returns 扫描器句柄。
 */
export function createClayRenderLeaseSweeper(options: ClayRenderLeaseSweeperOptions): ClayRenderLeaseSweeper {
  const intervalMs = options.intervalMs ?? 5_000;
  const limit = options.limit ?? 20;
  let timer: NodeJS.Timeout | null = null;
  let running = false;
  let inFlight: Promise<unknown> = Promise.resolve();

  const runOnce = async (): Promise<ClayRenderLeaseSweepResult> => {
    if (running) {
      return { requeued: 0, fallback: 0, fallbackJobs: 0, offlineClients: 0 };
    }
    running = true;
    const work = options.uow.runSystem(
      { requestId: `clay.render.lease.sweep:${Date.now()}` },
      async (tx) => {
        const expired = await clay.expireRenderLeases(options.lease, tx, limit);
        let fallbackJobs = 0;
        for (const task of expired.fallback) {
          if (task.purpose !== 'model_render' || task.revision === null) continue;
          const enqueued = await clay.enqueueClayRender(
            { jobs: options.jobs, revisions: options.revisions },
            tx,
            { modelId: task.model_id, revision: task.revision, familyId: task.family_id, requestId: null },
          );
          await clay.attachRenderFallbackJob(options.lease, tx, {
            taskId: task.id,
            jobId: enqueued.jobId,
          });
          fallbackJobs += 1;
        }
        return {
          requeued: expired.requeued.length,
          fallback: expired.fallback.length,
          fallbackJobs,
          offlineClients: expired.offlineClients,
        };
      },
    );
    try {
      const result = await work;
      if (result.requeued + result.fallback + result.offlineClients > 0) {
        options.logger.info(
          {
            requeued: result.requeued,
            fallback: result.fallback,
            fallbackJobs: result.fallbackJobs,
            offlineClients: result.offlineClients,
          },
          '客户端渲染租约扫描：重排/兜底完成',
        );
      }
      return result;
    } catch (error: unknown) {
      options.logger.error(
        { err: error instanceof Error ? error.message : String(error) },
        '客户端渲染租约扫描失败（下一轮重试）',
      );
      throw error;
    } finally {
      running = false;
    }
  };

  return {
    start() {
      if (timer !== null || intervalMs <= 0) return;
      timer = setInterval(() => {
        inFlight = runOnce().catch(() => undefined);
      }, intervalMs);
      timer.unref?.();
    },
    async stop() {
      if (timer !== null) {
        clearInterval(timer);
        timer = null;
      }
      await inFlight.catch(() => undefined);
    },
    runOnce,
  };
}
