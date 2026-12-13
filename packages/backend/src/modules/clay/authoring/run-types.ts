/**
 * Clay 运行域类型：阶段、预算、工作区、模型回合、工具上下文、检查点与运行结果。
 *
 * 职责：为六阶段运行流程与工具提供共享类型；不包含编译/渲染/评价的领域结果（见 `ports.ts`）。
 * 边界：本文件只有类型、常量与纯函数；不依赖数据库/HTTP/Provider。
 *
 * 权威设计：`docs/architecture/implementation/model-harness.md` §2/§3/§5/§6。
 */
import type { LlmMessage, LlmToolCall, LlmToolDeclaration } from '@guiwei/harness';
import type { ClayGenerateModelRequest, ClayHashHex, ClayIR, ClayVersionVector } from '@guiwei/shared';

import type { AppLogger } from '../../../observability/logger.js';

import type {
  ClayCompileStats,
  ClayCompileSuccess,
  ClayEvaluationConclusion,
  ClayEvaluationEvidence,
  ClayEvaluationPort,
  ClayImageIdentity,
  ClayRenderImage,
  ClayTargetSnapshot,
} from './ports.js';

/** 六阶段（不可跳过、不可重排）。 */
export const CLAY_AUTHORING_STAGES = [
  'authoring',
  'validating',
  'compiling',
  'rendering',
  'reviewing',
  'drafting',
] as const;

/** 阶段类型。 */
export type ClayAuthoringStage = (typeof CLAY_AUTHORING_STAGES)[number];

/** 运行终态扩展。 */
export type ClayRunStage = ClayAuthoringStage | 'done' | 'failed';

/** 运行预算（版本化常量；测试不得放宽生产口径）。 */
export const CLAY_RUN_BUDGET = Object.freeze({
  /** 自动修正轮数：评价不通过并触发下一轮创作修正计 1 轮；初次创作不计。 */
  maxRepairRounds: 4,
  /** 模型调用次数：每次创作或评价调用计 1 次，重试实际发出的调用也计。 */
  maxModelCalls: 1_000,
  /** 执行墙钟：从首次领取到终态，不含等待用户。 */
  maxDurationMs: 1_800_000,
  /**
   * 单次模型调用超时；作者输出预算 384K 时仍按 600s 上限。
   *
   * @remarks 600s 单次上限小于 1800s 执行墙钟，多轮调用仍共享墙钟；不得据此放大 Run 墙钟。
   */
  modelTimeoutMs: 600_000,
});

/** 单 Run 工具账本（工具调用不单独设配额，但全部记账并受墙钟约束）。 */
export interface ClayToolUsage {
  /** 总调用次数（含失败与超时）。 */
  readonly total: number;
  /** 分工具次数。 */
  readonly byTool: Readonly<Record<string, number>>;
}

/** 运行预算账本（随检查点持久化，恢复后继续累计）。 */
export interface ClayBudgetLedger {
  /** 已用自动修正轮数。 */
  readonly repairRounds: number;
  /** 已执行模型调用次数。 */
  readonly modelCalls: number;
  /** 工具用量。 */
  readonly toolUsage: ClayToolUsage;
  /** 累计输入 token。 */
  readonly inputTokens: number;
  /** 累计输出 token。 */
  readonly outputTokens: number;
  /** 累计估算成本（微单位）。 */
  readonly costMicros: number;
  /**
   * 已结算切片的累计执行耗时（毫秒；等待用户不计）。
   *
   * @remarks 当前执行切片不写入该字段；读取预算时再临时加上当前切片。检查点保存时只把
   * 当前切片结算一次并前移切片起点，因此跨阶段/跨检查点不会重复累计同一段墙钟。
   */
  readonly elapsedMs: number;
  /** 首次领取时刻（UTC ISO-8601）；恢复时沿用。 */
  readonly startedAt: string;
}

/** 零账本。 */
export function createEmptyLedger(now: Date): ClayBudgetLedger {
  return {
    repairRounds: 0,
    modelCalls: 0,
    toolUsage: { total: 0, byTool: {} },
    inputTokens: 0,
    outputTokens: 0,
    costMicros: 0,
    elapsedMs: 0,
    startedAt: now.toISOString(),
  };
}

/** 工作区快照（Run 内未确认内容）。 */
export interface ClayWorkspaceSnapshot {
  /** 工作内容版本（每次写入 +1）。 */
  readonly workspaceVersion: number;
  /** 当前 canonical Source（`normalizeSource` 后）；未提交时为空串。 */
  readonly source: string;
  /** Source 哈希（canonical Source 的 SHA-256；空 Source 为空串哈希）。 */
  readonly sourceHash: ClayHashHex;
  /** 已提交 Source 的派生编译结果。 */
  readonly compiled: ClayCompileSuccess | null;
  /** 五视图与渲染版本。 */
  readonly imageIdentity: ClayImageIdentity | null;
  /** 评价证据。 */
  readonly evaluation: ClayEvaluationEvidence | null;
  /** 评价结论（不可用时为 null）。 */
  readonly conclusion: ClayEvaluationConclusion | null;
}

/** 工作区提交结果。 */
export interface ClayWorkspaceSourceResult {
  /** 新工作区版本。 */
  readonly workspaceVersion: number;
  /** 新 Source 哈希。 */
  readonly sourceHash: ClayHashHex;
}

/** 工作区端口：只保存工作内容，不做业务发布。 */
export interface ClayWorkspacePort {
  /** 读取当前工作区。 */
  read(): Promise<ClayWorkspaceSnapshot>;
  /**
   * 完整替换工作 Source（提交前统一 `normalizeSource`，存 canonical 文本与哈希）。
   *
   * @param input source 与期望的当前 sourceHash（空工作区为 SHA-256 空串哈希）。
   * @returns 新版本与哈希；hash 不匹配抛 {@link ClayAuthoringError}。
   */
  submitSource(input: {
    readonly source: string;
    readonly expectedSourceHash: ClayHashHex;
  }): Promise<ClayWorkspaceSourceResult>;
  /**
   * 保存派生编译结果（只允许与当前 Source 身份匹配）。
   *
   * @param input 编译成功结果。
   * @returns 新工作区版本。
   */
  saveCompiled(input: {
    readonly compiled: ClayCompileSuccess;
    readonly expectedSourceHash: ClayHashHex;
  }): Promise<number>;
  /**
   * 保存五视图身份（只允许与当前 IR 身份匹配）。
   *
   * @param input IR 哈希与图像身份。
   * @returns 新工作区版本。
   */
  saveImageIdentity(input: {
    readonly irHash: ClayHashHex;
    readonly imageIdentity: ClayImageIdentity;
  }): Promise<number>;
  /**
   * 保存评价证据（只允许与当前内容/图片身份匹配）。
   *
   * @param input 评价证据。
   * @returns 新工作区版本。
   */
  saveEvaluation(input: {
    readonly evidence: ClayEvaluationEvidence;
    readonly conclusion: ClayEvaluationConclusion | null;
  }): Promise<number>;
  /** 清理工作内容（幂等；终态调用）。 */
  clear(): Promise<void>;
}

/** 模型回合请求。 */
export interface ClayModelTurnRequest {
  /** 已装配会话（system + user + 之前回合）。 */
  readonly transcript: readonly LlmMessage[];
  /** 当前轮次（1 起）。 */
  readonly round: number;
  /**
   * 本轮思考策略：`plan` 为 Run 的首次作者调用（尚无工具结果），`tool` 为收到工具结果后的调用。
   *
   * @remarks 由运行流程按调用顺序判定，而不是由模型端口自计数：恢复运行时 transcript 会重建，
   * 工具结果不在其中，但 `plan` 只允许出现在整个 Run 的第一次作者调用。作者全流程固定 `max`，
   * `phase` 只用于审计与错误证据（`planReasoningEffort`/`toolReasoningEffort` 默认都是 `max`）。
   */
  readonly phase: 'plan' | 'tool';
  /** 模型可见工具声明（固定 5 个）。 */
  readonly tools: readonly LlmToolDeclaration[];
  /** 取消信号。 */
  readonly signal?: AbortSignal;
}

/** 模型回合输出。 */
export interface ClayModelTurn {
  /** 助手文本（可为空）。 */
  readonly text: string;
  /** 提议的工具调用（全部串行执行）。 */
  readonly toolCalls: readonly LlmToolCall[];
  /**
   * 思考模式的思维链原文；写回 assistant 消息，供下一轮带 tools 的请求原样回传。
   *
   * @remarks 不进日志、用量或持久化证据；Provider 未开启思考模式时省略。
   */
  readonly reasoningContent?: string;
  /** 该次调用用量（缺省按 0 记录，不猜测）。 */
  readonly usage?: {
    readonly inputTokens: number;
    readonly outputTokens: number;
    readonly costMicros: number;
  };
}

/** 模型回合端口：一次调用只返回文本与工具提议，不执行工具。 */
export interface ClayAuthorModelPort {
  /**
   * 执行一次模型回合。
   *
   * @param request 会话、轮次与工具声明。
   * @returns 文本与工具调用；失败抛 {@link ClayAuthoringError}。
   */
  turn(request: ClayModelTurnRequest): Promise<ClayModelTurn>;
}

/** 已执行工具结果（进入会话与审计）。 */
export interface ClayToolExecutionRecord {
  /** 工具名。 */
  readonly toolName: string;
  /** 调用 id。 */
  readonly callId: string;
  /** 是否成功。 */
  readonly ok: boolean;
  /** 模型可见 content（已裁剪）。 */
  readonly content: string;
  /** canonical value（成功时）。 */
  readonly value?: unknown;
  /** 失败码（失败时）。 */
  readonly errorCode?: string;
  /** 是否可重试。 */
  readonly retryable?: boolean;
  /** 耗时（毫秒）。 */
  readonly durationMs: number;
}

/** 已执行工具调用输入。 */
export interface ClayToolCall {
  /** 工具名。 */
  readonly name: string;
  /** 参数 JSON 文本。 */
  readonly argumentsJson: string;
  /** 调用 id。 */
  readonly id: string;
}

/** 工具执行上下文。 */
export interface ClayToolContext {
  /** 生产 Run id。 */
  readonly runId: string;
  /** 调用 id。 */
  readonly callId: string;
  /** 取消信号。 */
  readonly signal?: AbortSignal;
  /** 当前轮次。 */
  readonly round: number;
  /** 渲染等待上限（仅 clay.render；最终五视图 120s，作者自检缺省 30s）。 */
  readonly deadlineMs?: number;
}

/** 运行检查点（持久化到 `runs.checkpoint`；恢复所需最小状态）。 */
export interface ClayRunCheckpoint {
  /** 已通过的最高阶段；`done`/`failed` 为终态。 */
  readonly stage: ClayRunStage;
  /** 工作区版本。 */
  readonly workspaceVersion: number;
  /** Source 身份。 */
  readonly sourceHash: ClayHashHex;
  /** IR 身份（未编译时为 null）。 */
  readonly irHash: ClayHashHex | null;
  /** 目标快照哈希。 */
  readonly targetSnapshotHash: string;
  /** 输入哈希（冻结请求）。 */
  readonly inputHash: string;
  /** 版本向量（已编译时）。 */
  readonly versions: ClayVersionVector | null;
  /** 原型测量（已编译时）。 */
  readonly measurement: ClayCompileStats | null;
  /** 五视图身份（已渲染时）。 */
  readonly imageIdentity: ClayImageIdentity | null;
  /** 评价证据（已评价时）。 */
  readonly evaluation: ClayEvaluationEvidence | null;
  /** 预算账本。 */
  readonly ledger: ClayBudgetLedger;
  /** 当前轮次与阶段摘要（不保存完整对话）。 */
  readonly round: number;
  /** 会话摘要（system/user 固定提示的哈希 + 最近工具结果引用，不保存完整对话）。 */
  readonly sessionSummary: {
    readonly promptVersion: string;
    readonly systemPromptHash: string;
    readonly userPromptHash: string;
    readonly toolResultCount: number;
    readonly lastFeedbackHash: string | null;
  };
  /** 工作区快照（恢复时复用；不包含模型会话全文）。 */
  readonly workspace: ClayWorkspaceSnapshot;
}

/** 运行选项。 */
export interface ClayAuthoringOptions {
  /** 模型回合端口。 */
  readonly model: ClayAuthorModelPort;
  /** 评价端口。 */
  readonly evaluator: ClayEvaluationPort;
  /** 工作区端口；缺省创建内存工作区。 */
  readonly workspace?: ClayWorkspacePort;
  /**
   * 检查点回调（每阶段结束调用；由 Host 持久化）。
   *
   * 允许返回 Promise：Host 必须确保检查点与工作区镜像在同一事务内落库后，
   * Harness 才继续推进下一阶段，避免阶段领先于持久化内容。
   */
  readonly onCheckpoint?: (checkpoint: ClayRunCheckpoint) => void | Promise<void>;
  /** 取消信号。 */
  readonly signal?: AbortSignal;
  /** 生产 Run id。 */
  readonly runId: string;
  /** 时钟（测试注入固定时钟）。 */
  readonly clock?: () => Date;
  /** 结构化日志（阶段/tool/模型耗时；不记录 Prompt、源码或图片）。 */
  readonly logger?: AppLogger;
  /** 恢复时的检查点；提供时恢复工作区并复用已通过阶段。 */
  readonly checkpoint?: ClayRunCheckpoint;
  /**
   * 预算收紧（只能小于等于 {@link CLAY_RUN_BUDGET}；运行期校验上限）。
   *
   * @remarks 使用 `number` 而不是常量字面量类型，允许调用方用运行期变量传预算；
   * 越界/非整数由 `resolveBudget` 拒绝，不能借此放宽生产口径。
   */
  readonly budget?: Partial<{
    readonly maxRepairRounds: number;
    readonly maxModelCalls: number;
    readonly maxDurationMs: number;
  }>;
  /** 等待用户/恢复时的时间不计入墙钟；当前切片开始时刻（毫秒），缺省为 now。 */
  readonly sliceStartedAtMs?: number;
}

/** 运行输入（已解析的请求 + 目标快照 + 评价输入）。 */
export interface ClayAuthoringInput {
  /** 模型的 entryId（create 模式为已创建的模型 id）。 */
  readonly entryId: string;
  /** 生成请求（名称/分类/描述/参考照片）。 */
  readonly request: ClayGenerateModelRequest;
  /** 目标快照（评价隔离输入）。 */
  readonly target: ClayTargetSnapshot;
  /** 编译主色。 */
  readonly color: string;
  /** 目标尺寸 cm。 */
  readonly dimsCm: readonly [number, number, number];
  /** 确定性 seed。 */
  readonly seed: number;
  /** 模式：新建或继续/修订（决定草稿端口写入方式）。 */
  readonly mode: 'create' | 'revise';
  /** 继续/修订的模型 id。 */
  readonly modelId?: string;
  /** 继续/修订的基线 revision。 */
  readonly baseRevision?: number;
  /** 用户补充要求/评价反馈（仅作为数据，不进入系统提示）。 */
  readonly feedback?: string;
  /** 草稿修订摘要。 */
  readonly summary?: string;
  /** 输入哈希（冻结请求）。 */
  readonly inputHash: string;
}

/** 运行成功结果。 */
export interface ClayAuthoringSuccess {
  /** 结果类别。 */
  readonly status: 'ready_for_confirmation';
  /** 模型 id。 */
  readonly modelId: string;
  /** 候选 revision。 */
  readonly revision: number;
  /** 最终 Source。 */
  readonly source: string;
  /** 规范化 IR。 */
  readonly ir: ClayIR;
  /** 源码哈希。 */
  readonly sourceHash: ClayHashHex;
  /** IR 哈希。 */
  readonly irHash: ClayHashHex;
  /** 统计。 */
  readonly stats: ClayCompileStats;
  /** 版本向量。 */
  readonly versions: ClayVersionVector;
  /** 五视图图片。 */
  readonly images: readonly ClayRenderImage[];
  /** 五视图身份。 */
  readonly imageIdentity: ClayImageIdentity;
  /** 评价证据（status=ok）。 */
  readonly evaluation: ClayEvaluationEvidence;
  /** 评价结论（服务端决定/唯一分数/九维 details/关键缺陷）。 */
  readonly conclusion: ClayEvaluationConclusion;
  /** 工具用量。 */
  readonly toolUsage: ClayToolUsage;
  /** 模型调用次数。 */
  readonly modelCalls: number;
  /** 修正轮次。 */
  readonly repairRounds: number;
  /** 最终检查点。 */
  readonly checkpoint: ClayRunCheckpoint;
}

/** 评价阻断结果（等待用户补充/检查重试，不清理工作内容）。 */
export interface ClayAuthoringWaiting {
  /** 结果类别：待修改或检查未完成。 */
  readonly status: 'needs_revision' | 'check_incomplete';
  /** 工作区状态（与设计一致）。 */
  readonly workspaceStatus: 'needs_revision' | 'check_incomplete';
  /** 模型 id。 */
  readonly modelId: string;
  /** Source 身份（工作内容保留）。 */
  readonly sourceHash: ClayHashHex;
  /** IR 身份（工作内容保留）。 */
  readonly irHash: ClayHashHex;
  /** 五视图身份。 */
  readonly imageIdentity: ClayImageIdentity;
  /** 评价证据（不可用或未通过，保留供审计）。 */
  readonly evaluation: ClayEvaluationEvidence;
  /** 评价结论（不可用时为 null）。 */
  readonly conclusion: ClayEvaluationConclusion | null;
  /** 可定位问题。 */
  readonly issues: readonly string[];
  /** 检查重试次数。 */
  readonly attempt: number;
  /** 工具用量。 */
  readonly toolUsage: ClayToolUsage;
  /** 模型调用次数。 */
  readonly modelCalls: number;
  /** 修正轮次。 */
  readonly repairRounds: number;
  /** 最终检查点。 */
  readonly checkpoint: ClayRunCheckpoint;
}

/** 运行失败结果（终态；工作内容已清理）。 */
export interface ClayAuthoringFailure {
  /** 结果类别。 */
  readonly status: 'failed' | 'canceled';
  /** 失败阶段。 */
  readonly stage: ClayRunStage;
  /** 稳定错误码（共享错误码或 Clay 领域码）。 */
  readonly code: string;
  /** 中文可读消息。 */
  readonly message: string;
  /** 是否可重试。 */
  readonly retryable: boolean;
  /** 是否因取消终止。 */
  readonly canceled: boolean;
  /** 附加详情（不含 Source 正文）。 */
  readonly details: Readonly<Record<string, unknown>>;
  /** 工具用量。 */
  readonly toolUsage: ClayToolUsage;
  /** 模型调用次数。 */
  readonly modelCalls: number;
  /** 修正轮次。 */
  readonly repairRounds: number;
  /** 最终检查点（stage=failed）。 */
  readonly checkpoint: ClayRunCheckpoint;
}

/** 运行结果。 */
export type ClayAuthoringResult = ClayAuthoringSuccess | ClayAuthoringWaiting | ClayAuthoringFailure;
