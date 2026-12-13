/**
 * 从部署环境变量组装 DeepSeek 主 / MiMo 回退的默认 Provider 网关。
 *
 * 职责：读取 `AI_*` 环境变量（键名见 `docs/architecture/implementation/backend.md` §9 与 `.env.example`），
 * 构造 OpenAI 兼容适配器、主/备端点与能力路由；供 API/Worker 的 `ai` 模块装配网关时复用。
 * 运行时 AI 调用方传入 `disableFallback`（默认关闭自动回退），模型生产链路保持既有主/备路由。
 *
 * 权威文档：`docs/architecture/implementation/model-and-ai.md` §9.1「Provider 与模型」、
 * §9.2「路由与降级规则」；概念边界见 `docs/architecture/backend/ai-usage.md` §8。
 *
 * 约束：
 * - 密钥只从环境变量读取（或用 {@link Secret.fromValue} 注入已解析配置），绝不写入日志/响应；
 *   缺失必需键时抛出的错误只列出**键名**，不回显任何值。
 * - `AI_ENABLED` 关闭时返回 `null`；启用但配置不完整时启动失败，不静默降级。
 * - 业务代码不出现模型名与供应商名：模型名只来自环境变量。
 * - 真实 Provider 能力（原生 tool-update）按部署事实配置：DeepSeek 主开启、MiMo 回退关闭。
 * - 思考模式能力按 Provider 标识判定：`deepseek` 开启，MiMo 与未知 Provider 关闭，避免发送
 *   `reasoning_effort` / `thinking` / `reasoning_content` 等 DeepSeek 专属字段；自定义 OpenAI 兼容
 *   端点可在装配时通过适配器 `capabilities.reasoning` 显式开启。
 * - `AI_MODEL_AUTHOR` 只影响 `model.author`；独立作者端点不做跨模型回退（回退到 chat 模型属于
 *   静默换模型，把主供应商的作者模型名发给回退供应商也会 404），失败显式返回。
 *
 * 维护归属：AI Harness 与网关（backend-platform）。
 */
import type { AiCapability } from '@guiwei/shared';

import type { ModelPricing } from '../contracts/call.js';
import { ZERO_PRICING } from '../contracts/call.js';
import type { Clock, KillSwitch, RateLimiter, UsageSink } from '../contracts/ports.js';
import type {
  CapabilityRoute,
  CircuitBreakerPolicy,
  LlmGateway,
  LlmProvider,
  ProviderEndpoint,
  RetryPolicy,
} from './contracts.js';
import type { GatewayEnvironment } from './contracts.js';
import { createOpenAiCompatibleProvider } from './openai-compatible.js';
import type { HttpTransport } from './openai-compatible.js';
import { Secret } from './secret.js';
import { createProviderGateway } from './gateway.js';

/** AI 网关环境配置（已解析为类型化字段；密钥为不可打印包装）。 */
export interface AiGatewayEnvConfig {
  /** 部署级 AI 是否启用；关闭时所有 AI 端点不可用并显式降级。 */
  readonly enabled: boolean;
  /** 主 Provider 标识（默认 `deepseek`）。 */
  readonly primaryProviderId: string;
  /** 回退 Provider 标识；为 `null` 表示不配置回退。 */
  readonly fallbackProviderId: string | null;
  /** 主 Provider API 基地址。 */
  readonly primaryBaseUrl: string | null;
  /** 回退 Provider API 基地址；未配置回退时为 `null`。 */
  readonly fallbackBaseUrl: string | null;
  /** 主 Provider 密钥；未配置为 `null`。 */
  readonly primaryApiKey: Secret | null;
  /** 回退 Provider 密钥；未配置为 `null`。 */
  readonly fallbackApiKey: Secret | null;
  /** 文本模型名。 */
  readonly chatModel: string | null;
  /** 作者模型名；未配置时 `model.author` 复用文本模型。 */
  readonly authorModel: string | null;
  /** 视觉模型名；未配置时视觉能力不可用。 */
  readonly visionModel: string | null;
}

/** 布尔环境变量解析：`1/true/on/yes` 为真，`0/false/off/no` 为假。 */
function parseBoolean(env: Readonly<Record<string, string | undefined>>, name: string, fallback: boolean): boolean {
  const raw = env[name];
  if (raw === undefined || raw.trim().length === 0) {
    return fallback;
  }
  const normalized = raw.trim().toLowerCase();
  if (['1', 'true', 'on', 'yes'].includes(normalized)) {
    return true;
  }
  if (['0', 'false', 'off', 'no'].includes(normalized)) {
    return false;
  }
  throw new Error(`环境变量 ${name} 必须是 1/0、true/false、on/off 或 yes/no`);
}

/** 读取非空字符串；空白视为未配置。 */
function readString(env: Readonly<Record<string, string | undefined>>, name: string): string | null {
  const raw = env[name];
  if (raw === undefined) {
    return null;
  }
  const trimmed = raw.trim();
  return trimmed.length === 0 ? null : trimmed;
}

/**
 * 读取 `AI_*` 环境配置。
 *
 * @param env 环境变量表（通常为 `process.env`）。
 * @returns 类型化配置；密钥为 {@link Secret}，不可被打印或序列化。
 * @throws {@link Error} 布尔键取值非法时抛出。
 */
export function readAiGatewayEnv(env: Readonly<Record<string, string | undefined>>): AiGatewayEnvConfig {
  const enabled = parseBoolean(env, 'AI_ENABLED', true);
  const fallbackProviderId = readString(env, 'AI_PROVIDER_FALLBACK');
  const primaryApiKey = Secret.fromEnv(env, 'AI_PRIMARY_API_KEY') ?? Secret.fromEnv(env, 'AI_API_KEY') ?? null;
  const fallbackApiKey = fallbackProviderId === null ? null : (Secret.fromEnv(env, 'AI_FALLBACK_API_KEY') ?? null);
  return {
    enabled,
    primaryProviderId: readString(env, 'AI_PROVIDER_PRIMARY') ?? 'deepseek',
    fallbackProviderId,
    primaryBaseUrl: readString(env, 'AI_BASE_URL'),
    fallbackBaseUrl: readString(env, 'AI_FALLBACK_BASE_URL') ?? readString(env, 'AI_BASE_URL'),
    primaryApiKey,
    fallbackApiKey,
    chatModel: readString(env, 'AI_MODEL_CHAT'),
    authorModel: readString(env, 'AI_MODEL_AUTHOR'),
    visionModel: readString(env, 'AI_MODEL_VISION'),
  };
}

/** 组装默认网关的选项。 */
export interface CreateAiGatewayOptions {
  /** 环境变量表。 */
  readonly env: Readonly<Record<string, string | undefined>>;
  /** 主 Provider 传输层；生产为 fetch 包装，测试为假实现。 */
  readonly primaryTransport: HttpTransport;
  /** 回退 Provider 传输层；省略时复用主传输。 */
  readonly fallbackTransport?: HttpTransport;
  /** 时钟；测试注入固定时钟。 */
  readonly clock: Clock;
  /** 运行环境；生产环境禁止 Mock Provider。 */
  readonly environment: GatewayEnvironment;
  /** 文本模型单价；未配置按零单价计量（只记 token）。 */
  readonly chatPricing?: ModelPricing;
  /** 视觉模型单价；未配置按零单价计量。 */
  readonly visionPricing?: ModelPricing;
  /** 用量记录端口。 */
  readonly usageSink?: UsageSink;
  /** kill switch 端口。 */
  readonly killSwitch?: KillSwitch;
  /** 速率限制端口。 */
  readonly rateLimiter?: RateLimiter;
  /** 重试策略覆盖。 */
  readonly retry?: RetryPolicy;
  /** 熔断策略覆盖。 */
  readonly breaker?: CircuitBreakerPolicy;
  /** 单次调用默认超时，毫秒。 */
  readonly defaultCallTimeoutMs?: number;
  /**
   * 禁用能力路由的自动回退（`fallbackEndpointId=null`）。
   *
   * @remarks 运行时 AI（识别/找物）默认禁用：失败必须显式返回错误，不得用另一个 Provider
   * 掩盖失败。模型生产链路不传该选项，保持既有主/备路由策略。启用回退属于降级行为，
   * 需要用户明确批准并更新 AI 结果契约与 ADR。
   */
  readonly disableFallback?: boolean;
}

/** 视觉能力集合：需要视觉模型的 AI 能力。 */
const VISION_CAPABILITIES: ReadonlySet<AiCapability> = new Set<AiCapability>(['add_item', 'model.review']);

/**
 * 判断 Provider 是否启用思考模式协议。
 *
 * @remarks 只对已知支持该协议的 Provider 标识开启（内置能力表为 DeepSeek）；MiMo 与未知 Provider 默认关闭。
 * 能力判定按 Provider 标识而不是按请求能力，保证同一 Provider 的所有端点协议形态一致，回退端点不会
 * 收到主 Provider 的专属字段。自定义端点需要思考模式时，应在装配适配器时显式声明
 * `capabilities.reasoning`，而不是复用 DeepSeek 的标识。
 */
function supportsReasoningMode(providerId: string): boolean {
  return providerId === 'deepseek';
}

/** 全部需要路由的 AI 能力（与 `AiCapability` 枚举保持同源）。 */
const ALL_CAPABILITIES: readonly AiCapability[] = Object.freeze([
  'add_item',
  'complete_item',
  'storage_advice',
  'find.parse',
  'find.answer',
  'web.search',
  'model.author',
  'model.review',
  'system.memory',
] as const);

/**
 * 按环境变量组装默认 Provider 网关。
 *
 * @param options 环境变量、传输层、时钟与可选端口。
 * @returns 网关实例；`AI_ENABLED` 关闭时返回 `null`（调用方显式降级，不伪造成功）。
 * @throws {@link Error} AI 启用但必需配置缺失时抛出；错误信息只含环境变量键名。
 */
export function createAiGatewayFromEnv(options: CreateAiGatewayOptions): LlmGateway | null {
  const config = readAiGatewayEnv(options.env);
  if (!config.enabled) {
    return null;
  }
  const missing: string[] = [];
  if (config.primaryBaseUrl === null) {
    missing.push('AI_BASE_URL');
  }
  if (config.primaryApiKey === null) {
    missing.push('AI_PRIMARY_API_KEY（或兼容别名 AI_API_KEY）');
  }
  if (config.chatModel === null) {
    missing.push('AI_MODEL_CHAT');
  }
  if (missing.length > 0) {
    throw new Error(`AI 已启用但缺少必需配置：${missing.join('、')}（只报告键名，不读取或输出值）`);
  }
  const chatPricing = options.chatPricing ?? ZERO_PRICING;
  const visionPricing = options.visionPricing ?? ZERO_PRICING;
  const providers: LlmProvider[] = [];
  const endpoints: ProviderEndpoint[] = [];
  const routes: CapabilityRoute[] = [];
  const primary = createOpenAiCompatibleProvider({
    providerId: config.primaryProviderId,
    baseUrl: config.primaryBaseUrl as string,
    apiKey: config.primaryApiKey as Secret,
    transport: options.primaryTransport,
    capabilities: {
      vision: config.visionModel !== null,
      nativeToolUpdate: true,
      reasoning: supportsReasoningMode(config.primaryProviderId),
    },
  });
  providers.push(primary);
  const primaryChatEndpointId = `${config.primaryProviderId}:chat`;
  endpoints.push({
    id: primaryChatEndpointId,
    providerId: primary.id,
    model: config.chatModel as string,
    pricing: chatPricing,
  });
  const primaryVisionEndpointId = config.visionModel === null ? null : `${config.primaryProviderId}:vision`;
  if (primaryVisionEndpointId !== null) {
    endpoints.push({
      id: primaryVisionEndpointId,
      providerId: primary.id,
      model: config.visionModel as string,
      pricing: visionPricing,
    });
  }
  // 作者模型与文本模型不同才需要独立端点；相同时复用 chat 端点，保持既有回退策略与计费口径。
  const primaryAuthorEndpointId =
    config.authorModel === null || config.authorModel === config.chatModel
      ? null
      : `${config.primaryProviderId}:author`;
  if (primaryAuthorEndpointId !== null) {
    endpoints.push({
      id: primaryAuthorEndpointId,
      providerId: primary.id,
      model: config.authorModel as string,
      pricing: chatPricing,
    });
  }
  let fallbackChatEndpointId: string | null = null;
  let fallbackVisionEndpointId: string | null = null;
  /**
   * 回退视觉端点只在「回退与主 Provider 属于同一 provider family（provider id 相同）」时创建：
   * 视觉模型名是主供应商的事实配置，跨供应商（如 DeepSeek → MiMo）复用同一 model id 会把主模型名
   * 发到回退基地址，必然 404/无效。跨供应商缺少可验证的等价模型映射时，视觉能力不做回退，主端点
   * 失败即显式降级（`fallbackEndpointId=null`）；需要 MiMo 视觉回退时由契约补充独立
   * `AI_FALLBACK_MODEL_VISION` 后在此接入（不得靠复用 `AI_MODEL_VISION` 猜测）。
   *
   * 同 provider family 的回退复用主 Provider 实例（同一基地址/密钥/传输层），只额外登记
   * `:fallback` 端点用于视觉/文本降级；若需要不同基地址/凭据，应配置为不同 provider id
   * （避免 provider id 冲突导致路由歧义）。
   */
  // 运行时 AI 禁用自动回退时，完全不装配/校验回退配置：失败必须显式暴露，不能因为
  // 一份未启用的回退配置不完整而让可用性取决于无关键。
  const fallbackEnabled = options.disableFallback !== true;
  const sameProviderFamily =
    fallbackEnabled && config.fallbackProviderId !== null && config.fallbackProviderId === config.primaryProviderId;
  if (sameProviderFamily && config.fallbackBaseUrl !== null) {
    // 同 family 复用主 Provider 实例（同一基地址/密钥）；独立基地址/凭据会造成歧义，启动即失败。
    if (config.fallbackBaseUrl !== config.primaryBaseUrl) {
      throw new Error('AI_FALLBACK_BASE_URL 与 AI_PROVIDER_FALLBACK 同主 Provider 的配置冲突：同 Provider 回退复用主基地址；如需独立基地址请使用不同 AI_PROVIDER_FALLBACK（只报告键名）');
    }
    if (
      config.fallbackApiKey !== null &&
      config.primaryApiKey !== null &&
      config.fallbackApiKey.reveal() !== config.primaryApiKey.reveal()
    ) {
      throw new Error('AI_FALLBACK_API_KEY 与 AI_PROVIDER_FALLBACK 同主 Provider 的配置冲突：同 Provider 回退复用主密钥；如需独立密钥请使用不同 AI_PROVIDER_FALLBACK（只报告键名）');
    }
  }
  if (
    fallbackEnabled &&
    config.fallbackProviderId !== null &&
    config.fallbackBaseUrl !== null &&
    (sameProviderFamily || config.fallbackApiKey !== null)
  ) {
    if (sameProviderFamily) {
      fallbackChatEndpointId = `${primary.id}:chat:fallback`;
      endpoints.push({
        id: fallbackChatEndpointId,
        providerId: primary.id,
        model: config.chatModel as string,
        pricing: chatPricing,
      });
      if (config.visionModel !== null) {
        fallbackVisionEndpointId = `${primary.id}:vision:fallback`;
        endpoints.push({
          id: fallbackVisionEndpointId,
          providerId: primary.id,
          model: config.visionModel,
          pricing: visionPricing,
        });
      }
    } else {
      const fallbackApiKey = config.fallbackApiKey;
      if (fallbackApiKey === null) {
        throw new Error('AI_FALLBACK_API_KEY 缺失（只报告键名，不读取或输出值）');
      }
      const fallback = createOpenAiCompatibleProvider({
        providerId: config.fallbackProviderId,
        baseUrl: config.fallbackBaseUrl,
        apiKey: fallbackApiKey,
        transport: options.fallbackTransport ?? options.primaryTransport,
        capabilities: {
          // 跨供应商视觉模型映射不可假设：回退 Provider 不声明视觉能力，视觉能力不做跨供应商回退。
          vision: false,
          nativeToolUpdate: false,
          // 回退 Provider 默认不发送思考参数；仅当回退标识本身已知支持时才开启。
          reasoning: supportsReasoningMode(config.fallbackProviderId),
        },
      });
      providers.push(fallback);
      fallbackChatEndpointId = `${config.fallbackProviderId}:chat`;
      endpoints.push({
        id: fallbackChatEndpointId,
        providerId: fallback.id,
        model: config.chatModel as string,
        pricing: chatPricing,
      });
    }
  }
  for (const capability of ALL_CAPABILITIES) {
    const useVision = VISION_CAPABILITIES.has(capability) && primaryVisionEndpointId !== null;
    const useAuthor = capability === 'model.author' && primaryAuthorEndpointId !== null;
    routes.push({
      capability,
      primaryEndpointId: useAuthor
        ? (primaryAuthorEndpointId as string)
        : useVision
          ? (primaryVisionEndpointId as string)
          : primaryChatEndpointId,
      // 独立作者模型不自动回退：回退到 chat 模型是未经批准的换模型，跨供应商还会发错模型名。
      // 未配置独立作者模型时沿用既有文本回退策略。
      fallbackEndpointId: useAuthor
        ? null
        : fallbackEnabled
          ? (useVision ? fallbackVisionEndpointId : fallbackChatEndpointId)
          : null,
    });
  }
  return createProviderGateway({
    environment: options.environment,
    providers,
    endpoints,
    routes,
    clock: options.clock,
    ...(options.retry === undefined ? {} : { retry: options.retry }),
    ...(options.breaker === undefined ? {} : { breaker: options.breaker }),
    ...(options.usageSink === undefined ? {} : { usageSink: options.usageSink }),
    ...(options.killSwitch === undefined ? {} : { killSwitch: options.killSwitch }),
    ...(options.rateLimiter === undefined ? {} : { rateLimiter: options.rateLimiter }),
    ...(options.defaultCallTimeoutMs === undefined ? {} : { defaultCallTimeoutMs: options.defaultCallTimeoutMs }),
  });
}
