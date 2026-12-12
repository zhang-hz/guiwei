/**
 * AI Provider 环境配置共享契约（部署配置注册表 AI 段的机器可读形状）。
 *
 * 职责：定义 `AI_*` 环境键名、显式布尔解析、可选回退基地址（缺省回落 `AI_BASE_URL`）、
 * 模型单价键（输入/输出/图片 micros）；供后端 `EnvSchema`、Harness 网关装配
 * 与部署校验共同消费，避免各包私读 `process.env` 或使用不同默认值。
 *
 * 权威文档：`docs/architecture/implementation/backend.md` §9（部署配置注册表）、
 * `docs/architecture/implementation/data-and-api.md` §5.2（配置形状约束）、
 * `docs/architecture/implementation/model-and-ai.md` §9.1（Provider 与模型）。
 *
 * 约束：
 * - 密钥只做非空字符串形状校验，值不得出现在日志、错误或响应中；错误只报键名。
 * - `AI_FALLBACK_BASE_URL` 可选，缺省回落到 `AI_BASE_URL`（MiMo 直连时可独立配置）。
 * - 单价统一 micros：`input/output` 为「每百万 token 的 micros」，`image` 为「每张图片的 micros」；
 *   缺省 0（只计量 token/图片数，不计成本）；部署可按 Provider 覆盖。
 * - `AI_ENABLED` 关闭时网关返回 `null`（部署级 kill switch），不静默降级。
 * - `AI_*` 由本模块 `parseAiEnv` 独立解析（AI 段不在全局 `EnvSchema` 中重复定义）；部署文档按
 *   「全局 EnvSchema + AI 段」两段说明，避免双来源漂移。
 */
import { z } from 'zod';

import '../zod-config.js';

/** AI 部署配置键名（与 backend.md §9 配置注册表同行；改名必须先改文档）。 */
export const AI_ENV_KEYS = {
  /** 部署级 AI 开关；显式布尔（`0/1/true/false/on/off/yes/no`），默认开启。 */
  enabled: 'AI_ENABLED',
  /** 主 Provider 标识（默认 `deepseek`）。 */
  providerPrimary: 'AI_PROVIDER_PRIMARY',
  /** 直接回退 Provider 标识（可空；`mimo` 为 addition-only 回退）。 */
  providerFallback: 'AI_PROVIDER_FALLBACK',
  /** 主 Provider API 基地址。 */
  baseUrl: 'AI_BASE_URL',
  /** 回退 Provider API 基地址（可选；缺省回落 `AI_BASE_URL`）。 */
  fallbackBaseUrl: 'AI_FALLBACK_BASE_URL',
  /** 主 Provider 密钥（优先于兼容别名 `AI_API_KEY`）。 */
  primaryApiKey: 'AI_PRIMARY_API_KEY',
  /** 回退 Provider 密钥。 */
  fallbackApiKey: 'AI_FALLBACK_API_KEY',
  /** 兼容别名：等同于 `AI_PRIMARY_API_KEY`。 */
  apiKey: 'AI_API_KEY',
  /** 文本模型名（按 Provider）。 */
  modelChat: 'AI_MODEL_CHAT',
  /**
   * 作者模型名（按 Provider；可选）。
   *
   * @remarks 只影响 `model.author`；未配置时作者复用 `AI_MODEL_CHAT` 的模型。
   * 作者模型独立路由时不自动回退到其它模型，避免静默换模型。
   */
  modelAuthor: 'AI_MODEL_AUTHOR',
  /** 视觉模型名（按 Provider；未配置时视觉能力不可用）。 */
  modelVision: 'AI_MODEL_VISION',
  /** 嵌入/向量模型名（按 Provider；未配置时语义检索不可用）。 */
  modelEmbed: 'AI_MODEL_EMBED',
  /**
   * 作者首次调用（规划/理解，尚无工具结果）的思考强度覆盖（`low|high|max`）。
   *
   * @remarks 只影响 `model.author` 的 `phase=plan` 调用；未配置时使用作者 Profile 的 `max`。
   * 作者全流程固定 `max`，该键只作为显式覆盖入口；评价模型不读取该键；
   * Provider 不支持思考协议时适配器不会发送该参数。
   */
  authorPlanReasoningEffort: 'AI_AUTHOR_PLAN_REASONING_EFFORT',
  /**
   * 作者收到工具结果后调用（写源码/修正）的思考强度覆盖（`low|high|max`）。
   *
   * @remarks 只影响 `model.author` 的 `phase=tool` 调用；未配置时使用作者 Profile 的 `max`。
   * 默认不做工具轮降档；思考与正文共享输出预算，预算按 max 思考预留。
   */
  authorToolReasoningEffort: 'AI_AUTHOR_TOOL_REASONING_EFFORT',
  /**
   * 作者思考强度的兼容覆盖键（`low|high|max`）。
   *
   * @remarks 保留用于既有部署：未设置 plan/tool 专用键时同时作用于两个阶段；
   * 专用键优先。新部署应使用 `AI_AUTHOR_PLAN_REASONING_EFFORT`/`AI_AUTHOR_TOOL_REASONING_EFFORT`。
   */
  authorReasoningEffort: 'AI_AUTHOR_REASONING_EFFORT',
  /**
   * 作者单次输出 token 上限覆盖。
   *
   * @remarks 思考与正文共享该上限（Provider 的 `max_tokens` 同时覆盖 reasoning 与正文）；
   * 未配置时使用作者 Profile 默认 384000。上限 384000 对应 Provider 当前最大输出预算。
   */
  authorMaxOutputTokens: 'AI_AUTHOR_MAX_OUTPUT_TOKENS',
  /**
   * 评价单次输出 token 上限覆盖。
   *
   * @remarks 评价输出是结构化 JSON；思考若被 Provider 开启会与正文共享该上限。
   * 未配置时使用评价 Profile 默认 384000。上限 384000 允许部署按实际输出覆盖。
   */
  evaluationMaxOutputTokens: 'AI_EVALUATION_MAX_OUTPUT_TOKENS',
  /** 输入 token 单价（micros / 百万 token）。 */
  priceInput: 'AI_MODEL_PRICE_INPUT_MICROS_PER_MILLION_TOKENS',
  /** 输出 token 单价（micros / 百万 token）。 */
  priceOutput: 'AI_MODEL_PRICE_OUTPUT_MICROS_PER_MILLION_TOKENS',
  /** 图片单价（micros / 张）。 */
  priceImage: 'AI_MODEL_PRICE_IMAGE_MICROS',
} as const;

/** 显式布尔解析：`1/true/on/yes` 为真，`0/false/off/no` 为假；其他值 422/启动失败。 */
export const AiEnvBooleanSchema = z
  .enum(['0', '1', 'true', 'false', 'on', 'off', 'yes', 'no'])
  .transform((value) => ['1', 'true', 'on', 'yes'].includes(value));

/** AI 环境配置段 schema（对已选出的 `AI_*` 键做形状校验；键均可选）。 */
export const AiEnvSchema = z.strictObject({
  /** 部署级 AI 开关（显式布尔字符串）。 */
  AI_ENABLED: AiEnvBooleanSchema.optional(),
  /** 主 Provider 标识。 */
  AI_PROVIDER_PRIMARY: z.string().min(1).max(40).optional(),
  /** 回退 Provider 标识。 */
  AI_PROVIDER_FALLBACK: z.string().min(1).max(40).optional(),
  /** 主 Provider 基地址。 */
  AI_BASE_URL: z.url().optional(),
  /** 回退 Provider 基地址（可选；缺省回落主基地址）。 */
  AI_FALLBACK_BASE_URL: z.url().optional(),
  /** 主 Provider 密钥（形状校验，值不落日志）。 */
  AI_PRIMARY_API_KEY: z.string().min(1).optional(),
  /** 回退 Provider 密钥。 */
  AI_FALLBACK_API_KEY: z.string().min(1).optional(),
  /** 主 Provider 密钥兼容别名。 */
  AI_API_KEY: z.string().min(1).optional(),
  /** 文本模型名。 */
  AI_MODEL_CHAT: z.string().min(1).max(120).optional(),
  /** 作者模型名（可选；未配置时作者复用文本模型）。 */
  AI_MODEL_AUTHOR: z.string().min(1).max(120).optional(),
  /** 视觉模型名。 */
  AI_MODEL_VISION: z.string().min(1).max(120).optional(),
  /** 嵌入/向量模型名。 */
  AI_MODEL_EMBED: z.string().min(1).max(120).optional(),
  /** 作者首次调用思考强度覆盖；与 Harness `LlmReasoningEffort` 取值一致。 */
  AI_AUTHOR_PLAN_REASONING_EFFORT: z.enum(['low', 'high', 'max']).optional(),
  /** 作者工具结果后调用思考强度覆盖；与 Harness `LlmReasoningEffort` 取值一致。 */
  AI_AUTHOR_TOOL_REASONING_EFFORT: z.enum(['low', 'high', 'max']).optional(),
  /** 作者思考强度兼容覆盖键；专用键未配置时作用于两个阶段。 */
  AI_AUTHOR_REASONING_EFFORT: z.enum(['low', 'high', 'max']).optional(),
  /** 作者单次输出 token 上限；思考与正文共享该预算。 */
  AI_AUTHOR_MAX_OUTPUT_TOKENS: z.coerce.number().int().min(1).max(384_000).optional(),
  /** 评价单次输出 token 上限；结构化 JSON 与可能共享预算的思考必须容纳在内。 */
  AI_EVALUATION_MAX_OUTPUT_TOKENS: z.coerce.number().int().min(1).max(384_000).optional(),
  /** 输入 token 单价（micros / 百万 token，非负整数）。 */
  AI_MODEL_PRICE_INPUT_MICROS_PER_MILLION_TOKENS: z.coerce.number().int().min(0).optional(),
  /** 输出 token 单价（micros / 百万 token，非负整数）。 */
  AI_MODEL_PRICE_OUTPUT_MICROS_PER_MILLION_TOKENS: z.coerce.number().int().min(0).optional(),
  /** 图片单价（micros / 张，非负整数）。 */
  AI_MODEL_PRICE_IMAGE_MICROS: z.coerce.number().int().min(0).optional(),
});
/** {@link AiEnvSchema} 的输入类型（原始字符串环境）。 */
export type AiEnvSection = z.input<typeof AiEnvSchema>;

/** 模型单价（micros）；与 Harness `ModelPricing` 字段一一对应。 */
export const AI_MODEL_PRICE_DEFAULTS = {
  /** 输入 token 单价：micros / 百万 token。 */
  inputMicrosPerMillionTokens: 0,
  /** 输出 token 单价：micros / 百万 token。 */
  outputMicrosPerMillionTokens: 0,
  /** 图片单价：micros / 张。 */
  imageMicrosPerImage: 0,
} as const;

/** 解析后的 AI 部署配置（密钥为原始字符串，仅限服务端内存；调用方不得打印）。 */
export interface ResolvedAiEnv {
  /** 部署级 AI 是否启用（默认 true）。 */
  readonly enabled: boolean;
  /** 主 Provider 标识（默认 `deepseek`）。 */
  readonly primaryProvider: string;
  /** 回退 Provider 标识；未配置为 `null`。 */
  readonly fallbackProvider: string | null;
  /** 主 Provider 基地址；未配置为 `null`。 */
  readonly baseUrl: string | null;
  /** 回退 Provider 基地址（显式值，未配置为 `null`）。 */
  readonly fallbackBaseUrl: string | null;
  /** 生效的回退基地址：显式配置 ?? `AI_BASE_URL`。 */
  readonly effectiveFallbackBaseUrl: string | null;
  /** 主 Provider 密钥（`AI_PRIMARY_API_KEY` ?? `AI_API_KEY`）。 */
  readonly primaryApiKey: string | null;
  /** 回退 Provider 密钥。 */
  readonly fallbackApiKey: string | null;
  /** 文本模型名。 */
  readonly modelChat: string | null;
  /** 作者模型名；`null` 表示复用文本模型。 */
  readonly modelAuthor: string | null;
  /** 视觉模型名。 */
  readonly modelVision: string | null;
  /** 嵌入/向量模型名。 */
  readonly modelEmbed: string | null;
  /**
   * 作者首次调用思考强度；`null` 表示未配置（作者 Profile 使用默认 `max`）。
   *
   * @remarks 与 Harness `LlmReasoningEffort` 的 `low|high|max` 取值一致；只对 `model.author` 生效。
   * 兼容键 `AI_AUTHOR_REASONING_EFFORT` 在专用键未配置时作为回退值。
   */
  readonly authorPlanReasoningEffort: 'low' | 'high' | 'max' | null;
  /**
   * 作者工具结果后调用思考强度；`null` 表示未配置（作者 Profile 使用默认 `max`）。
   *
   * @remarks 与 Harness `LlmReasoningEffort` 的 `low|high|max` 取值一致；只对 `model.author` 生效。
   * 兼容键 `AI_AUTHOR_REASONING_EFFORT` 在专用键未配置时作为回退值。
   */
  readonly authorToolReasoningEffort: 'low' | 'high' | 'max' | null;
  /**
   * 作者单次输出 token 上限；`null` 表示使用作者 Profile 默认值（384000）。
   *
   * @remarks 思考与正文共享该预算，必须容纳 max 思考与完整源码。
   */
  readonly authorMaxOutputTokens: number | null;
  /**
   * 评价单次输出 token 上限；`null` 表示使用评价 Profile 默认值（384000）。
   *
   * @remarks 结构化评价 JSON 与可能共享预算的思考必须容纳在内。
   */
  readonly evaluationMaxOutputTokens: number | null;
  /** 模型单价（micros；默认 0）。 */
  readonly prices: {
    /** 输入 token 单价：micros / 百万 token。 */
    readonly inputMicrosPerMillionTokens: number;
    /** 输出 token 单价：micros / 百万 token。 */
    readonly outputMicrosPerMillionTokens: number;
    /** 图片单价：micros / 张。 */
    readonly imageMicrosPerImage: number;
  };
}

/** 只挑出 `AI_*` 键，避免把整个 `process.env` 传入 schema。 */
function pickAiEnv(env: Readonly<Record<string, string | undefined>>): Record<string, string> {
  const picked: Record<string, string> = {};
  for (const key of Object.values(AI_ENV_KEYS)) {
    const value = env[key];
    if (value !== undefined && value.trim().length > 0) {
      picked[key] = value.trim();
    }
  }
  return picked;
}

/**
 * 解析 AI 部署配置。
 *
 * @param env 环境变量表（通常为 `process.env`）。
 * @returns 类型化配置；密钥保持字符串（仅服务端内存使用）。
 * @throws Error 形状非法时抛出，错误信息只列键名与校验原因，不回显任何值。
 */
export function parseAiEnv(env: Readonly<Record<string, string | undefined>>): ResolvedAiEnv {
  const parsed = AiEnvSchema.safeParse(pickAiEnv(env));
  if (!parsed.success) {
    const keyNames = [
      ...new Set(parsed.error.issues.map((issue) => String(issue.path[0] ?? 'AI_*'))),
    ].join(', ');
    throw new Error(`AI 环境配置非法：${keyNames}（不显示具体值）`);
  }
  const section = parsed.data;
  const baseUrl = section.AI_BASE_URL ?? null;
  const fallbackBaseUrl = section.AI_FALLBACK_BASE_URL ?? null;
  // 兼容既有部署：旧键只在阶段专用键未配置时生效；新部署应使用阶段专用键。
  const legacyReasoningEffort = section.AI_AUTHOR_REASONING_EFFORT ?? null;
  return {
    enabled: section.AI_ENABLED ?? true,
    primaryProvider: section.AI_PROVIDER_PRIMARY ?? 'deepseek',
    fallbackProvider: section.AI_PROVIDER_FALLBACK ?? null,
    baseUrl,
    fallbackBaseUrl,
    effectiveFallbackBaseUrl: fallbackBaseUrl ?? baseUrl,
    primaryApiKey: section.AI_PRIMARY_API_KEY ?? section.AI_API_KEY ?? null,
    fallbackApiKey: section.AI_FALLBACK_API_KEY ?? null,
    modelChat: section.AI_MODEL_CHAT ?? null,
    modelAuthor: section.AI_MODEL_AUTHOR ?? null,
    modelVision: section.AI_MODEL_VISION ?? null,
    modelEmbed: section.AI_MODEL_EMBED ?? null,
    authorPlanReasoningEffort:
      section.AI_AUTHOR_PLAN_REASONING_EFFORT ?? legacyReasoningEffort,
    authorToolReasoningEffort:
      section.AI_AUTHOR_TOOL_REASONING_EFFORT ?? legacyReasoningEffort,
    authorMaxOutputTokens: section.AI_AUTHOR_MAX_OUTPUT_TOKENS ?? null,
    evaluationMaxOutputTokens: section.AI_EVALUATION_MAX_OUTPUT_TOKENS ?? null,
    prices: {
      inputMicrosPerMillionTokens:
        section.AI_MODEL_PRICE_INPUT_MICROS_PER_MILLION_TOKENS ??
        AI_MODEL_PRICE_DEFAULTS.inputMicrosPerMillionTokens,
      outputMicrosPerMillionTokens:
        section.AI_MODEL_PRICE_OUTPUT_MICROS_PER_MILLION_TOKENS ??
        AI_MODEL_PRICE_DEFAULTS.outputMicrosPerMillionTokens,
      imageMicrosPerImage:
        section.AI_MODEL_PRICE_IMAGE_MICROS ?? AI_MODEL_PRICE_DEFAULTS.imageMicrosPerImage,
    },
  };
}
