/**
 * AI Profile 与 Skill 共享注册表：产品能力 → 工具白名单、宿主、人工闸门与延迟 Skill。
 *
 * 职责：把 model-and-ai §3.3 的 Profile/Skill 清单固化为机器可读注册表，
 * 供 Harness 注册表校验、API/Worker 路由、管理台工具开关与审计共同消费；AI 不能创建或修改。
 *
 * 权威文档：`docs/architecture/implementation/model-and-ai.md` §3.3（Profile 与 Skill 清单）、
 * `docs/architecture/backend/ai-harness.md` §6（Profile 与 Skill：§6.1 Profile、§6.2 激活、§6.3 归属与版本）。
 *
 * 约束：
 * - 运行时入口自动激活 Profile，不暴露 Skill 目录；生产基础 Profile 自动激活，延迟 Skill 按需加载；
 * - Profile/Skill 版本随 Run 固定；注册表只描述静态契约，不含工具实现；
 * - 需要原生 `tool-update` 的 Skill/Profile 只能运行在支持的 Provider 上，回退时显式失败（不裁剪工具集）；
 * - 工具名必须存在于 `AI_TOOL_REGISTRY`，新增/改名先改权威文档。
 */
import { z } from 'zod';

import '../zod-config.js';

import type { AiCapability, RunWaitReason } from '../enums.js';
import { AI_TOOL_REGISTRY, isToolNamespaceAllowed, type AiToolName } from './tools.js';

/** Profile/Skill 的阶段；`p1` 表示首版不开放 Web 入口的边界能力。 */
export const AI_KERNEL_PHASES = ['p0', 'p1'] as const;
/** {@link AI_KERNEL_PHASES} 的 TypeScript 类型。 */
export type AiKernelPhase = (typeof AI_KERNEL_PHASES)[number];

/** 全部 Profile ID（与 ai-harness §6.1 / model-and-ai §3.3 一致）。 */
export const AI_PROFILE_IDS = [
  'ai.add_item',
  'ai.complete_item',
  'ai.find_fast',
  'ai.storage_advice',
  'ai.model_author',
  'ai.model_review',
  'ai.model_batch',
  'ai.system_memory',
] as const;
/** {@link AI_PROFILE_IDS} 的 TypeScript 类型。 */
export type AiProfileId = (typeof AI_PROFILE_IDS)[number];
/** Profile ID 的 Zod 枚举。 */
export const AiProfileIdSchema = z.enum(AI_PROFILE_IDS);

/** 全部延迟 Skill ID（model-and-ai §3.3；`model.batch`/`model.sampling` 为 P1）。 */
export const AI_SKILL_IDS = ['model.shape-gap', 'model.batch', 'model.sampling'] as const;
/** {@link AI_SKILL_IDS} 的 TypeScript 类型。 */
export type AiSkillId = (typeof AI_SKILL_IDS)[number];
/** Skill ID 的 Zod 枚举。 */
export const AiSkillIdSchema = z.enum(AI_SKILL_IDS);

/** 人工闸门声明：按 Run 作用域区分等待原因（与 `runs.waiting_reason` 同源）。 */
export interface AiGateRequirement {
  /** 系统作用域（系统目录模型）的等待原因。 */
  readonly system: RunWaitReason;
  /** 家庭作用域的等待原因。 */
  readonly family: RunWaitReason;
}

/** Profile 静态定义：能力、宿主、基础工具、延迟 Skill、闸门与阶段。 */
export interface AiProfileDefinition {
  /** Profile ID（全局唯一）。 */
  readonly id: AiProfileId;
  /** 归属能力 ID（用于计量与成本归因）。 */
  readonly capability: AiCapability;
  /** 承载宿主：`runtime` = API 同步；`production` = Worker 持久。 */
  readonly host: 'runtime' | 'production';
  /** 首版阶段。 */
  readonly phase: AiKernelPhase;
  /** 中文用途说明（管理端/审计，不进入模型 Prompt）。 */
  readonly summary: string;
  /** 基础工具白名单（随 Profile 激活）。 */
  readonly tools: readonly AiToolName[];
  /** 可加载的延迟 Skill ID；运行时 Profile 为空。 */
  readonly deferredSkills: readonly AiSkillId[];
  /** 人工闸门；无闸门为 `null`。 */
  readonly gate: AiGateRequirement | null;
}

/** Skill 静态定义：仅生产可加载的高级工具包。 */
export interface AiSkillDefinition {
  /** Skill ID（全局唯一）。 */
  readonly id: AiSkillId;
  /** 首版阶段。 */
  readonly phase: AiKernelPhase;
  /** 中文用途说明。 */
  readonly summary: string;
  /** 激活的工具名（必须存在于工具注册表）。 */
  readonly tools: readonly AiToolName[];
  /** 是否需要 Provider 原生 `tool-update`（回退到不支持目标时显式失败）。 */
  readonly requiresNativeToolUpdate: boolean;
}

/** Profile 注册表。 */
export const AI_PROFILE_REGISTRY: Readonly<Record<AiProfileId, AiProfileDefinition>> = {
  'ai.add_item': {
    id: 'ai.add_item',
    capability: 'add_item',
    host: 'runtime',
    phase: 'p0',
    summary: 'AI 添加物品：照片 + 家庭候选 → 完整草稿字段与推荐位置/收纳盒/模型，用户确认后确定性保存。',
    tools: [
      'family.lexicon',
      'catalog.candidates',
      'location.candidates',
      'container.candidates',
      'model.candidates',
      'web.search',
    ],
    deferredSkills: [],
    gate: null,
  },
  'ai.complete_item': {
    id: 'ai.complete_item',
    capability: 'complete_item',
    host: 'runtime',
    phase: 'p0',
    summary: 'AI 补全物品：只对空缺字段给建议/默认值，不覆盖用户已填内容。',
    tools: ['item.read', 'catalog.candidates', 'web.search'],
    deferredSkills: [],
    gate: null,
  },
  'ai.find_fast': {
    id: 'ai.find_fast',
    capability: 'find.parse',
    host: 'runtime',
    phase: 'p0',
    summary: '快速找物：规则优先，必要时基于家庭快照解析过滤/关键词；不联网。',
    tools: ['family.snapshot.read', 'search.execute'],
    deferredSkills: [],
    gate: null,
  },
  'ai.storage_advice': {
    id: 'ai.storage_advice',
    capability: 'storage_advice',
    host: 'production',
    phase: 'p0',
    summary: 'AI 收纳建议：有界只读多步，输出文字建议；不执行动作、不联网。',
    tools: ['storage.snapshot.read', 'inventory.read', 'capacity.read', 'location.read'],
    deferredSkills: [],
    gate: null,
  },
  'ai.model_author': {
    id: 'ai.model_author',
    capability: 'model.author',
    host: 'production',
    phase: 'p0',
    summary: '模型文档生成/编辑：参考与规格 → 草稿/补丁 → 校验/编译/渲染/审查闭环。',
    tools: [
      'shape.lookup',
      'model.validate',
      'model.compile',
      'model.render4',
      'model.diff',
      'model.createDraft',
      'model.patchDraft',
      'web.search',
    ],
    deferredSkills: ['model.shape-gap', 'model.batch'],
    gate: { system: 'human_approval', family: 'family_preview' },
  },
  'ai.model_review': {
    id: 'ai.model_review',
    capability: 'model.review',
    host: 'production',
    phase: 'p0',
    summary: 'AI 视觉审查：参考图 + 4 视角 + rubric → 评分/问题，只写审查证据，不批准发布。',
    tools: ['model.render4', 'rubric.read', 'review.record'],
    deferredSkills: ['model.sampling'],
    gate: null,
  },
  'ai.model_batch': {
    id: 'ai.model_batch',
    capability: 'model.author',
    host: 'production',
    phase: 'p1',
    summary: '系统目录批量生产（P1）：目标清单驱动 author 闭环，进入人工审批队列。',
    tools: [
      'coverage.query',
      'shape.lookup',
      'model.createDraft',
      'model.validate',
      'model.compile',
      'model.render4',
      'model.diff',
    ],
    deferredSkills: ['model.batch'],
    gate: { system: 'human_approval', family: 'family_preview' },
  },
  'ai.system_memory': {
    id: 'ai.system_memory',
    capability: 'system.memory',
    host: 'production',
    phase: 'p0',
    summary: '系统记忆：读取系统公共经验并生成结构化记忆；AI 自动写，管理端可改；绝不写家庭数据。',
    tools: ['memory.read', 'memory.write', 'coverage.query'],
    deferredSkills: [],
    gate: null,
  },
};

/** Skill 注册表。 */
export const AI_SKILL_REGISTRY: Readonly<Record<AiSkillId, AiSkillDefinition>> = {
  'model.shape-gap': {
    id: 'model.shape-gap',
    phase: 'p0',
    summary: '基础形状缺口建议：AI 只提交缺口候选，由人工扩展形状库，不创建/修改基础形状。',
    tools: ['shape.gap.report'],
    requiresNativeToolUpdate: true,
  },
  'model.batch': {
    id: 'model.batch',
    phase: 'p1',
    summary: '系统目录批量生产（P1）：按目标清单批量产出候选。',
    tools: ['coverage.query'],
    requiresNativeToolUpdate: false,
  },
  'model.sampling': {
    id: 'model.sampling',
    phase: 'p1',
    summary: '发布后抽检策略（P1）：对已发布 revision 生成抽检证据，不自动发布或回滚。',
    tools: ['review.record'],
    requiresNativeToolUpdate: false,
  },
};

/** 运行时宿主可见的 Profile ID（API 入口路由快速校验）。 */
export const AI_RUNTIME_PROFILE_IDS: readonly AiProfileId[] = AI_PROFILE_IDS.filter(
  (id) => AI_PROFILE_REGISTRY[id].host === 'runtime',
);

/**
 * 解析 Profile 的可见工具集合（基础工具 ∪ 已加载 Skill 工具）。
 *
 * @param profileId Profile ID。
 * @param loadedSkillIds 本 Run 已加载的延迟 Skill（生产 Profile 才会生效）。
 * @param enabledTools 管理端工具开关；省略表示全部启用。
 * @returns 去重后的工具名列表；未加载的 Skill 不贡献工具。
 */
export function resolveProfileTools(
  profileId: AiProfileId,
  loadedSkillIds: readonly AiSkillId[] = [],
  enabledTools?: Readonly<Record<AiToolName, boolean>>,
): readonly AiToolName[] {
  const profile = AI_PROFILE_REGISTRY[profileId];
  const visible = new Set<AiToolName>(profile.tools);
  for (const skillId of loadedSkillIds) {
    if (!profile.deferredSkills.includes(skillId)) {
      continue;
    }
    for (const tool of AI_SKILL_REGISTRY[skillId].tools) {
      visible.add(tool);
    }
  }
  return [...visible].filter((tool) => enabledTools?.[tool] ?? true);
}

/**
 * 校验 Profile/Skill 注册表自洽（工具存在、工具命名空间与宿主兼容、延迟 Skill 合法）。
 *
 * @returns 问题清单；空数组表示通过（Harness 启动时可用）。
 */
export function validateAiKernelRegistry(): string[] {
  const problems: string[] = [];
  for (const profile of Object.values(AI_PROFILE_REGISTRY)) {
    for (const tool of profile.tools) {
      const definition = AI_TOOL_REGISTRY[tool];
      if (!definition) {
        problems.push(`Profile「${profile.id}」引用了未登记工具「${tool}」`);
      } else if (!isToolNamespaceAllowed(definition.namespace, profile.host)) {
        problems.push(
          `Profile「${profile.id}」在 ${profile.host} 宿主引用了不可用的 ${definition.namespace} 工具「${tool}」`,
        );
      }
    }
    for (const skillId of profile.deferredSkills) {
      const skill = AI_SKILL_REGISTRY[skillId];
      if (!skill) {
        problems.push(`Profile「${profile.id}」引用了未登记 Skill「${skillId}」`);
      } else if (profile.host !== 'production') {
        problems.push(`运行时 Profile「${profile.id}」不应声明延迟 Skill「${skillId}」`);
      }
    }
  }
  for (const skill of Object.values(AI_SKILL_REGISTRY)) {
    for (const tool of skill.tools) {
      if (!AI_TOOL_REGISTRY[tool]) {
        problems.push(`Skill「${skill.id}」引用了未登记工具「${tool}」`);
      }
    }
  }
  return problems;
}
