/**
 * Provider 网关契约：路由、适配器接口、重试/熔断策略与调用结果。
 *
 * 职责：定义 Harness 与 Provider 适配器之间的边界——网关负责主/备路由、重试、超时、限流、
 * 熔断、成本计量与调用版本记录；适配器只负责单个 Provider 的协议出入。
 *
 * 权威文档：`docs/architecture/implementation/model-and-ai.md` §9「Provider 路由与能力契约」；
 * 概念边界见 `docs/architecture/backend/ai-usage.md` §8「AI 网关」。
 *
 * 约束：
 * - 所有 Provider 调用只经网关；适配器不持有业务工具，不感知家庭作用域。
 * - 主 Provider → 可重试失败 → 回退 Provider 一次；内容拒绝与非法输出不触发回退。
 * - 需要原生 `tool-update` 的 Profile/Skill 在回退目标不支持时显式失败，不裁剪工具集。
 *
 * 维护归属：AI Harness 与网关（backend-platform）。
 */
import type { AiCapability } from '@guiwei/shared';

import type {
  GenerationParams,
  LlmMessage,
  LlmProviderResponse,
  LlmToolDeclaration,
  ModelPricing,
} from '../contracts/call.js';
import type { RunFailure } from '../contracts/failure.js';
import type { Clock, KillSwitch, RateLimiter, UsageSink } from '../contracts/ports.js';
import type { JsonSchema } from '../schema/json-schema.js';

/** Provider 能力声明；用于路由资格校验。 */
export interface ProviderCapabilities {
  /** 是否支持视觉输入（图片消息）。 */
  readonly vision: boolean;
  /** 是否支持 Provider 原生 `tool-update`（延迟工具激活）。 */
  readonly nativeToolUpdate: boolean;
  /**
   * 是否支持思考模式协议（`reasoning_effort`、`thinking` 开关与 `reasoning_content` 回传）。
   *
   * @remarks 未知 Provider（如 MiMo）默认关闭，避免发送 DeepSeek 专属字段；关闭时适配器同时忽略
   * 请求中的思考参数并剥离历史 `reasoningContent`，回退请求保持原 Provider 的普通协议形态。
   */
  readonly reasoning: boolean;
}

/** 单次 Provider 调用请求（适配器视角）：网关已选定模型、超时与信号。 */
export interface ProviderInvocation {
  /** 模型名；由路由决定。 */
  readonly model: string;
  /** 会话消息；已由网关做上下文剪枝。 */
  readonly messages: readonly LlmMessage[];
  /** 工具声明；空数组表示不声明工具。 */
  readonly tools: readonly LlmToolDeclaration[];
  /** 结构化输出 schema；`null` 表示纯文本输出。 */
  readonly responseSchema: JsonSchema | null;
  /** 生成参数。 */
  readonly generationParams: GenerationParams;
  /** 单次调用超时，毫秒；适配器应把该值传给传输层。 */
  readonly timeoutMs: number;
  /** 取消信号；适配器必须协作检查。 */
  readonly signal: AbortSignal;
}

/**
 * Provider 适配器接口。
 *
 * @remarks 适配器只做协议转换：构造请求、解析响应、归一错误；不重试、不路由、不计量。
 * 全部尝试由网关统一编排，保证审计与成本口径一致。
 */
export interface LlmProvider {
  /** Provider 标识（如 `deepseek`、`mimo`）；与部署配置的 Provider 名一致。 */
  readonly id: string;
  /** 能力声明；用于 `tool-update` 资格与视觉能力校验。 */
  readonly capabilities: ProviderCapabilities;
  /**
   * 执行一次调用。
   *
   * @param invocation 已装配上下文的请求。
   * @returns 标准化响应；含用量与结束原因。
   * @throws {@link import('./errors.js').ProviderError} 协议/网络/内容拒绝等失败；不得抛裸错误。
   */
  call(invocation: ProviderInvocation): Promise<LlmProviderResponse>;
}

/** Provider 端点：一个可路由的「Provider + 模型 + 单价」组合。 */
export interface ProviderEndpoint {
  /** 端点 ID（如 `deepseek-chat`）；路由表引用该值。 */
  readonly id: string;
  /** 适配器 ID；必须与已注册的 {@link LlmProvider.id} 对应。 */
  readonly providerId: string;
  /** 模型名。 */
  readonly model: string;
  /** 该模型的单价；未配置时使用零单价（只计量 token）。 */
  readonly pricing: ModelPricing;
}

/** 能力路由：某能力的主/备端点。 */
export interface CapabilityRoute {
  /** 能力 ID。 */
  readonly capability: AiCapability;
  /** 主端点 ID。 */
  readonly primaryEndpointId: string;
  /** 回退端点 ID；`null` 表示不配置回退（失败即降级）。 */
  readonly fallbackEndpointId: string | null;
}

/** 重试策略：每次端点调用内的重试；回退端点单独按同一策略执行一次。 */
export interface RetryPolicy {
  /** 单端点最大尝试次数（含首次），正整数。 */
  readonly maxAttemptsPerEndpoint: number;
  /** 首次退避等待，毫秒；按指数退避增长。 */
  readonly baseDelayMs: number;
  /** 单次退避上限，毫秒。 */
  readonly maxDelayMs: number;
}

/** 默认重试策略：网络/限流/5xx 重试一次，指数退避。 */
export const DEFAULT_RETRY_POLICY: RetryPolicy = Object.freeze({
  maxAttemptsPerEndpoint: 2,
  baseDelayMs: 200,
  maxDelayMs: 2_000,
});

/** 熔断策略：按 Provider + 能力维护在进程内。 */
export interface CircuitBreakerPolicy {
  /** 窗口内失败次数阈值；达到即打开。 */
  readonly failureThreshold: number;
  /** 统计窗口，毫秒。 */
  readonly windowMs: number;
  /** 打开持续时间，毫秒；到期后允许一次试探。 */
  readonly openMs: number;
}

/** 默认熔断策略：与设计文档示例一致（5 次/30 秒 → 60 秒）。 */
export const DEFAULT_BREAKER_POLICY: CircuitBreakerPolicy = Object.freeze({
  failureThreshold: 5,
  windowMs: 30_000,
  openMs: 60_000,
});

/** 网关运行环境；`production` 下禁止静默启用 Mock Provider。 */
export type GatewayEnvironment = 'development' | 'test' | 'production';

/** 网关构造参数。 */
export interface ProviderGatewayOptions {
  /** 运行环境；用于 Mock Provider 保护。 */
  readonly environment: GatewayEnvironment;
  /** 已注册的 Provider 适配器。 */
  readonly providers: readonly LlmProvider[];
  /** 可路由端点。 */
  readonly endpoints: readonly ProviderEndpoint[];
  /** 能力路由表。 */
  readonly routes: readonly CapabilityRoute[];
  /** 时钟；测试注入固定时钟。 */
  readonly clock: Clock;
  /** 重试策略；默认 {@link DEFAULT_RETRY_POLICY}。 */
  readonly retry?: RetryPolicy;
  /** 熔断策略；默认 {@link DEFAULT_BREAKER_POLICY}。 */
  readonly breaker?: CircuitBreakerPolicy;
  /** 部署级 kill switch。 */
  readonly killSwitch?: KillSwitch;
  /** 速率限制端口。 */
  readonly rateLimiter?: RateLimiter;
  /** 用量记录端口；每次尝试一行。 */
  readonly usageSink?: UsageSink;
  /** 显式允许在生产环境注册 Mock Provider（仅用于保护逻辑测试，生产部署禁止传入）。 */
  readonly allowMockInProduction?: boolean;
  /** 单次调用默认超时，毫秒；被请求级 `callTimeoutMs` 覆盖。 */
  readonly defaultCallTimeoutMs?: number;
}

/** 网关调用请求；一次请求可能产生主/备两次端点调用与多次重试。 */
export interface LlmCallRequest {
  /** 能力 ID；决定路由与计量归属。 */
  readonly capability: AiCapability;
  /** 会话消息（已剪枝）。 */
  readonly messages: readonly LlmMessage[];
  /** 工具声明；空数组表示不声明工具。 */
  readonly tools: readonly LlmToolDeclaration[];
  /** 输出 schema；`null` 表示纯文本。 */
  readonly responseSchema: JsonSchema | null;
  /** Prompt 版本 ID；参与调用版本。 */
  readonly promptVersion: string;
  /** 输出 Schema 版本 ID；参与调用版本。 */
  readonly outputSchemaVersion: string;
  /** 生成参数；参与调用版本。 */
  readonly generationParams: GenerationParams;
  /** 所属 Run ID；用于 `ai_usage.run_id` 与预算归因。 */
  readonly runId: string;
  /** 家庭作用域；系统级调用为 `null`。 */
  readonly familyId: string | null;
  /** 是否需要 Provider 原生 `tool-update`；为 `true` 时不满足的端点显式失败。 */
  readonly requireNativeToolUpdate: boolean;
  /** 请求级超时，毫秒；覆盖网关默认值。 */
  readonly callTimeoutMs?: number;
  /**
   * 请求级单端点最大尝试次数（含首次），1–8；缺省沿用网关 RetryPolicy。
   *
   * @remarks 评价等不应自动重试的能力可显式传 1，避免超时被放大为多次调用。
   */
  readonly maxAttempts?: number;
  /** 取消信号。 */
  readonly signal?: AbortSignal;
}

/** 单次端点尝试摘要；用于 Run 步骤与审计，不含正文。 */
export interface CallAttemptSummary {
  /** Provider 标识。 */
  readonly providerId: string;
  /** 模型名。 */
  readonly model: string;
  /** 是否为回退端点。 */
  readonly fallbackUsed: boolean;
  /** 尝试结果。 */
  readonly status: 'ok' | 'error';
  /** 失败分类码；成功省略。 */
  readonly failureCode?: string;
  /** 尝试耗时，毫秒。 */
  readonly latencyMs: number;
}

/** 网关调用成功结果。 */
export interface LlmCallSuccess {
  /** 成功标记。 */
  readonly ok: true;
  /** 标准化响应。 */
  readonly response: LlmProviderResponse;
  /** 调用版本字符串；写入 Run/用量/步骤记录。 */
  readonly callVersion: string;
  /** 实际使用的 Provider。 */
  readonly providerId: string;
  /** 实际使用的模型。 */
  readonly model: string;
  /** 是否使用回退端点。 */
  readonly fallbackUsed: boolean;
  /** 该次成功的估算成本，微单位。 */
  readonly costMicros: number;
  /** 网关内总耗时（含重试与退避），毫秒。 */
  readonly latencyMs: number;
  /** 全部尝试摘要（按发生顺序）。 */
  readonly attempts: readonly CallAttemptSummary[];
}

/** 网关调用失败结果。 */
export interface LlmCallFailure {
  /** 成功标记。 */
  readonly ok: false;
  /** 结构化失败。 */
  readonly failure: RunFailure;
  /** 已确定的调用版本；主端点未确定时为 `null`。 */
  readonly callVersion: string | null;
  /** 网关内总耗时，毫秒。 */
  readonly latencyMs: number;
  /** 全部尝试摘要。 */
  readonly attempts: readonly CallAttemptSummary[];
}

/** 网关调用结果；失败用返回值表达，不抛异常（取消与 Provider 故障都属于预期分支）。 */
export type LlmCallResult = LlmCallSuccess | LlmCallFailure;

/** Provider 网关接口；RunEngine 只依赖该端口。 */
export interface LlmGateway {
  /**
   * 执行一次能力调用（含主/备路由、重试、超时、熔断与计量）。
   *
   * @param request 调用请求。
   * @returns 成功响应或结构化失败；不抛出可恢复错误。
   */
  call(request: LlmCallRequest): Promise<LlmCallResult>;
}

/** 计算指数退避等待。 */
export function retryDelayMs(attempt: number, policy: RetryPolicy): number {
  const exponential = policy.baseDelayMs * 2 ** Math.max(0, attempt - 1);
  return Math.min(exponential, policy.maxDelayMs);
}
