/**
 * Run 生命周期契约：状态、步骤、检查点、人工闸门与执行结果。
 *
 * 职责：定义运行时 Run（API 内存执行、只写摘要）与生产 Run（Worker 持久、检查点 + `run_steps` + 人工闸门）
 * 共用的状态与数据结构，供 Harness 内核与 Host 实现（存储/接口层）对齐。
 *
 * 权威文档：`docs/architecture/implementation/model-and-ai.md` §3.5「Run 生命周期」、§4.2「阶段、产物与检查点」、
 * §8.5「闸门决定 API 与 Run 恢复」；概念边界见 `docs/architecture/backend/ai-harness.md` §9「Run、Job 与会话」。
 *
 * 约束：
 * - 执行状态只由 `runs`/`run_steps` 表达，发布状态只在 `catalog_entries.status`；本契约不引入第三套状态机。
 * - runtime Run 不写 `run_steps`、不进入 `queued`/`waiting_human`，只写一行 `runs` 摘要；
 *   production Run 允许 `queued → canceled`（排队期取消，不写步骤）。
 * - 检查点只保存恢复所需的最小状态：会话消息、预算用量与业务阶段数据；不保存 Provider 原始响应与照片字节。
 *
 * 维护归属：AI Harness 与网关（backend-platform）。
 */
import type {
  AiCapability,
  ModelReviewDecision,
  RunKind,
  RunStatus,
  RunStepType,
  RunWaitReason,
} from '@guiwei/shared';

import type { LlmMessage } from './call.js';
import type { JsonSchema, JsonValue } from '../schema/json-schema.js';
import type { ArtifactRef, RunScope } from './tool.js';
import type { PromptBinding, RunBudgetLimits, ToolSwitchConfig } from './profile.js';
import type { RunFailure } from './failure.js';

/** Run 用量累计；随检查点持久化，恢复后继续累加，避免重复计费。 */
export interface RunUsage {
  /** 已执行的模型调用次数。 */
  readonly modelCalls: number;
  /** 已执行的工具调用次数（逻辑调用数，不含工具内部重试）。 */
  readonly toolCalls: number;
  /** 累计输入 token。 */
  readonly inputTokens: number;
  /** 累计输出 token。 */
  readonly outputTokens: number;
  /** 累计图片数。 */
  readonly imageCount: number;
  /** 累计估算成本，微单位。 */
  readonly costMicros: number;
}

/** 零用量常量；Run 开始与恢复时作为基准。 */
export const EMPTY_RUN_USAGE: RunUsage = Object.freeze({
  modelCalls: 0,
  toolCalls: 0,
  inputTokens: 0,
  outputTokens: 0,
  imageCount: 0,
  costMicros: 0,
});

/** Run 创建记录；由 Host 的存储适配器落 `runs`。 */
export interface RunRecordInput {
  /** Run ID；由 Host 的 ID 生成器提供，保证全局唯一。 */
  readonly runId: string;
  /** Run 类型：运行时或生产。 */
  readonly kind: RunKind;
  /** 初始状态：运行时为 `running`，生产为 `queued`。 */
  readonly status: RunStatus;
  /** 归属能力 ID；写入 `runs.capability`。 */
  readonly capability: AiCapability;
  /** Profile ID。 */
  readonly profileId: string;
  /** Profile 版本；随 Run 固定。 */
  readonly profileVersion: string;
  /** Run 输入摘要（字段名/ID 计数等），不得包含照片字节或正文。 */
  readonly inputSummary: JsonValue;
  /** 创建时刻（UTC）。 */
  readonly createdAt: Date;
}

/** Run 状态更新补丁；Host 只更新出现的字段。 */
export interface RunRecordPatch {
  /** 新状态。 */
  readonly status: RunStatus;
  /** 结束时刻（UTC）；终态必须提供。 */
  readonly finishedAt?: Date;
  /** 输出摘要；运行时 Run 只写字段名/置信度等摘要，不写正文。 */
  readonly outputSummary?: JsonValue;
  /** 累计用量。 */
  readonly usage?: RunUsage;
  /** 结构化失败；终态为 `failed` 时提供。 */
  readonly failure?: RunFailure;
  /** 最终所用调用版本；用于审计与成本归因。 */
  readonly callVersion?: string;
  /** 是否使用过回退 Provider。 */
  readonly fallbackUsed?: boolean;
}

/** Run 状态快照；Harness 恢复执行前读取，判断是否允许续跑/取消。 */
export interface RunStatusSnapshot {
  /** Run ID。 */
  readonly runId: string;
  /** Run 类型。 */
  readonly kind: RunKind;
  /** 当前状态。 */
  readonly status: RunStatus;
  /** 归属能力 ID。 */
  readonly capability: AiCapability;
}

/** `run_steps` 记录；仅生产 Run 写入，用于排查与简单回放。 */
export interface RunStepRecord {
  /** 所属 Run ID。 */
  readonly runId: string;
  /** Run 内单调递增序号（从 0 开始）。 */
  readonly seq: number;
  /** 步骤类型：模型/工具/人工/阶段。 */
  readonly type: RunStepType;
  /** 步骤名（如模型调用、工具名、`awaiting_gate`）；不含正文。 */
  readonly name: string;
  /** 步骤状态。 */
  readonly status: 'ok' | 'error' | 'canceled' | 'waiting';
  /** 开始时刻（UTC）。 */
  readonly startedAt: Date;
  /** 结束时刻（UTC）；等待人工的步骤可省略。 */
  readonly finishedAt?: Date;
  /** 机器可读摘要（callVersion、token、耗时、artifactId、参数摘要）；不记录敏感全文。 */
  readonly data: JsonValue;
}

/**
 * 人工闸门状态；生产 Run 进入 `waiting_human` 时写入检查点。
 *
 * @remarks `decisionId` 由上层 service 在决定事务中写入，作为 `model.continue` 幂等键的一部分；
 * Harness 只保存与回传，不自行决定。
 */
export interface HumanGateState {
  /** 等待原因；写入 `runs.waiting_reason`。 */
  readonly waitReason: RunWaitReason;
  /** 进入闸门时刻（UTC ISO-8601 字符串）。 */
  readonly requestedAt: string;
  /** 决定 ID；未决定为 `null`。 */
  readonly decisionId: string | null;
}

/** 人工闸门决定；由上层 service 校验权限与状态后注入 Harness。 */
export interface HumanGateDecision {
  /** 决定：通过 / 拒绝 / 要求修订。 */
  readonly decision: ModelReviewDecision;
  /** 决定 ID；幂等键的一部分。 */
  readonly decisionId: string;
  /** 结构化意见摘要；允许进入模型上下文，不得包含密钥。 */
  readonly notes?: string;
  /** 决定人标识（家庭成员或 operator）；写审计，不进入模型 Prompt。 */
  readonly actorId?: string;
  /** 结构化问题列表；要求修订时回填模型上下文。 */
  readonly issues?: JsonValue;
}

/** 生产 Run 冻结的恢复规格；检查点内保存，恢复时不重读请求对象。 */
export interface RunSpec {
  /** 归属能力 ID。 */
  readonly capability: AiCapability;
  /** Profile ID。 */
  readonly profileId: string;
  /** Profile 版本。 */
  readonly profileVersion: string;
  /** Prompt/Schema 版本与生成参数。 */
  readonly promptBinding: PromptBinding;
  /** 输出 schema；`null` 表示纯文本输出。 */
  readonly outputSchema: JsonSchema | null;
  /** 管理端工具开关快照；Run 内不变。 */
  readonly toolSwitches: ToolSwitchConfig;
  /** 加载的 Skill ID 列表；运行时 Run 恒为空。 */
  readonly skillIds: readonly string[];
  /** Run 作用域。 */
  readonly scope: RunScope;
  /** Run 预算上限。 */
  readonly budget: RunBudgetLimits;
}

/** Harness 引擎恢复所需状态。 */
export interface EngineCheckpointState {
  /** 恢复规格。 */
  readonly spec: RunSpec;
  /** 会话消息（每模型独立上下文；跨模型只交接摘要/产物）。 */
  readonly transcript: readonly LlmMessage[];
  /** 累计完成的模型回合数；恢复从下一回合继续。 */
  readonly turnIndex: number;
  /** 累计用量。 */
  readonly usage: RunUsage;
  /** 已产生的工具产物引用；用于审计与分页读取。 */
  readonly artifactRefs: readonly ArtifactRef[];
  /** 已通过输出 schema 校验的 canonical 输出；未完成为 `null`。 */
  readonly output: JsonValue | null;
  /** 纯文本输出；`outputSchema` 为空时使用。 */
  readonly outputText: string | null;
  /** 有界修订已使用次数。 */
  readonly revisionCount: number;
  /** 已使用的输出修复重试次数。 */
  readonly repairCount: number;
  /** 已加载 Skill ID 列表；恢复时按同一快照解析。 */
  readonly loadedSkillIds: readonly string[];
  /** 已确定的调用版本；未发生模型调用为 `null`。 */
  readonly callVersion: string | null;
  /** 是否已使用过回退 Provider。 */
  readonly fallbackUsed: boolean;
  /** `run_steps` 序号游标；恢复后追加步骤从此继续。 */
  readonly stepSeq: number;
}

/**
 * 业务阶段检查点：与实现级设计 §4.2 的最小结构对齐。
 *
 * @remarks Harness 不解释这些字段；模型生产管线在阶段之间更新并写回，恢复时按 `stage` 跳过已通过阶段。
 */
export interface StageCheckpointData {
  /** 当前业务阶段（如 `authoring`/`rendering`/`awaiting_preview`）；由上层阶段机维护。 */
  readonly stage: string;
  /** 当前草稿 revision ID；无草稿为 `null`。 */
  readonly draftRevision: string | null;
  /** 草稿内容哈希；无草稿为 `null`。 */
  readonly contentHash: string | null;
  /** 校验结果摘要；未校验为 `null`。 */
  readonly validation: JsonValue | null;
  /** 编译统计；未编译为 `null`。 */
  readonly compile: { readonly hash: string; readonly triangles: number; readonly nodes: number } | null;
  /** 派生渲染结果；未渲染为 `null`。 */
  readonly renders: { readonly viewSetVersion: string; readonly fileIds: readonly string[] } | null;
  /** AI 审查记录 ID；未审查为 `null`。 */
  readonly reviewId: string | null;
}

/** 生产 Run 检查点；落 `runs.checkpoint`。 */
export interface RunCheckpoint {
  /** Run ID。 */
  readonly runId: string;
  /** Harness 引擎恢复状态。 */
  readonly engine: EngineCheckpointState;
  /** 业务阶段数据；由上层阶段机维护。 */
  readonly stage: StageCheckpointData;
  /** 人工闸门状态；未进入闸门为 `null`。 */
  readonly gate: HumanGateState | null;
  /** 保存时刻（UTC ISO-8601 字符串）。 */
  readonly savedAt: string;
}

/** 运行时 Run 结果；Host 据此映射 API 响应与 `runs` 摘要。 */
export interface RuntimeRunResult {
  /** Run ID。 */
  readonly runId: string;
  /** 终态：完成 / 失败 / 取消（运行时 Run 不进入 queued/waiting_human）。 */
  readonly status: 'done' | 'failed' | 'canceled';
  /** canonical 输出；失败或取消为 `null`。 */
  readonly output: JsonValue | null;
  /** 纯文本输出；失败或取消为 `null`。 */
  readonly outputText: string | null;
  /** 结构化失败；成功为 `null`。 */
  readonly failure: RunFailure | null;
  /** 累计用量。 */
  readonly usage: RunUsage;
  /** 最终调用版本字符串；无模型调用为 `null`。 */
  readonly callVersion: string | null;
  /** 是否使用过回退 Provider。 */
  readonly fallbackUsed: boolean;
  /** 结束时刻（UTC）。 */
  readonly finishedAt: Date;
}

/** 生产 Run 单次执行结果；Worker handler 据此决定 job 终态与后续入队。 */
export interface ProductionRunResult {
  /** Run ID。 */
  readonly runId: string;
  /** 当前 Run 状态；`running` 表示执行切片耗尽（崩溃恢复语义），调用方可再次续跑。 */
  readonly status: RunStatus;
  /** 是否停在人工闸门（`status='waiting_human'`）。 */
  readonly waitingHuman: boolean;
  /** 人工闸门状态；未进入闸门为 `null`。 */
  readonly gate: HumanGateState | null;
  /** canonical 输出；未完成/失败为 `null`。 */
  readonly output: JsonValue | null;
  /** 纯文本输出；未完成/失败为 `null`。 */
  readonly outputText: string | null;
  /** 结构化失败；成功或等待人工为 `null`。 */
  readonly failure: RunFailure | null;
  /** 累计用量。 */
  readonly usage: RunUsage;
  /** 最终调用版本字符串；无模型调用为 `null`。 */
  readonly callVersion: string | null;
  /** 是否使用过回退 Provider。 */
  readonly fallbackUsed: boolean;
  /** 当前检查点；始终返回，便于上层持久化与排查。 */
  readonly checkpoint: RunCheckpoint;
}
