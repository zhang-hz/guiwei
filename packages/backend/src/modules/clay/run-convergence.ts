/**
 * Clay Run 终态收敛：任务终态 / 中断恢复 / 等待人工 TTL 与终态残留清理。
 *
 * 职责（对应垃圾数据红队 G-02/G-03/G-04）：
 * - `onJobSettled`：任务进入 canceled/dead 终态时，在同一事务内把关联生产 Run 收敛到终态
 *   （canceled/failed），并删除工作区、清空检查点；用户取消不再让 Run 永久停在 running/waiting_human；
 * - `createClayTerminalCleanup`：RunsService 的终态清理端口，Run 进入终态时删除工作区；
 * - `expireWaitingHuman`：把超过 TTL 仍等待确认的 Run 自动取消并回收（通过 RunsService 事务方法）；
 * - `settleTerminalResidue`：分批清理终态 Run 遗留的 `checkpoint` 与工作区（启动恢复 / ops.cleanup）。
 *
 * 边界：只经 RunsService 的事务方法迁移 Run 状态；工作区写只经 `workspace-repository`；
 * 不发布/不确认/不修改 revision；不产生通知（由任务结算路径自行通知）。
 *
 * 依赖方向：本模块 → RunsService（接口收窄）/Run 仓储类型/工作区仓储；被 Worker 组合根装配。
 *
 * 权威文档：`docs/progress/garbage-data-red-team-087.md` §2 R1–R3、§4.2 G-02/G-03/G-04。
 *
 * 维护归属：模型域后端（clay）。
 */
import type { JobSettledInput, JobTerminalHook } from '../../jobs/types.js';
import type { RunErrorInfo, RunRow, RunTerminalCleanupPort } from '../../runs/types.js';
import type { SystemTx } from '../../db/uow.js';

import { deleteClayWorkspace, deleteTerminalRunWorkspaces } from './workspace-repository.js';

/** 收敛所需的 RunsService 能力（接口收窄，避免模块互相依赖具体类）。 */
export interface ClayRunConvergenceRunsPort {
  /** 按 job 读取生产 Run（加行锁）。 */
  getByJobIdForUpdate(tx: SystemTx, jobId: string): Promise<RunRow | null>;
  /** 在调用方事务内把 Run 置 failed。 */
  failInTransaction(tx: SystemTx, runId: string, error: RunErrorInfo): Promise<RunRow>;
  /** 在调用方事务内把 Run 置 canceled（写原因步骤）。 */
  cancelInTransaction(tx: SystemTx, runId: string, reason: string): Promise<RunRow>;
  /** 清空检查点正文。 */
  clearCheckpoint(tx: SystemTx, runId: string): Promise<RunRow>;
  /** 收尾一批超过 TTL 的 waiting_human Run。 */
  expireWaitingHumanInTransaction(
    tx: SystemTx,
    updatedBefore: Date,
    limit: number,
  ): Promise<{ readonly expired: number; readonly hasMore: boolean }>;
  /** 清空一批终态 Run 的检查点正文。 */
  clearTerminalCheckpointsInTransaction(tx: SystemTx, limit: number): Promise<number>;
}

/** Clay Run 收敛端口（Worker 组合根装配）。 */
export interface ClayRunConvergencePort extends JobTerminalHook {
  /** 收尾超过 TTL 的 waiting_human Run（G-04）。 */
  expireWaitingHuman(
    tx: SystemTx,
    updatedBefore: Date,
    limit: number,
  ): Promise<{ readonly expired: number; readonly hasMore: boolean }>;
  /** 清理终态 Run 遗留的检查点与工作区（G-02 安全网）。 */
  settleTerminalResidue(
    tx: SystemTx,
    limit: number,
  ): Promise<{ readonly converged: number; readonly hasMore: boolean }>;
}

/** 构造选项。 */
export interface ClayRunConvergenceOptions {
  /** Run 服务（事务方法）。 */
  readonly runs: ClayRunConvergenceRunsPort;
}

/** 判断 Run 是否已终态。 */
function isTerminalRun(run: RunRow): boolean {
  return run.status === 'done' || run.status === 'failed' || run.status === 'canceled';
}

/**
 * 创建 RunsService 的终态清理端口：生产 Run 进入终态时删除其工作区。
 *
 * @returns 幂等的终态清理端口。
 */
export function createClayTerminalCleanup(): RunTerminalCleanupPort {
  return {
    async onRunTerminal(tx: SystemTx, run: RunRow): Promise<void> {
      if (run.kind !== 'production') {
        return;
      }
      await deleteClayWorkspace(tx, run.id);
    },
  };
}

/**
 * 创建 Clay Run 收敛端口。
 *
 * @param options Run 服务（事务方法）。
 * @returns 任务终态钩子 + TTL/残留清理端口。
 */
export function createClayRunConvergence(options: ClayRunConvergenceOptions): ClayRunConvergencePort {
  const { runs } = options;

  return {
    async onJobSettled(tx: SystemTx, input: JobSettledInput): Promise<void> {
      // 只收敛 Clay 任务；media/export/notify 等任务没有生产 Run 语义（或由各自路径处理）。
      if (!input.jobType.startsWith('clay.') || input.status === 'done') {
        return;
      }
      const run = await runs.getByJobIdForUpdate(tx, input.jobId);
      if (run === null) {
        return;
      }
      if (!isTerminalRun(run)) {
        if (input.status === 'canceled') {
          await runs.cancelInTransaction(tx, run.id, 'job_canceled');
        } else {
          const error: RunErrorInfo = input.error === undefined
            ? { code: 'JOB_DEAD', message: '任务进入死信，Run 收敛为失败', retryable: false }
            : {
                code: input.error.code,
                message: input.error.message,
                retryable: input.error.retryable,
                ...(input.error.details === undefined ? {} : { details: input.error.details }),
              };
          await runs.failInTransaction(tx, run.id, error);
        }
      }
      // 既可能是刚迁移（RunsService 清理端口已执行），也可能是历史终态残留：幂等补齐。
      await runs.clearCheckpoint(tx, run.id);
      await deleteClayWorkspace(tx, run.id);
    },

    async expireWaitingHuman(tx: SystemTx, updatedBefore: Date, limit: number) {
      return runs.expireWaitingHumanInTransaction(tx, updatedBefore, limit);
    },

    async settleTerminalResidue(tx: SystemTx, limit: number) {
      const clearedCheckpoints = await runs.clearTerminalCheckpointsInTransaction(tx, limit);
      const deletedWorkspaces = await deleteTerminalRunWorkspaces(tx, limit);
      return {
        converged: clearedCheckpoints + deletedWorkspaces,
        hasMore: clearedCheckpoints >= limit || deletedWorkspaces >= limit,
      };
    },
  };
}
