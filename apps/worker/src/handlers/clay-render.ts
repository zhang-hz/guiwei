/**
 * Worker Clay 渲染任务 handler：注册 `clay.render`（revision IR → renderer → 媒体资产 → revision 资产列）。
 *
 * 职责：把 Worker `JobHandlerContext` 适配到 `clay.executeClayRenderJob`（依赖在 `main.ts` 组合根装配），
 * 提供事务运行器（家庭任务走 `withFamilyTransaction`，系统任务走 `withTransaction`）与阶段进度；
 * `JobExecutionError` 原样抛出由 WorkerRuntime 结算（可重试→queued / 不可重试→dead）。
 *
 * 边界：handler 不写业务表、不直连 DB/HTTP；只调用 `@guiwei/backend` 的 clay 模块端口。
 * 与 `clay.generate` 的协调：本文件独立注册 `clay.render`，不改 `handlers/clay.ts`；
 * 两者由 `handlers/index.ts` 的 `clay`/`clayRender` 选项分别装配（同一文件不覆盖）。
 *
 * 类型说明：`@guiwei/backend` 以 `clay` 命名空间导出模型域，执行依赖类型用
 * `Parameters<typeof clay.executeClayRenderJob>[0]` 取用，避免为接线再改 backend 公共出口。
 */
import { clay, JobExecutionError } from '@guiwei/backend';
import type { JobHandler, JobHandlerContext, MediaDerivativeService } from '@guiwei/backend';
import type { JobType } from '@guiwei/shared';
import { CLAY_CLIENT_RENDERER_VERSION } from '@guiwei/shared/schemas/clay-render-client';

/** 渲染执行端口（与 `clay.executeClayRenderJob` 依赖同型，去掉事务运行器）。 */
export type ClayRenderJobDeps = Parameters<typeof clay.executeClayRenderJob>[0];

/** Clay 渲染 handler 装配选项。 */
export interface ClayRenderHandlerOptions {
  /** revision 读取服务（`main.ts` 组合根装配）。 */
  readonly revisions: Pick<clay.ClayRevisionService, 'getDocument' | 'getMany'>;
  /** 媒体派生服务（stage/persist/findByDerivativeKey）。 */
  readonly derivatives: MediaDerivativeService;
  /**
   * 渲染服务 HTTP 客户端；未配置 `RENDERER_URL` 时缺省。
   * 缺省时 handler 显式死信（`CLAY_RENDER_NOT_CONFIGURED`），不静默降级/伪成功。
   */
  readonly renderer?: clay.ClayRenderClient;
  /**
   * 客户端优先渲染租约（可选；在线客户端存在时先交给前台页面渲染，
   * 超时/离线才由本 handler 的服务端 renderer 兜底）。
   */
  readonly clientQueue?: { readonly lease: clay.ClayRenderLeaseDeps };
}

/**
 * 创建 `clay.render` handler。
 *
 * @param options 渲染依赖（revision/媒体/渲染客户端）。
 * @returns Worker job handler。
 */
export function createClayRenderHandler(options: ClayRenderHandlerOptions): JobHandler {
  const renderer = options.renderer;
  const baseDeps =
    renderer === undefined
      ? null
      : clay.createClayRenderJobDeps({
          revisions: options.revisions,
          renderer,
          derivatives: options.derivatives,
        });
  return async (context: JobHandlerContext) => {
    if (baseDeps === null) {
      throw new JobExecutionError({
        code: 'CLAY_RENDER_NOT_CONFIGURED',
        message: '未配置 RENDERER_URL，clay.render 无法执行（显式失败，不降级）',
        retryable: false,
        stage: 'render',
      });
    }
    const familyId = context.job.familyId;
    // 客户端优先：仅当有在线客户端时创建 model_render 租约；客户端在截止时间内完成后
    // 产物已写入 revision 资产，直接结算 job，避免再走慢的服务端 renderer。
    if (options.clientQueue !== undefined && familyId !== null && context.job.payload !== null && typeof context.job.payload === 'object') {
      const payload = context.job.payload as { readonly modelId?: unknown; readonly revision?: unknown };
      const modelId = typeof payload.modelId === 'string' ? payload.modelId : null;
      const revision = typeof payload.revision === 'number' ? payload.revision : null;
      if (modelId !== null && revision !== null) {
        try {
          const lease = options.clientQueue.lease;
          const created = await context.withFamilyTransaction(familyId, (tx) =>
            clay.createRenderLeaseTask(lease, tx as never, {
              familyId,
              userId: null,
              modelId,
              revision,
              purpose: 'model_render',
            }),
          );
          if (created.task !== null) {
            await context.progress({ stage: 'render-client', progress: 10, message: '等待客户端渲染' });
            const deadlineAt = created.task.deadline_at?.getTime() ?? 0;
            while (Date.now() < deadlineAt && context.signal.aborted === false) {
              const result = await context.withFamilyTransaction(familyId, (tx) =>
                clay.readRenderTaskResult(tx as never, created.task!.id),
              );
              if (result.state === 'validated') {
                await context.progress({ stage: 'done', progress: 100, message: '客户端渲染完成' });
                return {
                  result: {
                    modelId,
                    revision,
                    renderKey: created.task.render_key,
                    reused: true,
                    // 版本/耗时来自客户端完成回执（任务结果 manifest）；缺失时按协议期望版本兜底，
                    // 不写死历史版本号，避免 job 结果与图像身份不一致。
                    rendererVersion: result.rendererVersion ?? CLAY_CLIENT_RENDERER_VERSION,
                    viewSetVersion: result.viewSetVersion ?? created.task.view_set_version,
                    platform: 'client',
                    renderMs: result.renderMs ?? 0,
                    imageCount: result.images?.length ?? 0,
                  },
                };
              }
              if (result.state === 'server_fallback' || result.state === 'expired') break;
              await new Promise((resolve) => setTimeout(resolve, 300));
            }
          }
        } catch {
          // 客户端队列失败不阻塞服务端兜底；后续 executeClayRenderJob 保持原错误语义。
        }
      }
    }
    const deps: ClayRenderJobDeps = {
      ...baseDeps,
      run<T>(work: Parameters<ClayRenderJobDeps['run']>[0]): Promise<T> {
        return familyId === null
          ? (context.withTransaction(async (tx) => work(tx)) as Promise<T>)
          : (context.withFamilyTransaction(familyId, async (tx) => work(tx)) as Promise<T>);
      },
    };
    try {
      const result = await clay.executeClayRenderJob(deps, {
        payload: context.job.payload,
        familyId,
        jobId: context.job.id,
        signal: context.signal,
        progress: async (percent, stage) => {
          await context.progress({ stage, progress: Math.round(percent) });
        },
      });
      return {
        result: {
          modelId: result.modelId,
          revision: result.revision,
          renderKey: result.renderKey,
          derivativeKey: result.derivativeKey,
          thumbFileId: result.thumbFileId,
          previewFileIds: [...result.previewFileIds],
          heroFileId: result.heroFileId,
          reused: result.reused,
          rendererVersion: result.rendererVersion,
          viewSetVersion: result.viewSetVersion,
          platform: result.platform,
          renderMs: result.renderMs,
          imageCount: result.images.length,
        },
      };
    } catch (error: unknown) {
      if (error instanceof JobExecutionError) {
        throw error;
      }
      throw new JobExecutionError({
        code: 'CLAY_RENDER_JOB_FAILED',
        message: error instanceof Error ? error.message.slice(0, 300) : 'clay.render 执行异常',
        retryable: true,
        stage: 'render',
        cause: error,
      });
    }
  };
}

/**
 * 创建 Clay 渲染 handler 注册项。
 *
 * @param options 渲染依赖。
 * @returns 任务类型 → handler 注册项（`clay.render`）。
 */
export function createClayRenderHandlerEntries(
  options: ClayRenderHandlerOptions,
): ReadonlyArray<readonly [JobType, JobHandler]> {
  return [[clay.CLAY_RENDER_JOB_TYPE, createClayRenderHandler(options)]];
}
