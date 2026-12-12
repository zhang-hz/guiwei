/**
 * 任务重试白名单：禁止用通用任务重试复活终态 Run 的副作用。
 *
 * 背景（垃圾数据红队 G-12/R8）：管理台 `dead → queued` 重试会把已经失败终态的 Clay Run 再执行一遍，
 * 生成器在 Run 仍 failed 的语义下继续写 revision/资产/证据，随后在人工闸门处再次失败，形成
 * “半完成不可回收”的重复副作用。Clay 模型任务的重试必须走模型域“新建生成”（新 job + 新 Run），
 * 通用任务重试只允许没有生产 Run、或 Run 尚未进入终态的普通任务。
 *
 * 边界：纯策略判定，不访问数据库；调用方负责读取 job 状态与最近生产 Run 状态。
 *
 * 权威文档：`docs/progress/garbage-data-red-team-087.md` §4.2 G-12/§4.3 G-12。
 *
 * 维护归属：平台域后端（backend-platform）。
 */
import type { JobStatus, JobType, RunStatus } from '@guiwei/shared';

/** Run 是否已终态（不可再被执行/追加步骤）。 */
export function isTerminalRunStatus(status: RunStatus | null): boolean {
  return status === 'done' || status === 'failed' || status === 'canceled';
}

/** 通用任务重试判定输入。 */
export interface JobRetryPolicyInput {
  /** 任务类型（`jobs.type`）。 */
  readonly jobType: JobType;
  /** 任务当前状态。 */
  readonly jobStatus: JobStatus;
  /**
   * 任务最近生产 Run 的状态。
   *
   * @remarks null 表示没有关联生产 Run（普通任务）或 Run 已随保留策略删除。
   */
  readonly runStatus: RunStatus | null;
}

/** 通用任务重试判定结果。 */
export interface JobRetryPolicyResult {
  /** 是否允许 `dead → queued` 重试。 */
  readonly allowed: boolean;
  /** 不允许时的稳定原因码。 */
  readonly reason: 'JOB_NOT_DEAD' | 'RUN_TERMINAL' | null;
}

/**
 * 判定管理台通用任务重试是否允许。
 *
 * @param input 任务类型/状态与关联 Run 状态。
 * @returns 判定结果；`allowed=false` 时带原因码。
 */
export function evaluateJobRetry(input: JobRetryPolicyInput): JobRetryPolicyResult {
  if (input.jobStatus !== 'dead') {
    return { allowed: false, reason: 'JOB_NOT_DEAD' };
  }
  // 只有 Clay 生产任务带 Run 语义；其它任务没有可被“复活”的 Run 副作用。
  if (input.jobType.startsWith('clay.') && isTerminalRunStatus(input.runStatus)) {
    return { allowed: false, reason: 'RUN_TERMINAL' };
  }
  return { allowed: true, reason: null };
}
