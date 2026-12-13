/**
 * Profile 与 Skill 契约：按产品能力分册的静态定义。
 *
 * 职责：描述一个 AI 能力在 Harness 中的工具白名单、延迟 Skill、预算、超时与人工闸门声明；
 * Profile/Skill 由领域模块或 Host 注册，AI 不能创建或修改，运行中不改变。
 *
 * 权威文档：`docs/architecture/implementation/model-and-ai.md` §3.3「Profile 与 Skill 清单」；
 * 概念边界见 `docs/architecture/backend/ai-harness.md` §6、§8「生产 AI」。
 *
 * 约束：
 * - Profile/Skill/工具由 Host 注册并在启动时校验；版本随 Run 固定，工具或 Prompt 变更只影响新 Run。
 * - 运行时入口自动激活 Profile，不暴露 Skill 目录；生产基础 Profile 自动激活，可选 Skill 按需加载。
 * - 需要原生 `tool-update` 能力的 Profile/Skill 只能运行在支持该能力的 Provider 上；
 *   回退到不支持的目标时显式失败，不静默裁剪工具集。
 * - 管理端只控制「Profile 内哪些工具启用」，不改 Prompt/Skill 内容。
 *
 * 维护归属：AI Harness 与网关（backend-platform）。
 */
import type { AiCapability, RunWaitReason } from '@guiwei/shared';

import type { GenerationParams } from './call.js';
import type { HarnessHost } from './tool.js';

/**
 * Run 预算与上限；参与 `runs.checkpoint` 持久化，因此用 `null` 表示不设上限而不是 `Infinity`。
 */
export interface RunBudgetLimits {
  /** 单 Run 最大模型调用次数；正整数。 */
  readonly maxModelCalls: number;
  /** 单 Run 最大工具调用次数；正整数。 */
  readonly maxToolCalls: number;
  /** 单 Run 最大估算成本，微单位；`null` 表示不设成本上限（仍记录用量）。 */
  readonly maxCostMicros: number | null;
  /** 单 Run 最大墙钟时长，毫秒；`null` 表示不设时长上限。 */
  readonly maxDurationMs: number | null;
  /** 有界修订次数上限（生产模型生成使用）；正整数。 */
  readonly maxRevisions: number;
  /** 输出 schema 校验失败后的修复重试次数上限；正整数或 0。 */
  readonly maxOutputRepairAttempts: number;
}

/** 运行时能力的保守默认预算：短同步、强降级，失败不阻塞主流程。 */
export const DEFAULT_RUNTIME_BUDGET: RunBudgetLimits = Object.freeze({
  maxModelCalls: 6,
  maxToolCalls: 16,
  maxCostMicros: null,
  maxDurationMs: 60_000,
  maxRevisions: 0,
  maxOutputRepairAttempts: 1,
});

/** 生产能力的默认预算：分钟级长任务，有界修订与更宽的调用上限。 */
export const DEFAULT_PRODUCTION_BUDGET: RunBudgetLimits = Object.freeze({
  maxModelCalls: 24,
  maxToolCalls: 200,
  maxCostMicros: null,
  maxDurationMs: 15 * 60_000,
  maxRevisions: 3,
  maxOutputRepairAttempts: 1,
});

/**
 * 人工闸门声明。
 *
 * @remarks 只声明「需要人决定」与按作用域区分的等待原因；具体决定由上层 service 注入
 * （家庭预览确认、部署级人工审批、抽检）。系统目录模型走部署级人工审批，家庭模型走预览确认。
 */
export interface ProfileGateRequirement {
  /** 按 Run 作用域区分的闸门等待原因；与 `runs.waiting_reason` 同源。 */
  readonly waitReasonByScope: {
    /** 系统作用域（系统目录模型）的等待原因，通常为 `human_approval`。 */
    readonly system: RunWaitReason;
    /** 家庭作用域的等待原因，通常为 `family_preview`。 */
    readonly family: RunWaitReason;
  };
}

/**
 * 延迟 Skill 定义：生产可见的高级工具包。
 *
 * @remarks 加载 Skill 后才把其工具加入可见集合；Skill 加载与版本随 Run 固定。
 */
export interface SkillDefinition {
  /** Skill ID（如 `model.shape-gap`）；全局唯一。 */
  readonly id: string;
  /** Skill 版本；随 Run 固定并参与审计。 */
  readonly version: string;
  /** 仅生产宿主可加载 Skill（运行时入口不暴露 Skill 目录）。 */
  readonly host: HarnessHost;
  /** 中文用途说明；用于管理端与审计，不进入模型 Prompt。 */
  readonly description: string;
  /** 该 Skill 激活的工具名；注册表校验其存在与宿主兼容。 */
  readonly tools: readonly string[];
  /** 是否需要 Provider 原生 `tool-update`；为 `true` 时回退到 MiMo 必须显式失败。 */
  readonly requiresNativeToolUpdate: boolean;
}

/**
 * Profile 定义：一个产品 AI 能力的静态执行契约。
 *
 * @remarks `tools` 是基础工具（随 Profile 激活），`deferredSkills` 是生产可选 Skill；
 * 解析 Run 时按「基础工具 ∪ 已加载 Skill 工具」与管理员工具开关求交集。
 */
export interface ProfileDefinition {
  /** Profile ID（如 `ai.add_item`）；全局唯一。 */
  readonly id: string;
  /** Profile 版本；写入 `runs.profile_version`，运行中不改变。 */
  readonly version: string;
  /** 归属能力 ID；用于计量与成本归因。 */
  readonly capability: AiCapability;
  /** 承载宿主：运行时（API 同步）或生产（Worker 持久）。 */
  readonly host: HarnessHost;
  /** 中文用途说明；用于管理端与审计。 */
  readonly description: string;
  /** 基础工具名白名单；必须已在 ToolRegistry 注册且命名空间与宿主兼容。 */
  readonly tools: readonly string[];
  /** 可加载的延迟 Skill ID；仅生产 Profile 使用。 */
  readonly deferredSkills: readonly string[];
  /** 预算与上限。 */
  readonly budget: RunBudgetLimits;
  /** 工具失败重试次数（按 Profile）；0 表示失败即交还模型修正。 */
  readonly toolRetryAttempts: number;
  /** 单次模型调用超时，毫秒；正整数。 */
  readonly modelTimeoutMs: number;
  /** 人工闸门声明；运行时 Profile 必须为 `null`（用户确认发生在 API 返回之后，不是 Run 内闸门）。 */
  readonly gate: ProfileGateRequirement | null;
  /** 是否需要 Provider 原生 `tool-update`；为 `true` 时回退到 MiMo 显式失败。 */
  readonly requiresNativeToolUpdate: boolean;
}

/**
 * 管理端工具开关：按工具名启用/禁用，只对 Profile 内已声明工具生效；新 Run 生效。
 *
 * @remarks 值 `false` 表示禁用；未出现的工具保持默认启用。未知工具名在解析 Run 时报错，避免开关配置静默失效。
 */
export type ToolSwitchConfig = Readonly<Record<string, boolean>>;

/**
 * Run 创建时冻结的 Profile 快照：版本、工具可见集合与 Skill 集合在 Run 内不可变。
 */
export interface ProfileSnapshot {
  /** Profile 定义（含版本与预算）。 */
  readonly profile: ProfileDefinition;
  /** 已加载的延迟 Skill；运行时 Run 恒为空。 */
  readonly skills: readonly SkillDefinition[];
  /** 已解析的可见工具名集合（已应用管理端开关）。 */
  readonly visibleToolNames: readonly string[];
  /** 是否因 Profile 或 Skill 需要 Provider 原生 `tool-update`。 */
  readonly requiresNativeToolUpdate: boolean;
}

/**
 * 模型调用参数解析结果：Prompt/Schema 版本由上层版本化资源提供，Harness 只透传并记录。
 */
export interface PromptBinding {
  /** Prompt 版本 ID；参与调用版本。 */
  readonly promptVersion: string;
  /** 输出 Schema 版本 ID；参与调用版本。 */
  readonly outputSchemaVersion: string;
  /** 生成参数；参与调用版本。 */
  readonly generationParams: GenerationParams;
}

/**
 * 按 Run 作用域解析人工闸门等待原因。
 *
 * @param gate Profile 声明的人工闸门；`null` 表示无需闸门。
 * @param scopeKind Run 作用域类型。
 * @returns 等待原因；无需闸门时返回 `null`。
 */
export function resolveGateWaitReason(
  gate: ProfileGateRequirement | null,
  scopeKind: 'system' | 'family',
): RunWaitReason | null {
  return gate === null ? null : gate.waitReasonByScope[scopeKind];
}
