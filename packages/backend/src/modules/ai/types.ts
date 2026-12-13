/**
 * AI 运行时模块内部类型与端口。
 *
 * 职责：定义能力 ID、三层可用性、Provider/Search 端口、用量与缓存记录；对外 DTO 唯一来自
 * `@guiwei/shared` 的 AI schema（禁止第二套契约）。
 *
 * 权威文档：`docs/architecture/implementation/data-and-api.md` §7.10；`docs/architecture/backend/ai-usage.md`。
 */
import type { LlmToolDeclaration } from '@guiwei/harness';
import type { AiCapability, SearchHit } from '@guiwei/shared';

import type { FamilyScope } from '../../db/scope.js';

/** 本模块实现的能力（P1/P2 能力不提供入口）。 */
export type RuntimeAiCapability = Extract<AiCapability, 'add_item' | 'find.parse' | 'find.answer'>;

/** 三层可用性：部署级 + 家庭级 + 成员级同时为真才可调用。 */
export interface AiAvailability {
  /** 部署级 AI 开关（`AI_ENABLED`）。 */
  readonly deploymentEnabled: boolean;
  /** 家庭设置 `settings.ai.enabled`。 */
  readonly familyEnabled: boolean;
  /** 成员被管理员授予 AI（`family_members.ai_enabled`）。 */
  readonly memberAvailable: boolean;
}

/** 额度消耗结果。 */
export interface QuotaConsumeResult {
  /** 是否成功（false 表示超限）。 */
  readonly allowed: boolean;
  /** 当前已用次数。 */
  readonly used: number;
  /** 周期额度。 */
  readonly limit: number;
}

/** Provider 调用请求（与 Harness 网关调用参数一一对应）。 */
export interface AiProviderRequest {
  /** 能力 ID（决定路由与用量归属）。 */
  readonly capability: AiCapability;
  /** Prompt 版本（参与缓存键与 callVersion 记录）。 */
  readonly promptVersion: string;
  /** 输出 Schema 版本。 */
  readonly outputSchemaVersion: string;
  /** 生成参数。 */
  readonly generationParams: { readonly temperature?: number; readonly maxOutputTokens?: number; readonly topP?: number };
  /** 消息：纯文本与（可选的）图片 data URL 分片。 */
  readonly messages: readonly {
    readonly role: 'system' | 'user' | 'assistant';
    readonly content: string;
    readonly parts?: readonly (
      | { readonly type: 'text'; readonly text: string }
      | { readonly type: 'image'; readonly mediaType: string; readonly base64: string }
    )[];
  }[];
  /** 请求输出的 JSON schema；null 表示纯文本。 */
  readonly responseSchema: Record<string, unknown> | null;
  /**
   * 可声明的工具（运行时 AI 只执行只读工具；未知工具不执行）。
   *
   * @remarks 省略表示不向 Provider 暴露工具（纯结构化输出轮次）。
   */
  readonly tools?: readonly LlmToolDeclaration[];
  /**
   * 工具循环的最大轮数（缺省 1）；Provider 总调用次数不超过 `maxToolRounds + 1`。
   *
   * @remarks 最后一轮只接收模型输出，不再执行工具；0 表示不执行任何工具调用。
   */
  readonly maxToolRounds?: number;
  /**
   * 工具名 → 只读执行器；入参是模型生成的原始 JSON 文本，返回值是回填给模型的工具消息。
   *
   * @remarks 只有同时声明在 `tools` 且在此提供 handler 的工具才会执行；handler 异常由 Provider
   * 转成结构化 tool 消息，不中断循环。`web.search` 由 Provider 内置执行，优先级高于同名 handler。
   */
  readonly toolHandlers?: Readonly<Record<string, (argumentsJson: string) => Promise<string>>>;
  /** 家庭作用域。 */
  readonly familyId: string;
}

/** 请求内模型索引的源行（已按目录可见性谓词过滤：可见、已发布、当前 RuntimeProfile、资产完整）。 */
export interface AiModelSnapshotModel {
  /** 模型 id。 */
  readonly modelId: string;
  /** 作用域；家庭行只可能来自当前家庭。 */
  readonly scope: 'system' | 'family';
  /** 展示名。 */
  readonly name: string;
  /** 简介（可空）。 */
  readonly description: string | null;
  /** 分类（进入快照源但不进入全量索引与工具输出）。 */
  readonly category: string | null;
  /** 标签。 */
  readonly tags: readonly string[];
  /** 当前发布 revision 内容摘要。 */
  readonly revisionDigest: string;
}

/** 模型索引读取结果。 */
export interface AiModelSnapshotRead {
  /** 可见模型源行。 */
  readonly models: readonly AiModelSnapshotModel[];
  /**
   * 是否因读取上限截断了可见模型。
   *
   * @remarks 截断不是合法空结果：调用方必须显式失败，不得静默丢弃模型或生成不完整索引。
   */
  readonly truncated: boolean;
}

/** 模型索引端口（只读、请求内；实现由模型库目录投影适配，不写任何表）。 */
export interface AiModelSnapshotPort {
  /**
   * 读取当前家庭可见的已发布模型源行。
   *
   * @param scope 家庭作用域（只来自服务端会话）。
   * @returns 可见模型与截断标记。
   */
  read(scope: FamilyScope): Promise<AiModelSnapshotRead>;
}

/** Provider 成功结果。 */
export interface AiProviderSuccess {
  readonly ok: true;
  /** 模型输出文本（结构化能力为 JSON 字符串）。 */
  readonly text: string;
  /** Provider 标识。 */
  readonly provider: string;
  /** 模型名。 */
  readonly model: string;
  /** 调用版本字符串。 */
  readonly callVersion: string;
  /**
   * 结束原因（`stop`/`length`/`content_filter`/`tool_calls`）。
   *
   * @remarks `length` 表示输出被预算截断：结构化能力据此在诊断中标注截断，而不是只表现为
   * 「JSON 解析失败」。旧 Provider 适配器可能不返回该字段。
   */
  readonly finishReason?: string;
  /** token/图片用量。 */
  readonly usage: { readonly inputTokens: number; readonly outputTokens: number; readonly imageCount: number };
  /** 估算成本（微单位）。 */
  readonly costMicros: number;
  /** 网关总耗时。 */
  readonly latencyMs: number;
  /** 是否使用回退端点。 */
  readonly fallbackUsed: boolean;
}

/** Provider 失败结果（不抛异常；由服务映射为明确 Problem 错误）。 */
export interface AiProviderFailure {
  readonly ok: false;
  /** 失败分类：限流/供应故障/输出非法/未配置。 */
  readonly kind: 'rate_limited' | 'provider_error' | 'invalid_response' | 'unavailable';
  /** 可读摘要（不含正文/密钥）。 */
  readonly message: string;
  readonly latencyMs: number;
  readonly provider: string | null;
  readonly model: string | null;
  readonly callVersion: string | null;
}

/** Provider 调用结果。 */
export type AiProviderResult = AiProviderSuccess | AiProviderFailure;

/** 能力服务调用 Provider 的可选覆盖项（Prompt/输出 Schema/工具循环）。 */
export interface AiProviderCallOptions {
  /** Prompt 版本；省略时按能力默认值。 */
  readonly promptVersion?: string;
  /** 输出 JSON Schema；`null` 表示纯文本。省略时按能力默认值。 */
  readonly responseSchema?: Record<string, unknown> | null;
  /** 生成参数；省略时按能力默认值。 */
  readonly generationParams?: {
    readonly temperature?: number;
    readonly maxOutputTokens?: number;
    readonly topP?: number;
  };
  /** 工具声明；省略时 `add_item` 使用 `web.search`，其余能力不声明工具。 */
  readonly tools?: readonly LlmToolDeclaration[];
  /** 工具 handler；只有与 `tools` 同名且存在的工具才会执行。 */
  readonly toolHandlers?: Readonly<Record<string, (argumentsJson: string) => Promise<string>>>;
  /** 工具循环上限；省略时使用运行时默认值 1。 */
  readonly maxToolRounds?: number;
  /** 是否在系统提示后追加识别输出契约；省略时 `add_item` 为 true。 */
  readonly appendOutputContract?: boolean;
}

/** Provider 端口（生产为 Harness 网关适配器；测试注入 Mock，无网络）。 */
export interface AiProviderPort {
  complete(request: AiProviderRequest): Promise<AiProviderResult>;
}

/** 关键词检索端口（AI 解析后的召回通道；不可用时由能力服务显式报错，不降级）。 */
export interface AiSearchPort {
  search(input: {
    readonly familyId: string;
    readonly q: string;
    readonly limit: number;
    readonly filters?: Readonly<Record<string, unknown>>;
  }): Promise<{ readonly results: readonly SearchHit[]; readonly suggestions: readonly string[] }>;
}

/** 参考图片加载端口（识别时把媒体文件转成 data URL；生产由 media 适配，测试可注入假实现）。 */
export interface AiImageLoaderPort {
  load(familyId: string, fileId: string): Promise<{ readonly mediaType: string; readonly base64: string } | null>;
}

/** `ai_usage` 记录（每次调用一行，含失败/缓存命中）。 */
export interface AiUsageRecord {
  /** 家庭 id；系统库生成（scope='system'）为 null。 */
  readonly familyId: string | null;
  /** 作用域归因；缺省按 `familyId` 推导（null→system，否则 family）。 */
  readonly scope?: 'family' | 'system';
  readonly userId: string | null;
  readonly kind: AiCapability;
  readonly provider: string;
  readonly model: string;
  readonly callVersion: string;
  readonly inputTokens: number | null;
  readonly outputTokens: number | null;
  readonly imageCount: number;
  readonly estimatedCostMicros: number | null;
  readonly latencyMs: number | null;
  readonly status: 'ok' | 'error' | 'rate_limited' | 'disabled' | 'blocked';
  readonly cacheHit: boolean;
  readonly runId: string | null;
}

/**
 * Prompt/Schema 版本常量（参与缓存键与 callVersion；变更需提升）。
 *
 * @remarks 版本号会进入 Harness 调用版本字符串，必须遵守其字面量约束：非空且不含空白、`#`。
 * 版本段以 `#` 终止，`/` 允许出现（`clay-author/5` 这类原始版本 ID 可直接使用）；只有
 * provider/model 身份段禁止 `/`。不满足约束时网关会在发起 Provider 请求前拒绝，运行时 AI 调用
 * 被异常短路并错误计为 unknown/0。
 */
export const AI_PROMPT_VERSIONS = {
  recognize: 'recognize.v2',
  parse: 'find-parse.v1',
  answer: 'find-answer.v1',
  modelSuggestion: 'model-suggestion.v1',
} as const;

/** 模型建议采纳的最低置信度（低于该值返回 `low_confidence`，不产生建议）。 */
export const AI_MODEL_SUGGESTION_MIN_CONFIDENCE = 0.6;

/** 模型建议的 Provider 工具轮次上限（合计最多 4 次模型调用：3 轮工具 + 最终输出）。 */
export const AI_MODEL_SUGGESTION_MAX_TOOL_ROUNDS = 3;

/**
 * 输出 schema 版本（同样不得含空白、`#`；`/` 允许，见 {@link AI_PROMPT_VERSIONS}）。
 *
 * @remarks 提升到 `schema.v2`：识别输出从无字段约束的 `{type:'object'}` 改为共享
 * `RecognizedDraft` 的真实 JSON Schema，并强制英文键名；旧版本的输出从未通过校验，
 * 不存在需要兼容的历史成功草稿。
 */
export const AI_OUTPUT_SCHEMA_VERSION = 'schema.v2';

/** 各能力月度默认额度（ai_quotas 缺失时初始化；部署可通过行覆盖）。 */
export const AI_DEFAULT_MONTHLY_QUOTA: Readonly<Record<AiCapability, number>> = {
  add_item: 300,
  complete_item: 300,
  storage_advice: 120,
  'find.parse': 300,
  'find.answer': 300,
  'web.search': 100,
  'model.author': 60,
  'model.review': 300,
  'system.memory': 30,
};

/** 缓存 TTL（毫秒）：24 小时。 */
export const AI_CACHE_TTL_MS = 24 * 60 * 60 * 1_000;
