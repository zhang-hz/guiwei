import { randomUUID } from 'node:crypto';

import { RUN_TRANSITIONS, canTransition, type RunStatus } from '@guiwei/shared';

import type { Pool } from 'pg';

import type { SystemTx, UnitOfWork } from '../db/uow.js';
import { runNotWaitingHumanError, RunStateError } from './errors.js';
import {
  clearRunCheckpoint,
  clearTerminalRunCheckpoints,
  failRunningProductionRuns,
  insertProductionRun,
  insertRunStep,
  insertRuntimeRun,
  selectRunById,
  selectRunByIdForUpdate,
  selectRunByJobId,
  selectRunByJobIdForUpdate,
  selectRunSteps,
  selectWaitingHumanRunsBefore,
  updateRunCheckpoint,
  updateRunJob,
  updateRunStatus,
} from './repository.js';
import type {
  AppendRunStepInput,
  CreateProductionRunInput,
  CreateRuntimeRunInput,
  HumanGateResolution,
  RequestHumanGateInput,
  ResolveHumanGateInput,
  RunErrorInfo,
  RunRow,
  RunStepRow,
  RunTerminalCleanupPort,
} from './types.js';

/**
 * Run 服务：AI 运行状态机与人工闸门。
 *
 * 职责：
 * - 运行时 Run（AI 调用内存执行）只写摘要行，不写 `run_steps`、不进入人工闸门；
 * - 生产 Run 由 API 与 job 同事务创建（queued），Worker 执行阶段追加步骤、保存检查点；
 * - 人工闸门：仅生产 Run 的 `running → waiting_human`；决定后按规则迁移到 `done` 或回到
 *   `running` 并提示调用方同事务入队 `model.continue`；
 * - 启动恢复：上次异常退出遗留的 running 生产 Run 置 failed（WORKER_RESTART）。
 *
 * 约束：状态迁移必须通过共享 `RUN_TRANSITIONS` 校验（禁止第二套状态机）；runtime Run 的
 * 额外限制（不得 queued/waiting_human）在本 service 校验。
 *
 * 权威文档：`docs/architecture/implementation/backend.md` §8.2、§8.3。
 */

/** RunsService 构造选项。 */
export interface RunsServiceOptions {
  /** 连接池（独立短事务）。 */
  readonly pool: Pool;
  /** 事务边界。 */
  readonly uow: UnitOfWork;
  /**
   * 终态清理端口（按域注入，如 Clay 工作区）；缺省只清 `runs.checkpoint`。
   *
   * @remarks 进入终态的迁移与清理在同一事务执行（G-02/G-03）：中断恢复、取消、失败、
   * 人工闸门完成都会调用；实现必须幂等。
   */
  readonly terminalCleanup?: RunTerminalCleanupPort;
}

/** Run 服务实现。 */
export class RunsService {
  private readonly pool: Pool;
  private readonly uow: UnitOfWork;
  private readonly terminalCleanup: RunTerminalCleanupPort | undefined;

  /**
   * @param options 连接池、UoW 与终态清理端口。
   */
  constructor(options: RunsServiceOptions) {
    this.pool = options.pool;
    this.uow = options.uow;
    this.terminalCleanup = options.terminalCleanup;
  }

  /**
   * 创建运行时 Run 摘要（调用 AI 的请求内使用）。
   *
   * @param tx 系统作用域事务。
   * @param input 运行时 Run 参数。
   * @returns 新建 Run 行（状态 running）。
   */
  async createRuntimeRun(tx: SystemTx, input: CreateRuntimeRunInput): Promise<RunRow> {
    return insertRuntimeRun(tx, input);
  }

  /**
   * 创建生产 Run（与入队 job 同事务）。
   *
   * @param tx 系统作用域事务。
   * @param input 生产 Run 参数。
   * @returns 新建 Run 行（状态 queued）。
   */
  async createProductionRun(tx: SystemTx, input: CreateProductionRunInput): Promise<RunRow> {
    return insertProductionRun(tx, input);
  }

  /**
   * 按 ID 读取 Run。
   *
   * @param runId Run ID。
   * @returns Run 行；不存在时 null。
   */
  async getById(runId: string): Promise<RunRow | null> {
    return selectRunById({ query: this.pool.query.bind(this.pool) }, runId);
  }

  /**
   * 按 job ID 读取生产 Run。
   *
   * @param jobId 任务 ID。
   * @returns Run 行；不存在时 null。
   */
  async getByJobId(jobId: string): Promise<RunRow | null> {
    return selectRunByJobId({ query: this.pool.query.bind(this.pool) }, jobId);
  }

  /**
   * 读取 Run 步骤。
   *
   * @param runId Run ID。
   * @returns 步骤列表（只追加）。
   */
  async listSteps(runId: string): Promise<RunStepRow[]> {
    return selectRunSteps({ query: this.pool.query.bind(this.pool) }, runId);
  }

  /**
   * 把生产 Run 从 queued 置 running（claim SQL 之外的手动路径）。
   *
   * @param runId Run ID。
   * @returns 更新后的 Run 行。
   */
  async markRunning(runId: string): Promise<RunRow> {
    return this.uow.runSystem({ requestId: this.nextRequestId() }, async (tx) => {
      const run = await selectRunByIdForUpdate(tx, runId);
      if (run === null) {
        throw new RunStateError(`Run 不存在：${runId}`);
      }
      this.assertTransition(run, 'running');
      const updated = await updateRunStatus(tx, runId, 'running');
      if (updated === null) {
        throw new RunStateError(`Run 状态更新失败：${runId}`);
      }
      return updated;
    });
  }

  /**
   * 追加运行步骤（仅生产 Run；终态 Run 不得追加）。
   *
   * @param tx 系统作用域事务。
   * @param runId Run ID。
   * @param input 步骤类型与数据。
   * @returns 新步骤序号。
   */
  async appendStep(tx: SystemTx, runId: string, input: AppendRunStepInput): Promise<number> {
    const run = await selectRunByIdForUpdate(tx, runId);
    if (run === null) {
      throw new RunStateError(`Run 不存在：${runId}`);
    }
    if (run.kind !== 'production') {
      throw new RunStateError(`运行时 Run 不写 run_steps：${runId}`);
    }
    if (run.status === 'done' || run.status === 'failed' || run.status === 'canceled') {
      throw new RunStateError(`终态 Run 不得追加步骤：${runId}`);
    }
    return insertRunStep(tx, runId, input.type, input.data);
  }

  /**
   * 保存检查点（供人工闸门/Worker 恢复使用）。
   *
   * @param tx 系统作用域事务。
   * @param runId Run ID。
   * @param checkpoint 检查点数据。
   * @returns 更新后的 Run 行。
   */
  async saveCheckpoint(
    tx: SystemTx,
    runId: string,
    checkpoint: Readonly<Record<string, unknown>>,
  ): Promise<RunRow> {
    const updated = await updateRunCheckpoint(tx, runId, checkpoint);
    if (updated === null) {
      throw new RunStateError(`Run 不存在：${runId}`);
    }
    return updated;
  }

  /**
   * 在调用方事务内读取并锁定 Run。
   *
   * @param tx 系统作用域事务。
   * @param runId Run ID。
   * @returns Run 行；不存在时 null。
   */
  async getByIdForUpdate(tx: SystemTx, runId: string): Promise<RunRow | null> {
    return selectRunByIdForUpdate(tx, runId);
  }

  /**
   * 人工闸门恢复为运行中（continue/check 新建 job 前调用）。
   *
   * @remarks 与 `resolveHumanGate` 的差别：不写审查决定（这不是审批结论），
   * 只记录恢复原因与新的任务；Run 从 `waiting_human` 回到 `running`。
   *
   * @param tx 系统作用域事务。
   * @param runId Run ID。
   * @param reason 恢复原因（continue/check/retry）。
   * @returns 更新后的 Run 行。
   * @throws {@link RunStateError} 非等待态或迁移非法时抛出。
   */
  async resumeWaitingRun(tx: SystemTx, runId: string, reason: string): Promise<RunRow> {
    const run = await selectRunByIdForUpdate(tx, runId);
    if (run === null) {
      throw new RunStateError(`Run 不存在：${runId}`);
    }
    if (run.status !== 'waiting_human') {
      throw runNotWaitingHumanError();
    }
    this.assertTransition(run, 'running');
    const updated = await updateRunStatus(tx, runId, 'running', {
      waitingReason: null,
    });
    if (updated === null) {
      throw new RunStateError(`Run 状态更新失败：${runId}`);
    }
    await insertRunStep(tx, runId, 'human', { event: 'gate_resumed', reason });
    return updated;
  }

  /**
   * 把 Run 关联到新的任务（用户 continue/check 后以新 job 恢复同一 Run）。
   *
   * @param tx 系统作用域事务。
   * @param runId Run ID。
   * @param jobId 新任务 id。
   * @returns 更新后的 Run 行。
   * @throws {@link RunStateError} Run 不存在或已终态。
   */
  async attachJob(tx: SystemTx, runId: string, jobId: string): Promise<RunRow> {
    const run = await selectRunByIdForUpdate(tx, runId);
    if (run === null) {
      throw new RunStateError(`Run 不存在：${runId}`);
    }
    if (run.status === 'done' || run.status === 'failed' || run.status === 'canceled') {
      throw new RunStateError(`终态 Run 不得关联新任务：${runId}`);
    }
    const updated = await updateRunJob(tx, runId, jobId);
    if (updated === null) {
      throw new RunStateError(`Run 任务关联失败：${runId}`);
    }
    return updated;
  }

  /**
   * 清空检查点正文（终态清理；不改变 Run 状态）。
   *
   * @param tx 系统作用域事务。
   * @param runId Run ID。
   * @returns 更新后的 Run 行。
   */
  async clearCheckpoint(tx: SystemTx, runId: string): Promise<RunRow> {
    const updated = await clearRunCheckpoint(tx, runId);
    if (updated === null) {
      throw new RunStateError(`Run 不存在：${runId}`);
    }
    return updated;
  }

  /**
   * 请求人工闸门：仅生产 Run 的 running → waiting_human。
   *
   * @param tx 系统作用域事务。
   * @param runId Run ID。
   * @param input 等待原因、检查点与步骤数据。
   * @returns 更新后的 Run 行。
   */
  async requestHumanGate(tx: SystemTx, runId: string, input: RequestHumanGateInput): Promise<RunRow> {
    const run = await selectRunByIdForUpdate(tx, runId);
    if (run === null) {
      throw new RunStateError(`Run 不存在：${runId}`);
    }
    if (run.kind !== 'production') {
      throw new RunStateError(`运行时 Run 不进入人工闸门：${runId}`);
    }
    if (run.status !== 'running') {
      throw runNotWaitingHumanError();
    }
    this.assertTransition(run, 'waiting_human');
    const updated = await updateRunStatus(tx, runId, 'waiting_human', {
      waitingReason: input.reason,
      ...(input.checkpoint === undefined ? {} : { checkpoint: input.checkpoint }),
    });
    if (updated === null) {
      throw new RunStateError(`Run 状态更新失败：${runId}`);
    }
    await insertRunStep(tx, runId, 'human', {
      event: 'gate_requested',
      reason: input.reason,
      ...(input.data === undefined ? {} : input.data),
    });
    return updated;
  }

  /**
   * 解析人工闸门决定并迁移 Run 状态。
   *
   * @remarks 迁移规则（backend.md §8.2 第 3 条）：
   * - 需要继续 AI 修订：`waiting_human → running`，调用方必须同事务入队 `model.continue`；
   * - 不需要继续：`waiting_human → done` 并写 `output.decision`。
   * 条目发布状态迁移不属于 Run 服务，由模型/目录模块在调用方事务内完成。
   *
   * @param tx 系统作用域事务。
   * @param runId Run ID。
   * @param input 决定与是否继续修订。
   * @returns 迁移计划（目标状态、是否需要 model.continue 任务）。
   * @throws {@link RunDomainError} Run 不处于 waiting_human 时抛出 409。
   */
  async resolveHumanGate(
    tx: SystemTx,
    runId: string,
    input: ResolveHumanGateInput,
  ): Promise<HumanGateResolution> {
    const run = await selectRunByIdForUpdate(tx, runId);
    if (run === null) {
      throw new RunStateError(`Run 不存在：${runId}`);
    }
    if (run.status !== 'waiting_human') {
      throw runNotWaitingHumanError();
    }

    const nextStatus: RunStatus = input.needsContinue ? 'running' : 'done';
    this.assertTransition(run, nextStatus);

    const updated = await updateRunStatus(tx, runId, nextStatus, {
      waitingReason: null,
      fillFinishedAt: nextStatus === 'done',
      ...(nextStatus === 'done'
        ? {
            output: {
              decision: input.decision,
              needsContinue: false,
              ...(input.notes === undefined ? {} : { notes: input.notes }),
            },
          }
        : {}),
    });
    if (updated === null) {
      throw new RunStateError(`Run 状态更新失败：${runId}`);
    }

    await insertRunStep(tx, runId, 'human', {
      event: 'gate_resolved',
      decision: input.decision,
      needsContinue: input.needsContinue,
      ...(input.notes === undefined ? {} : { notes: input.notes }),
    });
    if (nextStatus === 'done') {
      await this.settleTerminalInTransaction(tx, updated);
    }

    return { nextStatus, requiresContinueJob: input.needsContinue };
  }

  /**
   * 把运行中的 Run（生产或运行时）置 failed。
   *
   * @param runId Run ID。
   * @param error 错误摘要。
   * @returns 更新后的 Run 行。
   */
  async fail(runId: string, error: RunErrorInfo): Promise<RunRow> {
    return this.uow.runSystem({ requestId: this.nextRequestId() }, async (tx) => {
      const run = await selectRunByIdForUpdate(tx, runId);
      if (run === null) {
        throw new RunStateError(`Run 不存在：${runId}`);
      }
      this.assertTransition(run, 'failed');
      const updated = await updateRunStatus(tx, runId, 'failed', {
        error,
        fillFinishedAt: true,
      });
      if (updated === null) {
        throw new RunStateError(`Run 状态更新失败：${runId}`);
      }
      await this.settleTerminalInTransaction(tx, updated);
      return updated;
    });
  }

  /**
   * 把 Run 置 canceled。
   *
   * @param runId Run ID。
   * @returns 更新后的 Run 行。
   */
  async cancel(runId: string): Promise<RunRow> {
    return this.uow.runSystem({ requestId: this.nextRequestId() }, async (tx) => {
      const run = await selectRunByIdForUpdate(tx, runId);
      if (run === null) {
        throw new RunStateError(`Run 不存在：${runId}`);
      }
      this.assertTransition(run, 'canceled');
      const updated = await updateRunStatus(tx, runId, 'canceled', { fillFinishedAt: true });
      if (updated === null) {
        throw new RunStateError(`Run 状态更新失败：${runId}`);
      }
      await this.settleTerminalInTransaction(tx, updated);
      return updated;
    });
  }

  /**
   * 在调用方事务内把 Run 置 canceled（命令/清理使用；不走独立 UoW）。
   *
   * @param tx 系统作用域事务。
   * @param runId Run ID。
   * @param reason 取消原因摘要（写入 run_steps）
   * @returns 更新后的 Run 行。
   * @throws {@link RunStateError} Run 不存在或迁移非法。
   */
  async cancelInTransaction(
    tx: SystemTx,
    runId: string,
    reason: string,
  ): Promise<RunRow> {
    const run = await selectRunByIdForUpdate(tx, runId);
    if (run === null) {
      throw new RunStateError(`Run 不存在：${runId}`);
    }
    this.assertTransition(run, 'canceled');
    const updated = await updateRunStatus(tx, runId, 'canceled', {
      waitingReason: null,
      fillFinishedAt: true,
    });
    if (updated === null) {
      throw new RunStateError(`Run 状态更新失败：${runId}`);
    }
    await insertRunStep(tx, runId, 'human', { event: 'canceled', reason });
    await this.settleTerminalInTransaction(tx, updated);
    return updated;
  }

  /**
   * 结束运行时 Run（写 output 摘要后进入终态）。
   *
   * @param runId Run ID。
   * @param input 终态、输出摘要与错误。
   * @returns 更新后的 Run 行。
   */
  async finishRuntime(
    runId: string,
    input: {
      readonly status: 'done' | 'failed' | 'canceled';
      readonly output?: Readonly<Record<string, unknown>>;
      readonly error?: RunErrorInfo;
    },
  ): Promise<RunRow> {
    return this.uow.runSystem({ requestId: this.nextRequestId() }, async (tx) => {
      const run = await selectRunByIdForUpdate(tx, runId);
      if (run === null) {
        throw new RunStateError(`Run 不存在：${runId}`);
      }
      if (run.kind !== 'runtime') {
        throw new RunStateError(`finishRuntime 只用于运行时 Run：${runId}`);
      }
      this.assertTransition(run, input.status);
      const updated = await updateRunStatus(tx, runId, input.status, {
        ...(input.output === undefined ? {} : { output: input.output }),
        ...(input.error === undefined ? {} : { error: input.error }),
        fillFinishedAt: true,
      });
      if (updated === null) {
        throw new RunStateError(`Run 状态更新失败：${runId}`);
      }
      return updated;
    });
  }

  /**
   * 启动恢复：把上次异常退出遗留的 running 生产 Run 置 failed（WORKER_RESTART）并收敛中间内容。
   *
   * @remarks G-02：只改状态会让工作区/检查点活到 90 天保留期；这里在同一事务内清检查点
   * （SQL 内完成）并调用终态清理端口回收工作区，恢复顺序为「先收敛再重新排队任务」。
   *
   * @returns 被置失败的 Run 数量。
   */
  async failRunningProductionRuns(): Promise<number> {
    return this.uow.runSystem({ requestId: this.nextRequestId() }, async (tx) => {
      const failed = await failRunningProductionRuns(tx);
      for (const run of failed) {
        await this.settleTerminalInTransaction(tx, run);
      }
      return failed.length;
    });
  }

  /**
   * 在调用方事务内读取按 job 关联的生产 Run（加行锁）。
   *
   * @param tx 事务执行器。
   * @param jobId 任务 ID。
   * @returns Run 行；不存在时 null。
   */
  async getByJobIdForUpdate(tx: SystemTx, jobId: string): Promise<RunRow | null> {
    return selectRunByJobIdForUpdate(tx, jobId);
  }

  /**
   * 在调用方事务内把 Run 置 failed（任务终结收敛使用；不走独立 UoW）。
   *
   * @param tx 事务执行器。
   * @param runId Run ID。
   * @param error 错误摘要。
   * @returns 更新后的 Run 行。
   * @throws {@link RunStateError} Run 不存在或迁移非法。
   */
  async failInTransaction(tx: SystemTx, runId: string, error: RunErrorInfo): Promise<RunRow> {
    const run = await selectRunByIdForUpdate(tx, runId);
    if (run === null) {
      throw new RunStateError(`Run 不存在：${runId}`);
    }
    if (run.kind === 'production' && run.status === 'failed') {
      // 幂等重放：任务重复终结时保持既有终态与错误摘要。
      return run;
    }
    this.assertTransition(run, 'failed');
    const updated = await updateRunStatus(tx, runId, 'failed', { error, fillFinishedAt: true });
    if (updated === null) {
      throw new RunStateError(`Run 状态更新失败：${runId}`);
    }
    await this.settleTerminalInTransaction(tx, updated);
    return updated;
  }

  /**
   * 在调用方事务内收尾超过 TTL 的 `waiting_human` 生产 Run（G-04）。
   *
   * @remarks 到期自动 canceled：清检查点、调用终态清理端口回收工作区、写 `run_steps`。
   * 单批有限；重复执行幂等（终态 Run 不再命中）。
   *
   * @param tx 事务执行器。
   * @param updatedBefore TTL 截止时刻（`updated_at` 早于该时刻）。
   * @param limit 单批上限。
   * @returns 本批收尾数量与是否还有剩余。
   */
  async expireWaitingHumanInTransaction(
    tx: SystemTx,
    updatedBefore: Date,
    limit: number,
  ): Promise<{ readonly expired: number; readonly hasMore: boolean }> {
    const runs = await selectWaitingHumanRunsBefore(tx, updatedBefore, limit);
    for (const run of runs) {
      this.assertTransition(run, 'canceled');
      const updated = await updateRunStatus(tx, run.id, 'canceled', {
        waitingReason: null,
        fillFinishedAt: true,
      });
      if (updated === null) {
        continue;
      }
      await insertRunStep(tx, run.id, 'human', {
        event: 'canceled',
        reason: 'waiting_human_ttl',
      });
      await this.settleTerminalInTransaction(tx, updated);
    }
    return { expired: runs.length, hasMore: runs.length === limit };
  }

  /**
   * 在调用方事务内清空一批终态 Run 的检查点正文（终态残留收敛，G-02）。
   *
   * @param tx 事务执行器。
   * @param limit 单批上限。
   * @returns 清理行数。
   */
  async clearTerminalCheckpointsInTransaction(tx: SystemTx, limit: number): Promise<number> {
    return clearTerminalRunCheckpoints(tx, limit);
  }

  /**
   * 终态清理：生产 Run 进入终态后回收其领域内容（同事务、幂等）。
   *
   * @param tx 事务执行器。
   * @param run 迁移后的 Run 行。
   */
  private async settleTerminalInTransaction(tx: SystemTx, run: RunRow): Promise<void> {
    if (run.kind !== 'production' || this.terminalCleanup === undefined) {
      return;
    }
    await this.terminalCleanup.onRunTerminal(tx, run);
  }

  /**
   * 校验 Run 状态迁移合法性（共享状态机 + 运行时 Run 额外限制）。
   *
   * @param run 当前 Run。
   * @param target 目标状态。
   * @throws {RunStateError} 迁移非法时抛出。
   */
  private assertTransition(run: RunRow, target: RunStatus): void {
    if (!canTransition(RUN_TRANSITIONS, run.status, target)) {
      throw new RunStateError(`非法 Run 迁移：${run.status} → ${target}（run=${run.id}）`);
    }
    if (run.kind === 'runtime' && (target === 'queued' || target === 'waiting_human')) {
      throw new RunStateError(`运行时 Run 不允许进入 ${target}（run=${run.id}）`);
    }
  }

  /** 内部事务关联标识。 */
  private nextRequestId(): string {
    return `run-infra:${randomUUID()}`;
  }
}
