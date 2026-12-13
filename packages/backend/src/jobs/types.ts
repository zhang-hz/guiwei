import type { JobStatus, JobType, RunStatus, RunWaitReason } from '@guiwei/shared';

import type { SystemTx, Tx } from '../db/uow.js';
import type { AppLogger } from '../observability/logger.js';

/**
 * 任务基础设施类型。
 *
 * 职责：定义任务队列/Worker/API 之间共享的领域类型：数据库行、领取快照、handler 契约与
 * API 响应 DTO 映射。任务状态与类型枚举唯一来自 `@guiwei/shared`（禁止第二套取值）。
 *
 * 权威文档：`docs/architecture/implementation/backend.md` §7–§8；
 * 端点 DTO：`docs/architecture/implementation/data-and-api.md` §7.14。
 */

/** `jobs.last_error`/SSE error 的结构化错误；不进入 Problem+JSON。 */
export interface JobErrorInfo {
  /** 任务内部错误码（如 `MODEL_GENERATION_FAILED`、`JOB_HANDLER_MISSING`）。 */
  readonly code: string;
  /** 可读消息；不含用户内容全文。 */
  readonly message: string;
  /** 失败发生阶段（展示用）。 */
  readonly stage: string | null;
  /** 是否可重试；决定进入 queued 还是 dead。 */
  readonly retryable: boolean;
  /**
   * 脱敏诊断详情（预算上限/已用、已用调用、尝试次数等）。
   *
   * @remarks 不含 Source、Prompt、用户内容或密钥；随 `last_error` 持久化，便于失败事后定位。
   */
  readonly details?: Readonly<Record<string, unknown>>;
}

/** `jobs` 表行（snake_case，保持与数据库一致，避免在仓储层改名）。 */
export interface JobRow {
  readonly id: string;
  readonly family_id: string | null;
  readonly type: JobType;
  readonly payload: unknown;
  readonly status: JobStatus;
  readonly priority: number;
  readonly run_at: Date;
  readonly attempts: number;
  readonly max_attempts: number;
  readonly progress: number;
  readonly stage: string | null;
  readonly idempotency_key: string | null;
  readonly cancel_requested_at: Date | null;
  readonly last_error: JobErrorInfo | null;
  readonly created_at: Date;
  readonly updated_at: Date;
  readonly finished_at: Date | null;
}

/** 任务详情行：任务本体 + 最近一次生产 Run + 最近进度/终态事件数据（用于 DTO 映射）。 */
export interface JobDetailRow extends JobRow {
  readonly run_id: string | null;
  readonly run_status: RunStatus | null;
  readonly waiting_reason: RunWaitReason | null;
  readonly progress_data: unknown;
  readonly done_data: unknown;
}

/** Worker 领取到的任务快照（只含 handler 需要的字段，不携带整行内部列）。 */
export interface ClaimedJob {
  /** 任务 ID。 */
  readonly id: string;
  /** 任务类型。 */
  readonly type: JobType;
  /** 任务 payload（只放 ID 与最小参数）。 */
  readonly payload: unknown;
  /** 所属家庭；系统任务为 null。 */
  readonly familyId: string | null;
  /** 本次执行是第几次尝试（从 1 开始）。 */
  readonly attempts: number;
  /** 允许的最大尝试次数。 */
  readonly maxAttempts: number;
  /** 幂等键（可空）；handler 应用它吸收重复投递。 */
  readonly idempotencyKey: string | null;
}

/** 任务事件类型；与 SSE 事件同名。 */
export type JobEventName = 'progress' | 'done' | 'error';

/** `job_events` 行；`id` 为 bigserial，`seq` 为每任务内严格递增序号（SSE `id` 来源）。 */
export interface JobEventRow {
  readonly id: string;
  readonly job_id: string;
  readonly seq: number;
  readonly event: JobEventName;
  readonly data: unknown;
  readonly created_at: Date;
}

/** 一次进度上报。 */
export interface JobProgressInput {
  /** 展示阶段；不参与状态判定。 */
  readonly stage: string;
  /** 0–100；省略时保持当前进度。 */
  readonly progress?: number;
  /** 展示文案。 */
  readonly message?: string;
}

/** handler 返回结果。 */
export interface JobHandlerResult {
  /** 任务结果摘要；写入 `done` 事件并透出给 SSE/`GET /jobs/:id`。 */
  readonly result?: Readonly<Record<string, unknown>>;
}

/**
 * 任务 handler 上下文。
 *
 * @remarks 契约见 backend.md §7.4；`tx` 语义以 `withTransaction` 表达：每个副作用一个短事务，
 * 避免跨阶段长事务；`progress` 在同一事务内更新 `jobs` 并追加 `job_events`。
 */
export interface JobHandlerContext {
  /** 领取到的任务快照。 */
  readonly job: ClaimedJob;
  /** 打开一个系统作用域短事务执行副作用。 */
  withTransaction<T>(work: (tx: SystemTx) => Promise<T>): Promise<T>;
  /**
   * 打开家庭作用域短事务执行业务写（媒体派生资产等）。
   *
   * @remarks familyId 必须等于任务所属家庭；系统任务（family_id = NULL）不可用，必须改用
   * {@link withSystemFamilyTransaction}（显式声明系统任务需要按家庭 fan-out）。
   * 家庭作用域使用 owner 成员快照（worker 无登录用户上下文）。
   * @throws {@link JobExecutionError} 跨家庭（JOB_FAMILY_CROSS_ACCESS）或系统任务（JOB_FAMILY_SCOPE_UNAVAILABLE）。
   */
  withFamilyTransaction<T>(familyId: string, work: (tx: Tx) => Promise<T>): Promise<T>;
  /**
   * 系统任务按家庭 fan-out：为指定家庭打开家庭作用域短事务。
   *
   * @remarks 仅当任务本身是系统任务（`family_id = NULL`）时可用；家庭任务必须使用
   * {@link withFamilyTransaction}，防止系统任务上下文越权写其它家庭。作用域使用该家庭 owner
   * 成员快照（worker 无登录用户上下文），审计可追溯到 owner。允许的 handler 应自行限制家庭集合
   * （如扫描任务只处理查询到的到期家庭）。
   * @throws {@link JobExecutionError} 任务已绑定家庭（JOB_FAMILY_SCOPE_INVALID）、家庭不存在/已删除
   * 或无 owner 成员（JOB_FAMILY_SCOPE_UNAVAILABLE）。
   */
  withSystemFamilyTransaction<T>(familyId: string, work: (tx: Tx) => Promise<T>): Promise<T>;
  /** 超时/取消信号；handler 必须在检查点响应。 */
  readonly signal: AbortSignal;
  /** 上报进度；若任务已被取消则抛 {@link JobCanceledSignal}。 */
  progress(input: JobProgressInput): Promise<void>;
  /** 带 jobId 绑定的日志器。 */
  readonly logger: AppLogger;
}

/** 任务 handler；同一类型只允许注册一个。 */
export type JobHandler = (context: JobHandlerContext) => Promise<JobHandlerResult | void>;

/** 任务进入终态时的结算输入（终态观察者钩子）。 */
export interface JobSettledInput {
  /** 任务 id。 */
  readonly jobId: string;
  /** 任务类型。 */
  readonly jobType: JobType;
  /** 任务所属家庭；系统任务为 null。 */
  readonly familyId: string | null;
  /** 终态（重试（queued）不是终态，不触发）。 */
  readonly status: 'done' | 'dead' | 'canceled';
  /** 失败/死信错误摘要（done/canceled 时缺省）。 */
  readonly error?: JobErrorInfo;
}

/**
 * 任务终态观察者钩子：把「任务终态」收敛到关联领域状态（如 Clay Run 状态机）。
 *
 * @remarks 在同一结算事务内调用；实现必须幂等（重复结算/重试安全），失败会回滚任务结算，
 * 由任务重试重放。用于 G-03：job canceled/dead 必须驱动关联 Run 进入终态并回收中间内容。
 */
export interface JobTerminalHook {
  /**
   * 任务进入终态时调用。
   *
   * @param tx 任务结算事务执行器。
   * @param input 任务 id/类型/家庭/终态与错误摘要。
   */
  onJobSettled(tx: SystemTx, input: JobSettledInput): Promise<void>;
}

/** 入队参数。 */
export interface EnqueueJobInput {
  /** 任务类型。 */
  readonly type: JobType;
  /** 任务 payload；只放 ID 与最小参数，不放文件内容。 */
  readonly payload: Readonly<Record<string, unknown>>;
  /** 所属家庭；系统任务为 null（默认）。 */
  readonly familyId?: string | null;
  /** 优先级；越大越先执行，默认 0。 */
  readonly priority?: number;
  /** 最早执行时间；默认立即。 */
  readonly runAt?: Date;
  /** 最大尝试次数 1–10；默认取配置注册表 `JOB_MAX_ATTEMPTS`。 */
  readonly maxAttempts?: number;
  /** 幂等键；同一家庭下活跃任务唯一。 */
  readonly idempotencyKey?: string;
}

/** 取消结果：排队期直接取消，运行期仅登记取消请求。 */
export interface CancelJobResult {
  readonly action: 'canceled' | 'cancel_requested';
  readonly job: JobDto;
}

/** 失败结算结果。 */
export interface FailJobResult {
  /** 重试排队或进入死信。 */
  readonly outcome: 'retried' | 'dead';
  /** 下次执行时间（retried 时存在）。 */
  readonly retryAt: Date | undefined;
}

/** API 任务 DTO（camelCase，对应 data-and-api §7.14 `Job` schema；共享 jobs schema 落地后替换）。 */
export interface JobDto {
  readonly id: string;
  readonly type: JobType;
  readonly status: JobStatus;
  readonly stage: string | null;
  readonly progress: number;
  readonly message: string | null;
  readonly runId: string | null;
  readonly waitingHuman: boolean;
  readonly runStatus: RunStatus | null;
  readonly waitingReason: RunWaitReason | null;
  readonly result: Record<string, unknown> | null;
  readonly error: JobErrorInfo | null;
  readonly attempts: number;
  readonly maxAttempts: number;
  readonly cancelRequestedAt: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly finishedAt: string | null;
}

/** 任务终态集合（用于 SSE 收尾与取消判定）。 */
export const TERMINAL_JOB_STATUSES: readonly JobStatus[] = ['done', 'dead', 'canceled'];

/**
 * 判断任务是否处于终态。
 *
 * @param status 任务状态。
 * @returns 终态返回 true。
 */
export function isTerminalJobStatus(status: JobStatus): boolean {
  return TERMINAL_JOB_STATUSES.includes(status);
}

/**
 * 从 JSONB 事件数据中安全读取对象。
 *
 * @param value 未知 JSON 值。
 * @returns 普通对象或 undefined。
 */
function asRecord(value: unknown): Record<string, unknown> | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return undefined;
  }
  return value as Record<string, unknown>;
}

/**
 * 把任务详情行映射为 API DTO。
 *
 * @param row 仓储查询返回的详情行。
 * @returns camelCase DTO；时间统一 ISO-8601 UTC。
 */
export function mapJobDetailToDto(row: JobDetailRow): JobDto {
  const progressData = asRecord(row.progress_data);
  const doneData = asRecord(row.done_data);
  const message = typeof progressData?.message === 'string' ? progressData.message : null;
  const doneResult = asRecord(doneData?.result);
  const waitingHuman =
    row.run_status === 'waiting_human' || doneResult?.waitingHuman === true;

  return {
    id: row.id,
    type: row.type,
    status: row.status,
    stage: row.stage,
    progress: row.progress,
    message,
    runId: row.run_id,
    waitingHuman,
    runStatus: row.run_status,
    waitingReason: row.waiting_reason,
    result: doneResult ?? null,
    error: row.last_error,
    attempts: row.attempts,
    maxAttempts: row.max_attempts,
    cancelRequestedAt: row.cancel_requested_at?.toISOString() ?? null,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
    finishedAt: row.finished_at?.toISOString() ?? null,
  };
}
