/**
 * AI 能力 DTO（data-and-api §7.10）。
 *
 * 职责：拍照识别草稿、补全建议（P1 边界）、收纳建议（P1 边界）、AI 找物、用量与配额、语音（P2）；
 * AI 只返回草稿/建议/答案，不写业务数据。运行时 AI 成功必须带真实结果；失败返回 Problem+JSON，
 * `mode=disabled/degraded` 与 `fallback` 仅保留作向后兼容，运行时不产生（见 `ai-results-contract.md`）。
 *
 * 权威文档：`docs/architecture/implementation/data-and-api.md` §7.10、§8（降级 mode 词典）；
 * `docs/architecture/backend/search-and-ai.md`；ADR-130（AI 默认开启 + 配额）、ADR-133。
 *
 * 约束：可用性 = 部署级 + 家庭级 + 成员级三层开关同时为真；403（成员未授予）/ 429（配额/限流）/
 * 200 降级（外部失败）；`fallback` 让前端给出手动/关键词出口；AI 响应不写库存、不发布模型。
 */
import { z } from 'zod';

import '../zod-config.js';

import { AiCallStatus, AiCapability, AiDraftMode, SearchMode } from '../enums.js';
import { Timestamp, UnitChain } from './common.js';
import { ModelLibraryScope } from './model-library.js';
import { SearchHit, SearchQuery } from './search.js';

/** AI 识别草稿（照片 → 规格预填；仅建议，用户确认后走普通写接口）。 */
export const RecognizedDraft = z.object({
  /** 建议名称（可空）。 */
  name: z.string().nullable(),
  /** 建议分类（可空）。 */
  category: z.string().nullable(),
  /** 建议颜色（可空）。 */
  color: z.string().nullable(),
  /** 建议尺寸（cm，三边；可空）。 */
  sizeCm: z.array(z.number()).length(3).nullable(),
  /** 建议规格。 */
  specs: z.array(z.object({ label: z.string(), value: z.string() })).default([]),
  /** 建议计量链（可空）。 */
  packaging: UnitChain.nullable(),
  /** 建议标签。 */
  tags: z.array(z.string()).default([]),
  /** 置信度（0–1）。 */
  confidence: z.number().min(0).max(1),
  /** 建议位置（可空；仅提示，不直接落位）。 */
  locationSuggestion: z.object({ roomId: z.string().nullable(), cabinetId: z.string().nullable() }).nullable(),
  /** 可解释警告（如识别不确定、字段缺失）。 */
  warnings: z.array(z.string()).default([]),
});
/** {@link RecognizedDraft} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type RecognizedDraft = z.infer<typeof RecognizedDraft>;

/** AI 草稿模式：`draft` 正常；`disabled`/`degraded` 仅向后兼容，运行时 AI 不再返回。 */
export const AiMode = AiDraftMode;
/** {@link AiMode} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type AiMode = z.infer<typeof AiMode>;

/** 拍照识别请求。 */
export const RecognizeRequest = z.strictObject({
  /** 已上传的照片文件 id。 */
  fileId: z.string(),
  /** 可选提示（≤200 字符，可空）。 */
  hint: z.string().max(200).nullable().optional(),
});
/** {@link RecognizeRequest} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type RecognizeRequest = z.infer<typeof RecognizeRequest>;

/** 拍照识别响应（运行时 200 必须 `usedAI=true` 且 `draft` 非空；关闭/失败返回 Problem+JSON）。 */
export const RecognizeResponse = z.object({
  /** 草稿模式。 */
  mode: AiMode,
  /** 降级出口；正常为 null。 */
  fallback: z.enum(['manual']).nullable(),
  /** 识别草稿；关闭/降级时为 null。 */
  draft: RecognizedDraft.nullable(),
  /** 是否使用了 AI（关闭/降级为 false）。 */
  usedAI: z.boolean(),
});
/** {@link RecognizeResponse} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type RecognizeResponse = z.infer<typeof RecognizeResponse>;

/** 模型建议空结果的稳定原因码（不是错误码；只在 `suggestion=null` 时出现）。 */
export const ModelSuggestionReason = z.enum([
  'tool_not_used',
  'no_candidate',
  'low_confidence',
  'invalid_model',
]);
/** {@link ModelSuggestionReason} 的 TypeScript 类型。 */
export type ModelSuggestionReason = z.infer<typeof ModelSuggestionReason>;

/**
 * 模型建议：服务端把 AI 输出的短码映射回当前发布模型后的结果。
 *
 * @remarks 只由服务端填写 `modelId`/`modelName`/`revisionDigest`；AI 不能直接指定这些字段。
 */
export const ModelSuggestion = z.strictObject({
  /** 模型 id。 */
  modelId: z.string(),
  /** 模型展示名。 */
  modelName: z.string().min(1).max(80),
  /** 模型作用域（系统/家庭），供表单预选显示作用域徽标。 */
  scope: ModelLibraryScope,
  /** 映射到的当前发布 revision 内容摘要。 */
  revisionDigest: z.string().min(1),
  /** AI 给出的选择置信度（0–1，服务端要求 ≥0.6 才采纳）。 */
  confidence: z.number().min(0).max(1),
  /** AI 给出的一句简短选择理由。 */
  reason: z.string().max(200),
});
/** {@link ModelSuggestion} 的 TypeScript 类型。 */
export type ModelSuggestion = z.infer<typeof ModelSuggestion>;

/** 模型建议请求：合并后的草稿名称、分类与标签（AI 新建路径专用）。 */
export const ModelSuggestionRequest = z.strictObject({
  /** 合并后的草稿名称（1–80 字符）。 */
  name: z.string().trim().min(1).max(80),
  /** 合并后的分类（可空）。 */
  category: z.string().trim().max(64).nullable().optional(),
  /** 合并后的标签（最多 20 个，每个 ≤32 字符）。 */
  tags: z.array(z.string().trim().min(1).max(32)).max(20).default([]),
});
/** {@link ModelSuggestionRequest} 的 TypeScript 类型。 */
export type ModelSuggestionRequest = z.infer<typeof ModelSuggestionRequest>;

/**
 * 模型建议响应：命中建议或合法空结果。
 *
 * @remarks `suggestion=null` 时 `reason` 必为稳定原因码；请求失败返回 Problem+JSON，不以空建议伪装失败。
 */
export const ModelSuggestionResponse = z.strictObject({
  /** 建议模型；无匹配、未调用工具、低置信或短码无效时为 null。 */
  suggestion: ModelSuggestion.nullable(),
  /** 空建议原因；有建议时为空。 */
  reason: ModelSuggestionReason.nullable(),
});
/** {@link ModelSuggestionResponse} 的 TypeScript 类型。 */
export type ModelSuggestionResponse = z.infer<typeof ModelSuggestionResponse>;

/** AI 补全字段（P1 边界：契约保留，首版前端不消费）。 */
export const AiCompletionField = z.enum(['category', 'tags', 'color', 'material', 'specs', 'packaging']);
/** {@link AiCompletionField} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type AiCompletionField = z.infer<typeof AiCompletionField>;

/** AI 补全请求（P1 边界）。 */
export const CompleteItemRequest = z.strictObject({
  /** 目标物品 id。 */
  itemId: z.string(),
  /** 需要补全的字段（至少一个）。 */
  fields: z.array(AiCompletionField).min(1),
});
/** {@link CompleteItemRequest} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type CompleteItemRequest = z.infer<typeof CompleteItemRequest>;

/** AI 补全响应（每条建议带来源与置信度）。 */
export const CompleteItemResponse = z.object({
  /** 草稿模式。 */
  mode: AiMode,
  /** 字段建议列表。 */
  suggestions: z.array(
    z.object({
      /** 字段名。 */
      field: z.string(),
      /** 建议值（结构随字段）。 */
      value: z.unknown(),
      /** 来源：目录快照 / AI / 规则。 */
      source: z.enum(['catalog', 'ai', 'rules']),
      /** 置信度 0–1。 */
      confidence: z.number(),
    }),
  ),
});
/** {@link CompleteItemResponse} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type CompleteItemResponse = z.infer<typeof CompleteItemResponse>;

/** 收纳建议请求（P1 边界；范围限定房间）。 */
export const StorageAdviceRequest = z.strictObject({
  /** 建议范围（roomId 可空表示全家庭）。 */
  scope: z.object({ roomId: z.string().nullable() }).default({ roomId: null }),
});
/** {@link StorageAdviceRequest} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type StorageAdviceRequest = z.infer<typeof StorageAdviceRequest>;

/** 收纳建议响应：排队任务（202/200 job）或基础统计降级。 */
export const StorageAdviceResponse = z.union([
  z.object({ mode: z.literal('queued'), jobId: z.string() }),
  z.object({
    mode: z.literal('basic_stats'),
    stats: z.record(z.string(), z.number()),
    notice: z.string(),
  }),
]);
/** {@link StorageAdviceResponse} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type StorageAdviceResponse = z.infer<typeof StorageAdviceResponse>;

/** AI 找物请求（自然语言 + 可选结构化过滤）。 */
export const AiSearchRequest = z.strictObject({
  /** 自然语言查询（1–200 字符）。 */
  q: z.string().trim().min(1).max(200),
  /** 可选结构化过滤（复用检索过滤字段）。 */
  filters: SearchQuery.omit({ q: true, limit: true, cursor: true }).partial().optional(),
  /** 返回条数（1–50，默认 20）。 */
  limit: z.number().int().min(1).max(50).default(20),
});
/** {@link AiSearchRequest} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type AiSearchRequest = z.infer<typeof AiSearchRequest>;

/** AI 找物响应（运行时 200 必须 `query.usedAI=true` 且 `fallback=null`；失败返回 Problem+JSON）。 */
export const AiSearchResponse = z.object({
  /** 意图解析结果。 */
  query: z.object({
    /** 意图描述。 */
    intent: z.string(),
    /** 关键词。 */
    keywords: z.array(z.string()),
    /** 解析出的过滤条件。 */
    filters: z.record(z.string(), z.unknown()),
    /** 置信度 0–1。 */
    confidence: z.number(),
    /** 是否使用了 AI。 */
    usedAI: z.boolean(),
  }),
  /** 命中结果（复用检索命中项）。 */
  results: z.array(SearchHit),
  /** 一句话答案（可空）。 */
  answer: z.string().nullable(),
  /** 检索模式。 */
  mode: SearchMode,
  /** 降级出口；正常为 null。 */
  fallback: z.enum(['keyword']).nullable(),
  /** 建议词（≤5）。 */
  suggestions: z.array(z.string()).max(5),
});
/** {@link AiSearchResponse} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type AiSearchResponse = z.infer<typeof AiSearchResponse>;

/** AI 用量响应（配额按能力分配；不做 AI 调用）。 */
export const AiUsageResponse = z.object({
  /** 配额周期开始（自然日）。 */
  periodStart: z.string(),
  /** 配额周期结束（自然日）。 */
  periodEnd: z.string(),
  /** 配额重置时间（UTC）。 */
  resetAt: Timestamp,
  /** 按能力的用量。 */
  byCapability: z.array(
    z.object({
      /** AI 能力。 */
      capability: AiCapability,
      /** 已用次数。 */
      used: z.number().int(),
      /** 配额上限。 */
      quota: z.number().int(),
      /** 剩余次数。 */
      remaining: z.number().int(),
    }),
  ),
  /** 按成员的用量（可选，管理视角）。 */
  byMember: z
    .array(z.object({ memberId: z.string(), displayName: z.string(), used: z.number().int() }))
    .optional(),
  /** 部署+家庭级 AI 是否开启。 */
  enabled: z.boolean(),
  /** 当前成员是否获得 AI 可用性。 */
  memberAvailable: z.boolean(),
});
/** {@link AiUsageResponse} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type AiUsageResponse = z.infer<typeof AiUsageResponse>;

/** 语音输入请求（P2 边界，首版前端不渲染）。 */
export const VoiceRequest = z.strictObject({
  /** 已上传的音频文件 id。 */
  fileId: z.string(),
  /** 音频时长（毫秒，≤60 秒）。 */
  durationMs: z.number().int().max(60000),
});
/** {@link VoiceRequest} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type VoiceRequest = z.infer<typeof VoiceRequest>;

/** 语音转写响应（P2 边界）。 */
export const VoiceResponse = z.object({
  /** 转写文本。 */
  text: z.string(),
  /** 置信度 0–1。 */
  confidence: z.number(),
  /** 音频时长（毫秒）。 */
  durationMs: z.number().int(),
});
/** {@link VoiceResponse} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type VoiceResponse = z.infer<typeof VoiceResponse>;

/** AI 调用状态（用量审计中的结果分类）。 */
export const AiUsageStatus = AiCallStatus;
/** {@link AiUsageStatus} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type AiUsageStatus = z.infer<typeof AiUsageStatus>;
