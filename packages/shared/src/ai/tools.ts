/**
 * AI 工具与结果栈共享契约：命名空间、工具注册表、副作用等级与 retention。
 *
 * 职责：为 Harness、API、Worker、前端与管理台提供**唯一的工具名/命名空间/副作用/保留策略**定义，
 * 替换各包内的字符串投影；工具实现仍由领域模块注册，本文件只定义静态契约。
 *
 * 权威文档：`docs/architecture/implementation/model-and-ai.md` §3.2/§3.4（工具契约与结果栈）与
 * `docs/architecture/backend/ai-harness.md` §10（工具契约与结果；§10.2 命名空间、§10.3 结果栈）；
 * 边界：`docs/architecture/backend/ai-usage.md`、`ai-integration.md` §5。
 *
 * 约束：
 * - 命名空间静态授权：`shared.read` 两端可用、`runtime` 仅运行时、`production` 仅生产；
 * - 发布/删除/业务写/任意代码/任意文件永不在工具集注册（`publish` 副作用在注册阶段拒绝）；
 * - 工具串行执行；retention 只影响模型上下文，不改变 canonical value；
 * - 新增工具/命名空间必须先改权威文档，再同步本注册表与 Harness 实现。
 */
import { z } from 'zod';

import '../zod-config.js';

/** Harness 宿主：运行时（API 内存执行）或生产（Worker 持久执行）。 */
export const AI_HARNESS_HOSTS = ['runtime', 'production'] as const;
/** {@link AI_HARNESS_HOSTS} 的 TypeScript 类型。 */
export type AiHarnessHost = (typeof AI_HARNESS_HOSTS)[number];
/** Harness 宿主的 Zod 枚举。 */
export const AiHarnessHostSchema = z.enum(AI_HARNESS_HOSTS);

/** 工具命名空间（与 ai-harness §10.2 一致）。 */
export const AI_TOOL_NAMESPACES = ['shared.read', 'runtime', 'production'] as const;
/** {@link AI_TOOL_NAMESPACES} 的 TypeScript 类型。 */
export type AiToolNamespace = (typeof AI_TOOL_NAMESPACES)[number];
/** 工具命名空间的 Zod 枚举。 */
export const AiToolNamespaceSchema = z.enum(AI_TOOL_NAMESPACES);

/** 命名空间 → 允许宿主；静态授权，不做动态 guard/审批。 */
export const AI_NAMESPACE_HOSTS: Readonly<Record<AiToolNamespace, readonly AiHarnessHost[]>> = {
  /** 家庭/物品/检索/目录/位置/容器/模型候选/库存容量/收纳快照/联网搜索：两端可用。 */
  'shared.read': ['runtime', 'production'],
  /** 运行时专属读取/预处理：仅运行时宿主。 */
  runtime: ['runtime'],
  /** 模型/形状/校验/编译/渲染/差异/草稿/覆盖/系统记忆：仅生产宿主。 */
  production: ['production'],
};

/**
 * 判断命名空间在给定宿主是否可用。
 *
 * @param namespace 工具命名空间。
 * @param host Harness 宿主。
 * @returns `shared.read` 恒可用；`runtime` 仅运行时；`production` 仅生产。
 */
export function isToolNamespaceAllowed(namespace: AiToolNamespace, host: AiHarnessHost): boolean {
  return AI_NAMESPACE_HOSTS[namespace].includes(host);
}

/**
 * 工具副作用等级（与 model-and-ai §3.4 的分级一致）。
 *
 * @remarks 档位语义：
 * - `read`：只读，不落任何数据；
 * - `compute`：内存计算，不落盘；
 * - `draft_write`：非权威持久写——草稿行（`model.createDraft`/`model.patchDraft`）、
 *   派生资产（`model.render4` 只写派生图片文件）、系统公共记忆（`memory.write`，管理端可查看/修改/删除）；
 *   不写业务正文、不改已发布 revision；
 * - `evidence_write`：审查证据写（`review.record` 写 `model_reviews` 的 AI 记录）；
 * - `human_handoff`：状态迁移到人工队列（`review.request`、`shape.gap.report`）；
 * - `publish`：发布，永不在工具集注册。
 */
export const AI_TOOL_SIDE_EFFECTS = [
  'read',
  'compute',
  'draft_write',
  'evidence_write',
  'human_handoff',
  'publish',
] as const;
/** {@link AI_TOOL_SIDE_EFFECTS} 的 TypeScript 类型。 */
export type AiToolSideEffect = (typeof AI_TOOL_SIDE_EFFECTS)[number];
/** 工具副作用等级的 Zod 枚举。 */
export const AiToolSideEffectSchema = z.enum(AI_TOOL_SIDE_EFFECTS);

/** 可在工具注册表中出现的副作用等级（`publish` 永不在工具集）。 */
export const AI_REGISTRABLE_SIDE_EFFECTS = AI_TOOL_SIDE_EFFECTS.filter(
  (effect) => effect !== 'publish',
) as readonly Exclude<AiToolSideEffect, 'publish'>[];

/**
 * 判断副作用等级是否允许注册为工具。
 *
 * @param effect 副作用等级。
 * @returns `publish` 返回 `false`（发布由管线 service/CLI 执行），其余返回 `true`。
 */
export function isRegistrableSideEffect(effect: AiToolSideEffect): boolean {
  return effect !== 'publish';
}

/** 物品 AI 模型检索工具名（只读、`shared.read`；与旧注册名 `model.candidates` 并存）。 */
export const ITEM_MODEL_FIND_TOOL_NAME = 'item.model.find';

/** 物品 AI 模型检索工具对模型可见的用途说明（进入 Provider 工具声明）。 */
export const ITEM_MODEL_FIND_TOOL_DESCRIPTION =
  '在本次请求可见模型索引中检索候选模型，返回短码、名称、简介与标签；一次提交多个互补查询，候选去重后按相关度返回。';

/**
 * `item.model.find` 输入契约。
 *
 * @remarks `queries` 是同一物品的互补检索词（名称、别名、材质/形态等），服务端合并去重；
 * `limit` 是合并后的候选总量上限，缺省由调用方选择默认值。
 */
export const ItemModelFindInput = z.strictObject({
  /** 互补检索词（1–3 个，每个 1–100 字符）。 */
  queries: z.array(z.string().trim().min(1).max(100)).min(1).max(3),
  /** 合并去重后的候选返回上限（1–10）。 */
  limit: z.number().int().min(1).max(10).optional(),
});
/** {@link ItemModelFindInput} 的 TypeScript 类型。 */
export type ItemModelFindInput = z.infer<typeof ItemModelFindInput>;

/** `item.model.find` 候选：短码 + 模型公开元数据摘要。 */
export const ItemModelFindCandidate = z.strictObject({
  /** 本次请求内有效的模型短码（`M001` 起）。 */
  code: z.string().regex(/^M\d{3}$/u),
  /** 模型展示名（1–80 字符）。 */
  name: z.string().min(1).max(80),
  /** 模型简介（截断到 200 字符；无简介为空串）。 */
  description: z.string().max(200),
  /** 模型标签。 */
  tags: z.array(z.string().max(32)).max(20),
});
/** {@link ItemModelFindCandidate} 的 TypeScript 类型。 */
export type ItemModelFindCandidate = z.infer<typeof ItemModelFindCandidate>;

/** `item.model.find` 输出契约；不包含分类、作用域与尺寸。 */
export const ItemModelFindOutput = z.strictObject({
  /** 候选列表（服务端已合并去重并按相关度排序）。 */
  candidates: z.array(ItemModelFindCandidate).max(10),
});
/** {@link ItemModelFindOutput} 的 TypeScript 类型。 */
export type ItemModelFindOutput = z.infer<typeof ItemModelFindOutput>;

/**
 * `item.model.find` 输入 JSON Schema（Provider 工具声明）。
 *
 * @remarks 由共享 Zod schema 派生，避免工具声明与运行时校验出现第二套字段定义。
 */
export const ITEM_MODEL_FIND_INPUT_JSON_SCHEMA: Readonly<Record<string, unknown>> = (() => {
  const schema = z.toJSONSchema(ItemModelFindInput, { io: 'input', target: 'draft-2020-12' }) as Record<
    string,
    unknown
  >;
  delete schema.$schema;
  return Object.freeze(schema);
})();

/** 工具结果保留策略（仅影响模型上下文，不改变 canonical value）。 */
export const AiToolRetentionSchema = z.discriminatedUnion('mode', [
  z.strictObject({ mode: z.literal('none') }),
  z.strictObject({ mode: z.literal('head'), maxChars: z.number().int().min(0) }),
  z.strictObject({ mode: z.literal('tail'), maxChars: z.number().int().min(0) }),
  z.strictObject({
    mode: z.literal('headTail'),
    headChars: z.number().int().min(0),
    tailChars: z.number().int().min(0),
  }),
]);
/** {@link AiToolRetentionSchema} 的 TypeScript 类型（工具级 retention）。 */
export type AiToolRetention = z.infer<typeof AiToolRetentionSchema>;

/** 会话级陈旧工具结果剪枝默认阈值（字符；与 DSH 默认 8192/4096/1024 一致，部署可整体覆盖）。 */
export const AI_CONTEXT_PRUNE_DEFAULTS = {
  /** 最近 `recentCount` 条工具结果的字符上限。 */
  recentChars: 8192,
  /** 视为「最近」的条数。 */
  recentCount: 1,
  /** 次新 `midCount` 条工具结果的字符上限。 */
  midChars: 4096,
  /** 视为「次新」的条数。 */
  midCount: 2,
  /** 更早工具结果的字符上限。 */
  oldChars: 1024,
} as const;

/** 会话级陈旧工具结果剪枝策略 schema（Host 覆盖默认值时校验）。 */
export const AiContextPrunePolicySchema = z.strictObject({
  /** 最近若干条工具结果的字符上限（非负整数）。 */
  recentChars: z.number().int().min(0),
  /** 视为「最近」的条数（≥1）。 */
  recentCount: z.number().int().min(1),
  /** 次新若干条工具结果的字符上限（非负整数）。 */
  midChars: z.number().int().min(0),
  /** 视为「次新」的条数（≥0）。 */
  midCount: z.number().int().min(0),
  /** 更早工具结果的字符上限（非负整数）。 */
  oldChars: z.number().int().min(0),
});
/** {@link AiContextPrunePolicySchema} 的 TypeScript 类型。 */
export type AiContextPrunePolicy = z.infer<typeof AiContextPrunePolicySchema>;

/**
 * 全部可注册工具名。
 *
 * @remarks 命名约定：点分 camelCase（首段小写、段内允许大写/数字/连字符），如 `shape.lookup`、`model.createDraft`；`^[a-z][a-zA-Z0-9-]*(\.[a-z][a-zA-Z0-9-]*)+$`。Harness `ToolRegistry` 与文档必须与本表一致；统一 kebab-case 属破坏性变更，需同批同步本表、Harness 与文档。
 *
 * 名称来源：model-and-ai §3.3/§3.4 的工具清单 + ai-integration §5 的工具类别描述，
 * 与 Harness task-22 的字符串投影逐项对齐；新增/改名必须先改权威文档再同步本表。
 */
export const AI_TOOL_NAMES = [
  'family.lexicon',
  'family.snapshot.read',
  'item.read',
  'catalog.candidates',
  'location.candidates',
  'container.candidates',
  'model.candidates',
  'item.model.find',
  'location.read',
  'inventory.read',
  'capacity.read',
  'storage.snapshot.read',
  'search.execute',
  'web.search',
  'shape.lookup',
  'coverage.query',
  'rubric.read',
  'memory.read',
  'model.validate',
  'model.compile',
  'model.diff',
  'model.render4',
  'model.createDraft',
  'model.patchDraft',
  'review.record',
  'review.request',
  'memory.write',
  'shape.gap.report',
] as const;
/** {@link AI_TOOL_NAMES} 的 TypeScript 类型。 */
export type AiToolName = (typeof AI_TOOL_NAMES)[number];
/** 工具名的 Zod 枚举。 */
export const AiToolNameSchema = z.enum(AI_TOOL_NAMES);

/** 单个工具的静态契约：命名空间、副作用与用途摘要。 */
export interface AiToolDefinition {
  /** 工具名（全局唯一，不以命名空间为前缀）。 */
  readonly name: AiToolName;
  /** 命名空间（决定宿主可见性）。 */
  readonly namespace: AiToolNamespace;
  /** 副作用等级（`publish` 不允许出现在注册表）。 */
  readonly sideEffect: Exclude<AiToolSideEffect, 'publish'>;
  /** 中文用途摘要（进入管理端/审计，不进入模型 Prompt）。 */
  readonly summary: string;
}

/**
 * 工具注册表：名称 → 静态契约。
 *
 * @remarks 副作用归类与 backend-platform 的实现语义对齐：`model.render4` 写派生图片、`createDraft`/`patchDraft`
 * 写草稿行、`memory.write` 写系统公共记忆，三者均为非权威持久写，统一归 `draft_write`；
 * `review.record` 写审查证据归 `evidence_write`；`review.request`/`shape.gap.report` 归 `human_handoff`；
 * `validate`/`compile`/`diff` 为 `compute`（内存不落盘）。发布类工具在 {@link AI_FORBIDDEN_TOOL_NAMES} 中显式禁止。
 */
export const AI_TOOL_REGISTRY: Readonly<Record<AiToolName, AiToolDefinition>> = {
  'family.lexicon': { name: 'family.lexicon', namespace: 'shared.read', sideEffect: 'read', summary: '读取家庭词表/称呼与分类别名，供提示与匹配' },
  'family.snapshot.read': { name: 'family.snapshot.read', namespace: 'shared.read', sideEffect: 'read', summary: '读取家庭快照（房间/柜体/位置/容器摘要）' },
  'item.read': { name: 'item.read', namespace: 'shared.read', sideEffect: 'read', summary: '读取单个物品字段与位置' },
  'catalog.candidates': { name: 'catalog.candidates', namespace: 'shared.read', sideEffect: 'read', summary: '目录/分类候选查询' },
  'location.candidates': { name: 'location.candidates', namespace: 'shared.read', sideEffect: 'read', summary: '位置候选（房间/柜体/格位）' },
  'container.candidates': { name: 'container.candidates', namespace: 'shared.read', sideEffect: 'read', summary: '收纳盒候选' },
  'model.candidates': { name: 'model.candidates', namespace: 'shared.read', sideEffect: 'read', summary: '模型候选与默认参数（旧注册名，不进入 ai.add_item 运行时白名单）' },
  'item.model.find': { name: 'item.model.find', namespace: 'shared.read', sideEffect: 'read', summary: '请求内模型索引检索（短码/名称/简介/标签；不含分类/作用域/尺寸）' },
  'location.read': { name: 'location.read', namespace: 'shared.read', sideEffect: 'read', summary: '位置树/格位容量只读' },
  'inventory.read': { name: 'inventory.read', namespace: 'shared.read', sideEffect: 'read', summary: '库存/批次只读摘要' },
  'capacity.read': { name: 'capacity.read', namespace: 'shared.read', sideEffect: 'read', summary: '容量展示值只读（不裁决写入）' },
  'storage.snapshot.read': { name: 'storage.snapshot.read', namespace: 'shared.read', sideEffect: 'read', summary: '收纳快照（供收纳建议）' },
  'search.execute': { name: 'search.execute', namespace: 'shared.read', sideEffect: 'read', summary: '执行确定性检索（不排序/不写索引）' },
  'web.search': { name: 'web.search', namespace: 'shared.read', sideEffect: 'read', summary: '联网搜索参考（结果不写系统记忆）' },
  'shape.lookup': { name: 'shape.lookup', namespace: 'shared.read', sideEffect: 'read', summary: '基础形状候选与参数 schema' },
  'coverage.query': { name: 'coverage.query', namespace: 'shared.read', sideEffect: 'read', summary: '目录覆盖/缺口统计（生产使用）' },
  'rubric.read': { name: 'rubric.read', namespace: 'production', sideEffect: 'read', summary: '读取审查 rubric 与阈值' },
  'memory.read': { name: 'memory.read', namespace: 'production', sideEffect: 'read', summary: '读取系统公共记忆' },
  'model.validate': { name: 'model.validate', namespace: 'production', sideEffect: 'compute', summary: '校验 ModelDocument（内存，无写入）' },
  'model.compile': { name: 'model.compile', namespace: 'production', sideEffect: 'compute', summary: '编译 ModelDocument 为几何统计（内存）' },
  'model.diff': { name: 'model.diff', namespace: 'production', sideEffect: 'compute', summary: '计算新旧模型文档结构化差异' },
  'model.render4': { name: 'model.render4', namespace: 'production', sideEffect: 'draft_write', summary: '渲染 4 视角与缩略图（只写派生图片文件，属 draft_write 的派生资产写）' },
  'model.createDraft': { name: 'model.createDraft', namespace: 'production', sideEffect: 'draft_write', summary: '创建模型草稿 revision（只写草稿）' },
  'model.patchDraft': { name: 'model.patchDraft', namespace: 'production', sideEffect: 'draft_write', summary: '对草稿打补丁生成新 revision（只写草稿）' },
  'review.record': { name: 'review.record', namespace: 'production', sideEffect: 'evidence_write', summary: '写入审查证据（model_reviews AI 记录）' },
  'review.request': { name: 'review.request', namespace: 'production', sideEffect: 'human_handoff', summary: '进入人工队列（状态迁移，不发布）' },
  'memory.write': { name: 'memory.write', namespace: 'production', sideEffect: 'draft_write', summary: '写入系统公共记忆（非权威持久写，管理端可改；不含家庭数据）' },
  'shape.gap.report': { name: 'shape.gap.report', namespace: 'production', sideEffect: 'human_handoff', summary: '提交基础形状缺口候选，由人工扩展形状库' },
};

/** 禁止出现在工具集中的工具名（发布/删除/业务写；与 model-and-ai §3.4「禁止工具」一致）。 */
export const AI_FORBIDDEN_TOOL_NAMES = [
  'model.publish',
  'catalog.publish',
  'model.delete',
  'baseShape.write',
] as const;
/** {@link AI_FORBIDDEN_TOOL_NAMES} 的 TypeScript 类型。 */
export type AiForbiddenToolName = (typeof AI_FORBIDDEN_TOOL_NAMES)[number];

/**
 * 判断字符串是否为合法工具名。
 *
 * @param value 待判断值。
 * @returns 在 {@link AI_TOOL_NAMES} 中时返回 `true`。
 */
export function isAiToolName(value: string): value is AiToolName {
  return (AI_TOOL_NAMES as readonly string[]).includes(value);
}

/**
 * 校验工具注册表自洽（命名空间/宿主/副作用）。
 *
 * @param tools 工具名列表（默认全部注册工具）。
 * @returns 问题清单；空数组表示通过（Harness 启动时可用）。
 */
export function validateAiToolRegistry(tools: readonly AiToolName[] = AI_TOOL_NAMES): string[] {
  const problems: string[] = [];
  for (const name of tools) {
    const definition = AI_TOOL_REGISTRY[name];
    if (!definition) {
      problems.push(`工具「${name}」未在注册表定义`);
      continue;
    }
    if (!isRegistrableSideEffect(definition.sideEffect)) {
      problems.push(`工具「${name}」的副作用不允许注册`);
    }
    if (AI_NAMESPACE_HOSTS[definition.namespace].length === 0) {
      problems.push(`工具「${name}」的命名空间无可用宿主`);
    }
    if ((AI_FORBIDDEN_TOOL_NAMES as readonly string[]).includes(name)) {
      problems.push(`工具「${name}」属于禁止工具`);
    }
  }
  return problems;
}
