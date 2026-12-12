/**
 * 内置 Profile/Skill 模板：按产品 AI 能力分册的静态定义。
 *
 * 职责：给出 `ai.add_item` / `ai.complete_item` / `ai.find_fast` / `ai.storage_advice` /
 * `ai.model_author` / `ai.model_review` / `ai.system_memory` 等能力的工具白名单、预算、
 * 超时、延迟 Skill 与人工闸门声明；Host 在注册自己的工具后按需注册这些模板。
 *
 * 权威文档：`docs/architecture/implementation/model-and-ai.md` §3.3「Profile 与 Skill 清单」；
 * 概念边界见 `docs/architecture/backend/ai-harness.md` §6.1「Profile = 产品能力」。
 *
 * 约束：
 * - 工具名以共享契约 `packages/shared/ai`（工具名/命名空间注册表）为权威；本文件是 Harness 侧
 *   的骨架模板，共享注册表落地后必须逐项对齐，禁止在业务模块另起一套命名。
 * - 模板只描述静态契约，不含工具实现：Host 决定注册哪些 Profile，缺失工具会让 Run 启动失败。
 * - 运行时 Profile 不声明 Skill 与人工闸门；生产 Profile 的闸门按系统/家庭作用域分别声明等待原因。
 * - "工具开关"只由管理端按 Profile 配置，不改变这里声明的白名单。
 *
 * 维护归属：AI Harness 与网关（backend-platform）。
 */
import type { ProfileDefinition, SkillDefinition } from '../contracts/profile.js';
import { DEFAULT_PRODUCTION_BUDGET, DEFAULT_RUNTIME_BUDGET } from '../contracts/profile.js';

/** 运行时快速能力默认单次模型超时，毫秒（NFR-108 P95 预算）。 */
const RUNTIME_TIMEOUT_MS = 8_000;

/** 生产模型生成单次调用超时，毫秒（实现级设计 §9.1）。 */
const PRODUCTION_TIMEOUT_MS = 120_000;

/** 系统记忆等后台任务单次调用超时，毫秒。 */
const BACKGROUND_TIMEOUT_MS = 60_000;

/**
 * 内置 Skill 模板。
 *
 * @remarks `model.batch` 与 `model.sampling` 属于 P1 边界，首版不开放 Web 入口；
 * 延迟工具的激活依赖 Provider 原生 `tool-update`，回退到不支持的 Provider 时显式失败。
 */
export const BUILTIN_SKILL_DEFINITIONS: readonly SkillDefinition[] = Object.freeze([
  Object.freeze({
    id: 'model.shape-gap',
    version: '1',
    host: 'production' as const,
    description: '基础形状缺口建议：AI 只提交缺口候选，由人工扩展形状库，不创建/修改基础形状。',
    tools: Object.freeze(['shape.gap.report']),
    requiresNativeToolUpdate: true,
  }),
  Object.freeze({
    id: 'model.batch',
    version: '1',
    host: 'production' as const,
    description: '系统目录批量生产（P1）：按目标清单批量产出候选，进入人工审批队列。',
    tools: Object.freeze(['coverage.query']),
    requiresNativeToolUpdate: false,
  }),
  Object.freeze({
    id: 'model.sampling',
    version: '1',
    host: 'production' as const,
    description: '发布后抽检策略（P1）：对已发布 revision 生成抽检证据，不自动发布或回滚。',
    tools: Object.freeze(['review.record']),
    requiresNativeToolUpdate: false,
  }),
]);

/**
 * 内置 Profile 模板。
 *
 * @remarks 宿主语义：`runtime` 表示 API 请求内同步执行、只写 `runs` 摘要；
 * `production` 表示 Worker 持久执行、可写检查点与 `run_steps`、可进入人工闸门。
 * `ai.storage_advice` 虽面向运行时产品能力，但按设计在 Worker 持久执行（结果稍后读取）。
 */
export const BUILTIN_PROFILE_DEFINITIONS: readonly ProfileDefinition[] = Object.freeze([
  Object.freeze({
    id: 'ai.add_item',
    version: '1',
    capability: 'add_item' as const,
    host: 'runtime' as const,
    description: 'AI 添加物品：照片 + 必要家庭候选 → 完整草稿字段 + 推荐位置/收纳盒/模型；用户确认后确定性保存。',
    tools: Object.freeze([
      'family.lexicon',
      'catalog.candidates',
      'location.candidates',
      'container.candidates',
      'model.candidates',
      'web.search',
    ]),
    deferredSkills: Object.freeze([]),
    budget: DEFAULT_RUNTIME_BUDGET,
    toolRetryAttempts: 1,
    modelTimeoutMs: RUNTIME_TIMEOUT_MS,
    gate: null,
    requiresNativeToolUpdate: false,
  }),
  Object.freeze({
    id: 'ai.complete_item',
    version: '1',
    capability: 'complete_item' as const,
    host: 'runtime' as const,
    description: 'AI 补全物品：只对空缺字段给建议/默认值，不覆盖用户已填内容，不自动保存。',
    tools: Object.freeze(['item.read', 'catalog.candidates', 'web.search']),
    deferredSkills: Object.freeze([]),
    budget: DEFAULT_RUNTIME_BUDGET,
    toolRetryAttempts: 1,
    modelTimeoutMs: 5_000,
    gate: null,
    requiresNativeToolUpdate: false,
  }),
  Object.freeze({
    id: 'ai.find_fast',
    version: '1',
    capability: 'find.parse' as const,
    host: 'runtime' as const,
    description: '快速找物：规则优先；必要时基于完整家庭快照解析过滤/关键词并给一句话答案；不联网。',
    tools: Object.freeze(['family.snapshot.read', 'search.execute']),
    deferredSkills: Object.freeze([]),
    budget: DEFAULT_RUNTIME_BUDGET,
    toolRetryAttempts: 0,
    modelTimeoutMs: 5_000,
    gate: null,
    requiresNativeToolUpdate: false,
  }),
  Object.freeze({
    id: 'ai.storage_advice',
    version: '1',
    capability: 'storage_advice' as const,
    host: 'production' as const,
    description: 'AI 收纳建议：有界只读多步，输出补货/整理/迁移/重复/空间/闲置/待归位文字建议；不执行动作、不联网。',
    tools: Object.freeze(['storage.snapshot.read', 'inventory.read', 'capacity.read', 'location.read']),
    deferredSkills: Object.freeze([]),
    budget: Object.freeze({
      ...DEFAULT_PRODUCTION_BUDGET,
      maxModelCalls: 8,
      maxToolCalls: 24,
      maxDurationMs: 60_000,
      maxRevisions: 0,
    }),
    toolRetryAttempts: 2,
    modelTimeoutMs: 20_000,
    gate: null,
    requiresNativeToolUpdate: false,
  }),
  Object.freeze({
    id: 'ai.model_author',
    version: '1',
    capability: 'model.author' as const,
    host: 'production' as const,
    description: '模型文档生成/编辑：参考/规格/文本描述 → ModelDocument 草稿或补丁 → 校验/编译/渲染/AI 审查闭环。',
    tools: Object.freeze([
      'shape.lookup',
      'model.validate',
      'model.compile',
      'model.render4',
      'model.diff',
      'model.createDraft',
      'model.patchDraft',
      'web.search',
    ]),
    deferredSkills: Object.freeze(['model.shape-gap', 'model.batch']),
    budget: DEFAULT_PRODUCTION_BUDGET,
    toolRetryAttempts: 1,
    modelTimeoutMs: PRODUCTION_TIMEOUT_MS,
    gate: Object.freeze({
      waitReasonByScope: Object.freeze({
        system: 'human_approval' as const,
        family: 'family_preview' as const,
      }),
    }),
    requiresNativeToolUpdate: false,
  }),
  Object.freeze({
    id: 'ai.model_review',
    version: '1',
    capability: 'model.review' as const,
    host: 'production' as const,
    description: 'AI 视觉审查：参考图 + 4 视角 + rubric → 维度评分/问题/建议，只写审查证据，不批准发布。',
    tools: Object.freeze(['model.render4', 'rubric.read', 'review.record']),
    deferredSkills: Object.freeze(['model.sampling']),
    budget: Object.freeze({
      ...DEFAULT_PRODUCTION_BUDGET,
      maxModelCalls: 6,
      maxToolCalls: 24,
      maxRevisions: 0,
    }),
    toolRetryAttempts: 1,
    modelTimeoutMs: 60_000,
    gate: null,
    requiresNativeToolUpdate: false,
  }),
  Object.freeze({
    id: 'ai.model_batch',
    version: '1',
    capability: 'model.author' as const,
    host: 'production' as const,
    description: '系统目录批量生产（P1）：目标清单驱动 author 闭环，产出候选进入部署级人工审批。',
    tools: Object.freeze([
      'coverage.query',
      'shape.lookup',
      'model.createDraft',
      'model.validate',
      'model.compile',
      'model.render4',
      'model.diff',
    ]),
    deferredSkills: Object.freeze(['model.batch']),
    budget: Object.freeze({ ...DEFAULT_PRODUCTION_BUDGET, maxModelCalls: 48, maxToolCalls: 400 }),
    toolRetryAttempts: 1,
    modelTimeoutMs: PRODUCTION_TIMEOUT_MS,
    gate: Object.freeze({
      waitReasonByScope: Object.freeze({
        system: 'human_approval' as const,
        family: 'family_preview' as const,
      }),
    }),
    requiresNativeToolUpdate: false,
  }),
  Object.freeze({
    id: 'ai.system_memory',
    version: '1',
    capability: 'system.memory' as const,
    host: 'production' as const,
    description: '系统记忆：只读系统公共经验并生成结构化记忆/摘要；AI 自动写，管理端可改；绝不写家庭数据。',
    tools: Object.freeze(['memory.read', 'memory.write', 'coverage.query']),
    deferredSkills: Object.freeze([]),
    budget: Object.freeze({
      ...DEFAULT_PRODUCTION_BUDGET,
      maxModelCalls: 4,
      maxToolCalls: 12,
      maxDurationMs: 60_000,
      maxRevisions: 0,
    }),
    toolRetryAttempts: 0,
    modelTimeoutMs: BACKGROUND_TIMEOUT_MS,
    gate: null,
    requiresNativeToolUpdate: false,
  }),
]);

/** 运行时宿主可见的 Profile ID 列表；供 API 入口路由快速校验。 */
export const RUNTIME_PROFILE_IDS: readonly string[] = Object.freeze(
  BUILTIN_PROFILE_DEFINITIONS.filter((profile) => profile.host === 'runtime').map((profile) => profile.id),
);
