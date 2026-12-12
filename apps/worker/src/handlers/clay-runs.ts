/**
 * Worker Clay Run 命令 handler：`clay.continue`（继续修订）与 `clay.review`（检查重试）。
 *
 * 职责：把 Worker `JobHandlerContext` 适配到 `executeClayRunCommandJob`；`JobExecutionError`
 * 原样抛出由 WorkerRuntime 结算，其他异常显式包装为不可重试错误（命令载荷/身份确定性失败，
 * 盲目重试只会重复冲突）。
 *
 * 边界：不写业务表、不直连 DB/HTTP；只调用 `@guiwei/backend` 模块服务与端口。
 *
 * 权威设计：`docs/architecture/implementation/model-harness.md` §2.3/§8。
 */
import { clay, JobExecutionError } from '@guiwei/backend';
import type { JobHandler, JobHandlerContext } from '@guiwei/backend';
import type { JobType } from '@guiwei/shared';

/** 命令执行依赖（与生成任务共享）。 */
export type ClayRunCommandJobDeps = Parameters<typeof clay.executeClayRunCommandJob>[0];

/** 命令 handler 装配选项。 */
export interface ClayRunCommandHandlerOptions {
  /** 生成/命令共享依赖（端口 + Run/工作区服务；`main.ts` 组合根装配）。 */
  readonly generation: ClayRunCommandJobDeps;
}

/**
 * 创建 `clay.continue` / `clay.review` handler。
 *
 * @param deps 命令执行依赖。
 * @returns Worker job handler。
 */
export function createClayRunCommandHandler(deps: ClayRunCommandJobDeps): JobHandler {
  return async (context: JobHandlerContext) => {
    try {
      return await clay.executeClayRunCommandJob(deps, context);
    } catch (error) {
      // 命令失败/取消同样需要把模型库 Run 收敛到终态（幂等；legacy Run 为 no-op）。
      await clay.reportModelLibraryJobFailure(deps, context, error);
      if (error instanceof JobExecutionError) {
        throw error;
      }
      throw new JobExecutionError({
        code: 'CLAY_RUN_COMMAND_FAILED',
        message: error instanceof Error ? error.message.slice(0, 300) : '模型 Run 命令执行异常',
        retryable: false,
        stage: 'authoring',
        cause: error,
      });
    }
  };
}

/**
 * 创建 Clay 命令 handler 注册项。
 *
 * @param options 命令依赖。
 * @returns 任务类型 → handler（`clay.continue`、`clay.review`）。
 */
export function createClayRunCommandHandlerEntries(
  options: ClayRunCommandHandlerOptions,
): ReadonlyArray<readonly [JobType, JobHandler]> {
  return [
    ['clay.continue', createClayRunCommandHandler(options.generation)],
    ['clay.review', createClayRunCommandHandler(options.generation)],
  ];
}
