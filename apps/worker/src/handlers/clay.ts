/**
 * Worker Clay 任务 handler：注册 `clay.generate`（`clay.render` 由同目录 `clay-render.ts` 注册）。
 *
 * 职责：把 Worker 的 `JobHandlerContext` 适配到 `executeClayGenerateJob`（依赖在 `main.ts` 组合根装配），
 * 统一错误分类：`JobExecutionError` 原样抛出由 WorkerRuntime 结算（可重试→queued / 不可重试→dead）；
 * 其它异常显式包装为 `CLAY_JOB_FAILED`（可重试，保留 message），不静默吞掉。
 *
 * 边界：handler 不写业务表、不直连 DB/HTTP；只调用 `@guiwei/backend` 模块服务/端口。
 * 类型说明：`@guiwei/backend` 以 `clay` 命名空间导出模型域，故执行依赖类型用
 * `Parameters<typeof clay.executeClayGenerateJob>[0]` 取用，避免为接线再改 backend 公共出口。
 */
import { clay, JobExecutionError } from '@guiwei/backend';
import type { JobHandler, JobHandlerContext } from '@guiwei/backend';
import type { JobType } from '@guiwei/shared';

/** 生成执行依赖（与 `clay.executeClayGenerateJob` 的第一个参数同型）。 */
export type ClayGenerationJobDeps = Parameters<typeof clay.executeClayGenerateJob>[0];

/** Clay handler 装配选项。 */
export interface ClayHandlerOptions {
  /** 生成任务依赖（端口 + Run 服务；`main.ts` 组合根装配）。 */
  readonly generation: ClayGenerationJobDeps;
}

/**
 * 创建 `clay.generate` handler。
 *
 * @param deps 生成执行依赖。
 * @returns Worker job handler。
 */
export function createClayGenerateHandler(deps: ClayGenerationJobDeps): JobHandler {
  return async (context: JobHandlerContext) => {
    try {
      return await clay.executeClayGenerateJob(deps, context);
    } catch (error) {
      // 执行侧已收到取消信号/失败时，先把终态同步到模型库 Run（幂等；无模型库绑定为 no-op）。
      await clay.reportModelLibraryJobFailure(deps, context, error);
      if (error instanceof JobExecutionError) {
        throw error;
      }
      throw new JobExecutionError({
        code: 'CLAY_JOB_FAILED',
        message: error instanceof Error ? error.message.slice(0, 300) : 'clay.generate 执行异常',
        retryable: true,
        stage: 'authoring',
        cause: error,
      });
    }
  };
}

/**
 * 创建 Clay handler 注册项。
 *
 * @param options 生成依赖。
 * @returns 任务类型 → handler 注册项（`clay.generate`）。
 */
export function createClayHandlerEntries(
  options: ClayHandlerOptions,
): ReadonlyArray<readonly [JobType, JobHandler]> {
  return [[clay.CLAY_GENERATE_JOB_TYPE, createClayGenerateHandler(options.generation)]];
}
