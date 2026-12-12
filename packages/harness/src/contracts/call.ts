/**
 * 模型调用契约：消息、工具声明、生成参数、调用版本与用量。
 *
 * 职责：定义 Harness 与 Provider 适配器之间的最小传输契约，以及不可变「调用版本」的构造与序列化；
 * 让缓存键、评测报告、审计与成本归因引用同一个版本字符串。
 *
 * 权威文档：`docs/architecture/implementation/model-and-ai.md` §9.3「调用版本」、§10.1「计量」；
 * 概念边界见 `docs/architecture/backend/ai-usage.md` §5、§8、§10。
 *
 * 约束：
 * - 调用版本一旦发布不可改写含义；新增版本使用新 ID，旧 ID 继续可审计。
 * - 调用版本身份段（provider/model）不含 `/`；Prompt/Schema 版本保留注册表原始值并允许 `/`，
 *   解析时先按首个 `#` 切段、再按首个 `/` 切身份，版本段始终以 `#` 终止。
 * - 本契约不包含密钥、Base URL、上游原始响应；Provider 适配器负责协议细节。
 * - 消息内容属于模型上下文，不得写入日志全文；日志只记录角色、长度、工具名等摘要。
 *
 * 维护归属：AI Harness 与网关（backend-platform）。
 */
import type { AiCallStatus } from '@guiwei/shared';

import type { JsonSchema } from '../schema/json-schema.js';

/** 会话消息角色；与 OpenAI 兼容协议的 role 对齐。 */
export type LlmRole = 'system' | 'user' | 'assistant' | 'tool';

/**
 * 模型提议的工具调用。
 *
 * @remarks `argumentsJson` 保留模型原始 JSON 文本，供解析失败时回填结构化错误；
 * Harness 解析成功后才交给 ToolRegistry 校验入参，模型不能直接执行工具。
 */
export interface LlmToolCall {
  /** Provider 侧调用 ID；工具结果消息据此与调用配对。 */
  readonly id: string;
  /** 工具名；命名空间由 Harness 静态授权，不信任模型输入。 */
  readonly name: string;
  /** 模型生成的 JSON 文本；可能不是合法 JSON，由 Harness 校验。 */
  readonly argumentsJson: string;
}

/**
 * 多模态消息分片。
 *
 * @remarks 图片只以 data URL 分片形式随请求传递（由媒体模块完成重编码、去 EXIF、限制长边）；
 * 分片不得进入日志、错误或持久化字段。
 */
export type LlmContentPart =
  | { readonly type: 'text'; readonly text: string }
  | { readonly type: 'image'; readonly mediaType: string; readonly base64: string };

/**
 * 单条会话消息。
 *
 * @remarks `toolCalls` 只出现在 assistant 消息；`toolCallId` 只出现在 tool 消息。
 * 工具结果内容在进入上下文前已按 retention 剪枝，canonical value 另存 artifact。
 * `parts` 仅用于视觉输入的用户消息；存在时 `content` 仍保留文本摘要供审计与剪枝使用。
 */
export interface LlmMessage {
  /** 消息角色。 */
  readonly role: LlmRole;
  /** 文本内容；tool 消息为工具 content 摘要。 */
  readonly content: string;
  /** 多模态分片（仅视觉输入使用）；省略时按纯文本处理。 */
  readonly parts?: readonly LlmContentPart[];
  /** assistant 提议的工具调用（可为空）。 */
  readonly toolCalls?: readonly LlmToolCall[];
  /** tool 消息对应的调用 ID。 */
  readonly toolCallId?: string;
  /**
   * assistant 消息的思维链原文（Provider 的 `reasoning_content`）。
   *
   * @remarks 思考模式 + `tools` 的会话中，后续轮次必须原样回传上一轮思维链，否则 DeepSeek 返回 400；
   * 适配器只在支持思考协议的 Provider 上发送该字段。思维链不进入日志与用量；作者 Run 的检查点只
   * 保存会话摘要，不落思维链正文。
   */
  readonly reasoningContent?: string;
}

/**
 * 思考强度档位；对应 OpenAI 兼容协议的 `reasoning_effort`。
 *
 * @remarks 由请求契约表达，实际是否发送由 Provider 能力声明决定；调用版本用 `e=<档位>` 记录。
 */
export type LlmReasoningEffort = 'low' | 'high' | 'max';

/** 模型可见的工具声明；由 ToolDefinition 的注册契约转换而来。 */
export interface LlmToolDeclaration {
  /** 工具名（与 `${namespace}.${name}` 中的 name 一致）。 */
  readonly name: string;
  /** 模型可读的一句话用途说明。 */
  readonly description: string;
  /** 入参 schema；模型据此生成 arguments。 */
  readonly inputSchema: JsonSchema;
}

/** 生成参数；参与调用版本，不参与路由决策。 */
export interface GenerationParams {
  /** 采样温度，0–2；省略表示 Provider 默认。思考模式下 Provider 通常忽略该值。 */
  readonly temperature?: number;
  /** 最大输出 token 数；省略表示 Provider 默认。 */
  readonly maxOutputTokens?: number;
  /** 核采样阈值，0–1；省略表示 Provider 默认。 */
  readonly topP?: number;
  /** 思考强度；仅在 Provider 声明支持思考协议时发送，省略表示 Provider 默认。 */
  readonly reasoningEffort?: LlmReasoningEffort;
  /**
   * 是否显式开启/关闭思考模式。
   *
   * @remarks 省略表示不发送开关；`false` 时不会同时发送 `reasoningEffort`，避免开关与强度冲突。
   */
  readonly thinkingEnabled?: boolean;
}

/** 调用版本构成：Provider + 模型 + Prompt 版本 + 输出 Schema 版本 + 生成参数。 */
export interface CallVersionDescriptor {
  /** Provider 标识（如 `deepseek`、`mimo`）；不得为空，且不含空白、`#`、`/`。 */
  readonly provider: string;
  /** 模型名（如 `deepseek-chat`）；不得为空，且不含空白、`#`、`/`。 */
  readonly model: string;
  /**
   * Prompt 版本 ID；版本化资源由 `ai` 模块维护，Harness 只记录原始值。
   *
   * @remarks 允许 `/`（如 `clay-author/5`）；不得含空白与 `#`。序列化不做字符替换，
   * 保证 `ai_usage.call_version` 与版本注册表、评测证据引用同一个版本 ID。
   */
  readonly promptVersion: string;
  /** 输出 Schema 版本 ID；与 Prompt 版本一起参与缓存键与评测绑定，允许字符同 `promptVersion`。 */
  readonly outputSchemaVersion: string;
  /** 生成参数；序列化时按键名排序，保证同一版本得到同一字符串。 */
  readonly generationParams: GenerationParams;
}

/**
 * 身份字段（Provider/模型）约束：非空，且不含空白、`#`、`/`。
 *
 * @remarks `#` 是调用版本的段分隔符，`/` 是 provider 与 model 的分隔符；
 * 这两个字符出现在身份字段会让版本字符串无法唯一解析。
 */
function assertIdentityPart(field: string, value: string): void {
  if (value.length === 0 || /[#/\s]/.test(value)) {
    throw new Error(`调用版本字段 ${field} 必须非空且不含空白、#、/`);
  }
}

/**
 * 版本字段（Prompt/Schema）约束：非空，且不含空白、`#`。
 *
 * @remarks 允许 `/`：版本段以 `#` 终止，`/` 不会与身份段的 provider/model 分隔符混淆，
 * 因此 `clay-author/5` 这类注册表原始版本 ID 可直接进入调用版本，不做 sanitize。
 */
function assertVersionPart(field: string, value: string): void {
  if (value.length === 0 || /[#\s]/.test(value)) {
    throw new Error(`调用版本字段 ${field} 必须非空且不含空白、#`);
  }
}

/** 生成参数的稳定序列化：按键名排序，省略未设置项。 */
function serializeGenerationParams(params: GenerationParams): string {
  const entries: [string, number | string][] = [];
  if (params.temperature !== undefined) {
    entries.push(['t', params.temperature]);
  }
  if (params.maxOutputTokens !== undefined) {
    entries.push(['m', params.maxOutputTokens]);
  }
  if (params.topP !== undefined) {
    entries.push(['p', params.topP]);
  }
  if (params.reasoningEffort !== undefined) {
    entries.push(['e', params.reasoningEffort]);
  }
  if (params.thinkingEnabled !== undefined) {
    entries.push(['th', params.thinkingEnabled ? 1 : 0]);
  }
  return entries
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([key, value]) => `${key}=${String(value)}`)
    .join(',');
}

/**
 * 生成不可变调用版本字符串。
 *
 * @param descriptor Provider、模型、Prompt/Schema 版本与生成参数。
 * @returns 形如 `cv1:deepseek/deepseek-chat#p=clay-author/5#s=clay-author-tools/1#g=m=2048,t=0.2` 的稳定字符串；
 * 身份段以 `/` 分隔 provider/model，版本段以 `#` 分隔并保留注册表原始值（允许 `/`）；
 * 设置思考参数时附带 `e=<low|high|max>` 与 `th=<1|0>`，用于让审计区分思考配置；
 * 写入 `runs.call_version`、`ai_usage.call_version`、缓存键与评测报告。
 * @throws {@link Error} 身份字段为空或含空白/`#`/`/`、版本字段为空或含空白/`#` 时抛出
 * （配置错误应在启动/请求边界暴露）。
 */
export function serializeCallVersion(descriptor: CallVersionDescriptor): string {
  assertIdentityPart('provider', descriptor.provider);
  assertIdentityPart('model', descriptor.model);
  assertVersionPart('promptVersion', descriptor.promptVersion);
  assertVersionPart('outputSchemaVersion', descriptor.outputSchemaVersion);
  const params = serializeGenerationParams(descriptor.generationParams);
  return `cv1:${descriptor.provider}/${descriptor.model}#p=${descriptor.promptVersion}#s=${descriptor.outputSchemaVersion}#g=${params}`;
}

/** 模型结束原因；`stop` 为正常完成，`tool_calls` 表示需要继续执行工具。 */
export type LlmFinishReason = 'stop' | 'tool_calls' | 'length' | 'content_filter';

/** 单次模型调用的用量（token/图片）；用于计量与成本估算。 */
export interface LlmUsage {
  /** 输入 token 数，非负整数。 */
  readonly inputTokens: number;
  /** 输出 token 数，非负整数。 */
  readonly outputTokens: number;
  /** 图片数量（视觉能力），非负整数。 */
  readonly imageCount: number;
  /** 思考 token 数（Provider 返回时记录，非负整数）。 */
  readonly reasoningTokens?: number;
}

/** 零用量常量；Provider 未返回用量时显式记 0，不猜测。 */
export const EMPTY_LLM_USAGE: LlmUsage = Object.freeze({
  inputTokens: 0,
  outputTokens: 0,
  imageCount: 0,
});

/**
 * 累加两次用量。
 *
 * @param left 已有用量。
 * @param right 新增用量。
 * @returns 新的冻结用量对象，各字段为两者之和。
 */
export function addLlmUsage(left: LlmUsage, right: LlmUsage): LlmUsage {
  const reasoningTokens =
    left.reasoningTokens === undefined && right.reasoningTokens === undefined
      ? undefined
      : (left.reasoningTokens ?? 0) + (right.reasoningTokens ?? 0);
  return Object.freeze({
    inputTokens: left.inputTokens + right.inputTokens,
    outputTokens: left.outputTokens + right.outputTokens,
    imageCount: left.imageCount + right.imageCount,
    ...(reasoningTokens === undefined ? {} : { reasoningTokens }),
  });
}

/** Provider 成功返回的标准化响应。 */
export interface LlmProviderResponse {
  /** 助手文本；工具调用回合可能为空串。 */
  readonly text: string;
  /** 提议的工具调用；串行执行由 Harness 保证。 */
  readonly toolCalls: readonly LlmToolCall[];
  /** 结束原因；`length`/`content_filter` 视为不完整或拒绝，不假装成功。 */
  readonly finishReason: LlmFinishReason;
  /** 该次调用用量。 */
  readonly usage: LlmUsage;
  /** Provider 实际使用的模型名（回退时与请求不同）。 */
  readonly model: string;
  /** Provider 响应 JSON 的 `id`；用于排查，不含密钥与正文。 */
  readonly requestId?: string;
  /** Provider 请求 ID；用于排查，不含密钥与正文。 */
  readonly providerRequestId?: string;
  /** 从发起请求到收到响应头的耗时（毫秒）。 */
  readonly headersMs?: number;
  /**
   * 思维链原文（Provider 的 `reasoning_content`）；仅思考模式响应存在。
   *
   * @remarks 调用方必须把它写回 assistant 消息，供带 `tools` 的后续轮次原样回传；
   * 不得写入日志或用量；作者 Run 的检查点只保存会话摘要，不落思维链正文。
   */
  readonly reasoningContent?: string;
}

/** 模型单价（微单位）；单价由部署配置维护，代码不写死真实价格。 */
export interface ModelPricing {
  /** 每百万输入 token 的微单位成本，非负。 */
  readonly inputMicrosPerMillionTokens: number;
  /** 每百万输出 token 的微单位成本，非负。 */
  readonly outputMicrosPerMillionTokens: number;
  /** 每张图片的微单位成本，非负；纯文本能力填 0。 */
  readonly imageMicrosPerImage: number;
}

/** 未配置单价时的零单价；只计量 token，不虚报成本。 */
export const ZERO_PRICING: ModelPricing = Object.freeze({
  inputMicrosPerMillionTokens: 0,
  outputMicrosPerMillionTokens: 0,
  imageMicrosPerImage: 0,
});

/**
 * 估算单次调用成本（微单位）。
 *
 * @param usage 该次用量。
 * @param pricing 模型单价；未配置时使用 {@link ZERO_PRICING}。
 * @returns 四舍五入到微单位的成本，非负整数；写入 `ai_usage.estimated_cost_micros` 与 Run 预算。
 */
export function estimateCostMicros(usage: LlmUsage, pricing: ModelPricing): number {
  const cost =
    (usage.inputTokens * pricing.inputMicrosPerMillionTokens) / 1_000_000 +
    (usage.outputTokens * pricing.outputMicrosPerMillionTokens) / 1_000_000 +
    usage.imageCount * pricing.imageMicrosPerImage;
  return Math.max(0, Math.round(cost));
}

/** 一次 Provider 调用的计量记录；由 Host 注入的 UsageSink 落 `ai_usage`（每次尝试一行）。 */
export interface AiUsageRecord {
  /** 能力 ID；与 `ai_usage.kind` 同源。 */
  readonly capability: string;
  /** Provider 标识。 */
  readonly provider: string;
  /** 模型名。 */
  readonly model: string;
  /** 调用版本字符串；见 {@link serializeCallVersion}。 */
  readonly callVersion: string;
  /** 调用结果状态；与 `ai_usage.status` 同源。 */
  readonly status: AiCallStatus;
  /** 是否因主 Provider 失败而使用回退；成功的回退尝试记 `true`。 */
  readonly fallbackUsed: boolean;
  /** 该次尝试用量。 */
  readonly usage: LlmUsage;
  /** 端到端时延，毫秒；非负整数。 */
  readonly latencyMs: number;
  /** 估算成本，微单位；缓存命中或失败尝试为 0。 */
  readonly estimatedCostMicros: number;
  /** 触发 Run ID；用于归因。 */
  readonly runId: string;
  /** 家庭作用域 ID；系统级调用为 null。 */
  readonly familyId: string | null;
  /** 失败分类码；成功尝试省略。 */
  readonly failureCode?: string;
  /** Provider 请求 ID；不含正文。 */
  readonly providerRequestId?: string;
}
