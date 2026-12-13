import type {
  AiCapability,
  ModelReviewDecision,
  RunKind,
  RunStatus,
  RunStepType,
  RunWaitReason,
} from '@guiwei/shared';

import type { SystemTx } from '../db/uow.js';

/**
 * AI 运行（Run）基础设施类型。
 *
 * 职责：定义 `runs`/`run_steps` 的行类型与 service 输入输出；供 Worker（生产 Run）与后续
 * AI 能力接口（运行时 Run 摘要、人工闸门）复用。状态与能力枚举唯一来自 `@guiwei/shared`。
 *
 * 权威文档：`docs/architecture/implementation/backend.md` §8.2–§8.3。
 */

/** 运行错误摘要（JSONB）；不进入 Problem+JSON。 */
export interface RunErrorInfo {
  /** 稳定错误标识（任务内部码，如 `WORKER_RESTART`）。 */
  readonly code: string;
  /** 可读消息。 */
  readonly message: string;
  /** 是否可重试（恢复时决定是否标记失败或重入队）。 */
  readonly retryable: boolean;
  /**
   * 脱敏诊断详情（预算上限/已用、失败阶段、调用次数、尝试次数等）。
   *
   * @remarks 不含 Source、Prompt、用户内容或密钥；供失败排查与前端按 limit 区分布语文案。
   */
  readonly details?: Readonly<Record<string, unknown>>;
}

/** Run 作用域：家庭 Run 有 `family_id`；系统库 Run 无家庭（`family_id = NULL`）。 */
export type RunScope = 'family' | 'system';

/** `runs` 表行。 */
export interface RunRow {
  readonly id: string;
  readonly job_id: string | null;
  readonly family_id: string | null;
  /** 作用域；系统库生成 Run 为 `system`，家庭 Run 为 `family`。 */
  readonly scope: RunScope;
  readonly kind: RunKind;
  readonly capability: AiCapability | null;
  readonly profile: string;
  readonly profile_version: number | null;
  readonly call_version: string | null;
  readonly status: RunStatus;
  readonly waiting_reason: RunWaitReason | null;
  readonly input: unknown;
  readonly output: unknown;
  readonly error: RunErrorInfo | null;
  readonly checkpoint: unknown;
  readonly created_at: Date;
  readonly updated_at: Date;
  readonly finished_at: Date | null;
}

/** `run_steps` 表行；只追加。 */
export interface RunStepRow {
  readonly id: string;
  readonly run_id: string;
  readonly seq: number;
  readonly type: RunStepType;
  readonly data: unknown;
  readonly created_at: Date;
}

/** 运行时 Run 创建参数（API 调用 AI 时创建，只写摘要）。 */
export interface CreateRuntimeRunInput {
  /** 家庭 ID；系统能力为 null。 */
  readonly familyId: string | null;
  /** 作用域；缺省按 `family_id` 推导（系统能力为 system）。 */
  readonly scope?: RunScope;
  /** AI 能力；运行时 Run 必填。 */
  readonly capability: AiCapability;
  /** Profile 标识与版本。 */
  readonly profile: string;
  readonly profileVersion?: number;
  /** 调用版本（Provider+模型+Prompt/Schema 组合标识）。 */
  readonly callVersion?: string;
  /** 输入摘要（不含用户内容全文）。 */
  readonly input?: Readonly<Record<string, unknown>>;
}

/** 生产 Run 创建参数（API 入队时与 job 同事务创建）。 */
export interface CreateProductionRunInput {
  /** 关联任务 ID；生产 Run 必填。 */
  readonly jobId: string;
  /** 家庭 ID；系统库生成任务为 null。 */
  readonly familyId: string | null;
  /** 作用域；缺省按 `family_id` 推导（系统库任务显式传 system）。 */
  readonly scope?: RunScope;
  /** AI 能力。 */
  readonly capability: AiCapability;
  /** Profile 标识与版本。 */
  readonly profile: string;
  readonly profileVersion?: number;
  /** 调用版本。 */
  readonly callVersion?: string;
  /** 输入摘要。 */
  readonly input?: Readonly<Record<string, unknown>>;
}

/** 追加运行步骤参数。 */
export interface AppendRunStepInput {
  /** 步骤类型。 */
  readonly type: RunStepType;
  /** 步骤数据（工具调用、模型输出摘要、人工决定等）。 */
  readonly data: Readonly<Record<string, unknown>>;
}

/** 人工闸门等待原因（仅生产 Run 可用）。 */
export type HumanGateReason = RunWaitReason;

/** 请求人工闸门参数。 */
export interface RequestHumanGateInput {
  /** 等待原因；决定前端展示的闸门类型。 */
  readonly reason: HumanGateReason;
  /** 检查点（恢复继续执行所需的上下文）。 */
  readonly checkpoint?: Readonly<Record<string, unknown>>;
  /** 附加在 human 步骤中的数据。 */
  readonly data?: Readonly<Record<string, unknown>>;
}

/** 人工闸门决定。 */
export interface ResolveHumanGateInput {
  /** 审查结论。 */
  readonly decision: ModelReviewDecision;
  /** 是否继续 AI 修订（true 时 Run 回到 running 并需要入队 `model.continue`）。 */
  readonly needsContinue: boolean;
  /** 决定说明/结构化意见。 */
  readonly notes?: string;
}

/** 人工闸门决定后的迁移计划。 */
export interface HumanGateResolution {
  /** 决策后的 Run 状态。 */
  readonly nextStatus: RunStatus;
  /** 是否需要调用方同事务入队 `model.continue` 任务。 */
  readonly requiresContinueJob: boolean;
}

/**
 * Run 终态清理端口：Run 进入终态时在同一事务内收敛其领域内容（工作区等）。
 *
 * @remarks 由组合根按域注入（Clay 工作区）；实现必须幂等（失败收敛路径可能重复调用）。
 * 与 Run 状态迁移同事务，保证「终态」与「中间内容已回收」不会分裂。
 */
export interface RunTerminalCleanupPort {
  /**
   * 收敛一个进入终态的生产 Run。
   *
   * @param tx 与状态迁移相同的事务执行器。
   * @param run 迁移后的 Run 行（状态已是 done/failed/canceled）。
   */
  onRunTerminal(tx: SystemTx, run: RunRow): Promise<void>;
}
