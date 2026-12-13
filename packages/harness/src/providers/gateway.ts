/**
 * Provider 网关：唯一外发出口的路由、重试、超时、限流、熔断与计量实现。
 *
 * 职责：按能力选择主/备 Provider 端点；只对网络/超时/限流/5xx 重试与切换回退；
 * 内容拒绝与非法输出不盲目重试；每次尝试记录 `ai_usage`；汇总调用版本与结构化失败。
 *
 * 权威文档：`docs/architecture/implementation/model-and-ai.md` §9「Provider 路由与能力契约」、
 * §11.1「失败分类」；概念边界见 `docs/architecture/backend/ai-usage.md` §8「AI 网关」。
 *
 * 关键不变量：
 * 1. 所有外部模型调用都经过本网关；适配器不重试、不路由、不计费。
 * 2. 回退只发生一次；主端点不可重试失败（内容拒绝/鉴权/参数）不触发回退。
 * 3. 需要原生 `tool-update` 的能力在不支持的端点显式失败，不裁剪工具集静默降级。
 * 4. 熔断按「Provider + 能力」进程内维护；打开期间快速失败，不排队、不重试。
 * 5. 错误与用量记录不含密钥、上游正文、Prompt 全文。
 *
 * 维护归属：AI Harness 与网关（backend-platform）。
 */
import type { AiCallStatus, AiCapability } from '@guiwei/shared';

import type { LlmMessage } from '../contracts/call.js';
import { estimateCostMicros, serializeCallVersion } from '../contracts/call.js';
import type { RunFailure } from '../contracts/failure.js';
import { createFailure } from '../contracts/failure.js';
import type { Clock } from '../contracts/ports.js';
import type {
  CallAttemptSummary,
  CapabilityRoute,
  CircuitBreakerPolicy,
  LlmCallFailure,
  LlmCallRequest,
  LlmCallResult,
  LlmCallSuccess,
  LlmGateway,
  LlmProvider,
  ProviderEndpoint,
  ProviderGatewayOptions,
  RetryPolicy,
} from './contracts.js';
import {
  DEFAULT_BREAKER_POLICY,
  DEFAULT_RETRY_POLICY,
  retryDelayMs,
} from './contracts.js';
import { ProviderError } from './errors.js';
import type { ProviderErrorKind } from './errors.js';
import { EMPTY_LLM_USAGE } from '../contracts/call.js';

/** 默认单次调用超时：分钟级生产任务与运行时快速能力的折中值，按请求覆盖。 */
const DEFAULT_CALL_TIMEOUT_MS = 60_000;

/** 熔断器状态：窗口内失败时间戳 + 打开时刻 + 半开标记。 */
interface BreakerState {
  readonly failures: number[];
  openedAtMs: number | null;
  halfOpen: boolean;
}

/**
 * 进程内熔断器（Provider + 能力维度）。
 *
 * @remarks 失败计数只在可重试的服务端类失败时累加；内容拒绝不污染 Provider 健康度。
 */
class CircuitBreaker {
  private readonly states = new Map<string, BreakerState>();

  public constructor(
    private readonly policy: CircuitBreakerPolicy,
    private readonly clock: Clock,
  ) {}

  /** 是否允许调用；打开超过 `openMs` 后允许一次半开试探。 */
  public canCall(key: string): boolean {
    const state = this.states.get(key);
    if (state === undefined || state.openedAtMs === null) {
      return true;
    }
    const now = this.clock.now().getTime();
    if (now - state.openedAtMs >= this.policy.openMs) {
      state.halfOpen = true;
      return true;
    }
    return false;
  }

  /** 记录成功：关闭熔断并清空窗口。 */
  public recordSuccess(key: string): void {
    this.states.set(key, { failures: [], openedAtMs: null, halfOpen: false });
  }

  /** 记录一次可重试失败；达到阈值或半开失败时打开。 */
  public recordFailure(key: string): void {
    const now = this.clock.now().getTime();
    const state = this.states.get(key) ?? { failures: [], openedAtMs: null, halfOpen: false };
    if (state.halfOpen) {
      state.openedAtMs = now;
      state.halfOpen = false;
      state.failures.length = 0;
      this.states.set(key, state);
      return;
    }
    state.failures.push(now);
    const windowStart = now - this.policy.windowMs;
    while (state.failures.length > 0 && (state.failures[0] as number) < windowStart) {
      state.failures.shift();
    }
    if (state.failures.length >= this.policy.failureThreshold) {
      state.openedAtMs = now;
    }
    this.states.set(key, state);
  }
}

/** 校验重试策略。 */
function assertRetryPolicy(policy: RetryPolicy): void {
  if (!Number.isInteger(policy.maxAttemptsPerEndpoint) || policy.maxAttemptsPerEndpoint < 1) {
    throw new Error('重试策略 maxAttemptsPerEndpoint 必须是 ≥1 的整数');
  }
  if (!Number.isInteger(policy.baseDelayMs) || policy.baseDelayMs < 0) {
    throw new Error('重试策略 baseDelayMs 必须是非负整数');
  }
  if (!Number.isInteger(policy.maxDelayMs) || policy.maxDelayMs < policy.baseDelayMs) {
    throw new Error('重试策略 maxDelayMs 必须 ≥ baseDelayMs');
  }
}

/** 校验熔断策略。 */
function assertBreakerPolicy(policy: CircuitBreakerPolicy): void {
  if (!Number.isInteger(policy.failureThreshold) || policy.failureThreshold < 1) {
    throw new Error('熔断策略 failureThreshold 必须是 ≥1 的整数');
  }
  if (!Number.isInteger(policy.windowMs) || policy.windowMs < 1) {
    throw new Error('熔断策略 windowMs 必须是正整数');
  }
  if (!Number.isInteger(policy.openMs) || policy.openMs < 1) {
    throw new Error('熔断策略 openMs 必须是正整数');
  }
}

/** 判断消息中是否含图片分片。 */
function hasImageParts(messages: readonly LlmMessage[]): boolean {
  return messages.some((message) => (message.parts ?? []).some((part) => part.type === 'image'));
}

/** 失败分类 → `ai_usage.status`。 */
function failureToCallStatus(kind: ProviderErrorKind): AiCallStatus {
  switch (kind) {
    case 'rate_limited':
      return 'rate_limited';
    case 'refusal':
      return 'blocked';
    case 'canceled':
    case 'timeout':
    case 'network':
    case 'server_error':
    case 'client_error':
    case 'auth_error':
    case 'invalid_response':
      return 'error';
  }
}

/** 可计供应商成本的尝试：成功或内容拒绝（可能已产生 token）。 */
function isBillableStatus(status: AiCallStatus): boolean {
  return status === 'ok' || status === 'blocked';
}

/** 可参与熔断计数的失败分类：仅服务端类。 */
function isBreakerCounted(kind: ProviderErrorKind): boolean {
  return kind === 'timeout' || kind === 'network' || kind === 'rate_limited' || kind === 'server_error';
}

/** 可切换回退的失败分类：只对服务端类失败回退，内容/鉴权/参数不切换。 */
/** 判断取消信号是否已触发；用函数包一层避免可选链布尔窄化影响后续判断。 */
function isAborted(signal: AbortSignal | undefined): boolean {
  return signal?.aborted === true;
}

/** 等待指定毫秒；取消时提前返回。 */
async function sleep(ms: number, signal: AbortSignal | undefined): Promise<void> {
  if (ms <= 0) {
    return;
  }
  await new Promise<void>((resolve) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = (): void => {
      clearTimeout(timer);
      resolve();
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * Provider 网关。
 *
 * @remarks 构造时完成静态配置校验（端点/路由/供应商引用、Mock Provider 生产保护、
 * 重试与熔断策略），配置错误在启动阶段失败而不是运行期半可用。
 */
export class ProviderGateway implements LlmGateway {
  private readonly providersById = new Map<string, LlmProvider>();
  private readonly endpointsById = new Map<string, ProviderEndpoint>();
  private readonly routeByCapability = new Map<AiCapability, CapabilityRoute>();
  private readonly retry: RetryPolicy;
  private readonly breaker: CircuitBreaker;
  private readonly clock: Clock;
  private readonly environment: ProviderGatewayOptions['environment'];
  private readonly options: ProviderGatewayOptions;

  /**
   * @param options Provider 集合、端点、路由与运行策略。
   * @throws {@link Error} 配置不合法、引用缺失、生产环境静默启用 Mock Provider 时抛出。
   */
  public constructor(options: ProviderGatewayOptions) {
    this.options = options;
    this.environment = options.environment;
    this.clock = options.clock;
    this.retry = options.retry ?? DEFAULT_RETRY_POLICY;
    const breakerPolicy = options.breaker ?? DEFAULT_BREAKER_POLICY;
    assertRetryPolicy(this.retry);
    assertBreakerPolicy(breakerPolicy);
    this.breaker = new CircuitBreaker(breakerPolicy, options.clock);
    for (const provider of options.providers) {
      if (this.providersById.has(provider.id)) {
        throw new Error(`Provider ID 重复：${provider.id}`);
      }
      this.providersById.set(provider.id, provider);
    }
    for (const endpoint of options.endpoints) {
      if (this.endpointsById.has(endpoint.id)) {
        throw new Error(`Provider 端点 ID 重复：${endpoint.id}`);
      }
      if (!this.providersById.has(endpoint.providerId)) {
        throw new Error(`Provider 端点 ${endpoint.id} 引用了未注册的 Provider：${endpoint.providerId}`);
      }
      this.endpointsById.set(endpoint.id, endpoint);
    }
    for (const route of options.routes) {
      if (this.routeByCapability.has(route.capability)) {
        throw new Error(`能力路由重复：${route.capability}`);
      }
      if (!this.endpointsById.has(route.primaryEndpointId)) {
        throw new Error(`能力 ${route.capability} 的主端点不存在：${route.primaryEndpointId}`);
      }
      if (route.fallbackEndpointId !== null) {
        if (!this.endpointsById.has(route.fallbackEndpointId)) {
          throw new Error(`能力 ${route.capability} 的回退端点不存在：${route.fallbackEndpointId}`);
        }
        if (route.fallbackEndpointId === route.primaryEndpointId) {
          throw new Error(`能力 ${route.capability} 的主/备端点不能相同`);
        }
      }
      this.routeByCapability.set(route.capability, route);
    }
    const mockProviders = options.providers.filter((provider) => provider.id === 'mock');
    if (mockProviders.length > 0 && this.environment === 'production' && options.allowMockInProduction !== true) {
      throw new Error('生产环境禁止启用 Mock Provider：必须显式配置真实 Provider（Mock 只用于测试）');
    }
  }

  /**
   * 执行一次能力调用。
   *
   * @param request 调用请求。
   * @returns 成功响应或结构化失败；可恢复错误不抛出。
   */
  public async call(request: LlmCallRequest): Promise<LlmCallResult> {
    const startedAtMs = this.clock.now().getTime();
    const attempts: CallAttemptSummary[] = [];
    if (
      request.maxAttempts !== undefined &&
      (!Number.isInteger(request.maxAttempts) || request.maxAttempts < 1 || request.maxAttempts > 8)
    ) {
      return this.failure(
        createFailure('validation_failed', 'maxAttempts 必须是 1–8 的整数', { retryable: false }),
        null,
        attempts,
        startedAtMs,
      );
    }
    const route = this.routeByCapability.get(request.capability);
    if (route === undefined) {
      return this.failure(
        createFailure('config_disabled', `能力 ${request.capability} 未配置 Provider 路由`, {
          retryable: false,
          details: { capability: request.capability },
        }),
        null,
        attempts,
        startedAtMs,
      );
    }
    const primaryEndpoint = this.endpointsById.get(route.primaryEndpointId);
    if (primaryEndpoint === undefined) {
      return this.failure(
        createFailure('config_disabled', '主 Provider 端点未注册', { retryable: false }),
        null,
        attempts,
        startedAtMs,
      );
    }
    const primaryCallVersion = this.buildCallVersion(primaryEndpoint, request);
    if (this.options.killSwitch?.isKilled() === true) {
      return this.failure(
        createFailure('config_disabled', '部署级 AI 已关闭（kill switch）', { retryable: false }),
        primaryCallVersion,
        attempts,
        startedAtMs,
      );
    }
    if (this.options.rateLimiter !== undefined) {
      const decision = this.options.rateLimiter.check({
        capability: request.capability,
        runId: request.runId,
        familyId: request.familyId,
      });
      if (!decision.allowed) {
        return this.failure(
          createFailure('rate_limited', '调用超过速率限制', {
            retryable: true,
            ...(decision.retryAfterMs === undefined ? {} : { details: { retryAfterMs: decision.retryAfterMs } }),
          }),
          primaryCallVersion,
          attempts,
          startedAtMs,
        );
      }
    }
    const endpointsToTry: { endpoint: ProviderEndpoint; fallbackUsed: boolean }[] = [
      { endpoint: primaryEndpoint, fallbackUsed: false },
    ];
    const fallbackEndpoint =
      route.fallbackEndpointId === null ? undefined : this.endpointsById.get(route.fallbackEndpointId);
    if (fallbackEndpoint !== undefined) {
      endpointsToTry.push({ endpoint: fallbackEndpoint, fallbackUsed: true });
    }
    let lastFailure: RunFailure | null = null;
    let lastCallVersion: string | null = primaryCallVersion;
    for (const { endpoint, fallbackUsed } of endpointsToTry) {
      const attemptResult = await this.callEndpoint(endpoint, fallbackUsed, request, attempts, startedAtMs);
      if (attemptResult.ok) {
        return attemptResult.success;
      }
      lastFailure = attemptResult.failure;
      lastCallVersion = attemptResult.callVersion;
      if (!attemptResult.fallbackEligible) {
        break;
      }
      if (fallbackUsed) {
        break;
      }
      if (this.options.killSwitch?.isKilled() === true) {
        break;
      }
    }
    return this.failure(
      lastFailure ?? createFailure('provider_error', 'Provider 调用失败', { retryable: false }),
      lastCallVersion,
      attempts,
      startedAtMs,
    );
  }

  /** 单端点调用：能力校验 → 熔断 → 重试循环。 */
  private async callEndpoint(
    endpoint: ProviderEndpoint,
    fallbackUsed: boolean,
    request: LlmCallRequest,
    attempts: CallAttemptSummary[],
    overallStartedAtMs: number,
  ): Promise<
    | { readonly ok: true; readonly success: LlmCallSuccess }
    | {
        readonly ok: false;
        readonly failure: RunFailure;
        readonly callVersion: string;
        /** 是否允许切换回退端点：只有可重试的服务端类失败才允许。 */
        readonly fallbackEligible: boolean;
      }
  > {
    const provider = this.providersById.get(endpoint.providerId);
    const callVersion = this.buildCallVersion(endpoint, request);
    if (provider === undefined) {
      return {
        ok: false,
        failure: createFailure('config_disabled', 'Provider 适配器未注册', {
          retryable: false,
          details: { provider: endpoint.providerId },
        }),
        callVersion,
        fallbackEligible: false,
      };
    }
    if (request.requireNativeToolUpdate && !provider.capabilities.nativeToolUpdate) {
      return {
        ok: false,
        failure: createFailure('config_disabled', '当前 Provider 不支持原生 tool-update，按设计显式失败（不裁剪工具集）', {
          retryable: false,
          details: {
            provider: provider.id,
            capability: request.capability,
            fallbackUsed,
            reason: 'native_tool_update_unsupported',
          },
        }),
        callVersion,
        fallbackEligible: false,
      };
    }
    if (hasImageParts(request.messages) && !provider.capabilities.vision) {
      return {
        ok: false,
        failure: createFailure('provider_error', '当前 Provider 不支持视觉输入', {
          retryable: false,
          details: { provider: provider.id, capability: request.capability, reason: 'vision_unsupported' },
        }),
        callVersion,
        fallbackEligible: false,
      };
    }
    const breakerKey = `${provider.id}:${request.capability}`;
    if (!this.breaker.canCall(breakerKey)) {
      return {
        ok: false,
        failure: createFailure('provider_error', 'Provider 熔断中，快速失败', {
          retryable: false,
          details: { provider: provider.id, capability: request.capability, reason: 'circuit_open' },
        }),
        callVersion,
        // 主 Provider 熔断时允许尝试另一个 Provider；回退端点熔断则外层不再继续。
        fallbackEligible: !fallbackUsed,
      };
    }
    const timeoutMs = request.callTimeoutMs ?? this.options.defaultCallTimeoutMs ?? DEFAULT_CALL_TIMEOUT_MS;
    const maxAttempts = request.maxAttempts ?? this.retry.maxAttemptsPerEndpoint;
    let attempt = 0;
    let lastError: ProviderError | null = null;
    let sawRetryableFailure = false;
    while (attempt < maxAttempts) {
      attempt += 1;
      if (this.options.killSwitch?.isKilled() === true) {
        return {
          ok: false,
          failure: createFailure('config_disabled', '部署级 AI 已关闭（kill switch）', { retryable: false }),
          callVersion,
          fallbackEligible: false,
        };
      }
      if (request.signal?.aborted === true) {
        return {
          ok: false,
          failure: createFailure('canceled', '调用已取消', { retryable: false }),
          callVersion,
          fallbackEligible: false,
        };
      }
      const attemptStartedAtMs = this.clock.now().getTime();
      try {
        const response = await this.invokeWithTimeout(provider, endpoint, request, timeoutMs);
        const latencyMs = Math.max(0, this.clock.now().getTime() - attemptStartedAtMs);
        if (response.finishReason === 'content_filter') {
          attempts.push({
            providerId: provider.id,
            model: endpoint.model,
            fallbackUsed,
            status: 'error',
            failureCode: 'provider_refusal',
            latencyMs,
          });
          await this.recordUsage(request, endpoint, callVersion, 'blocked', fallbackUsed, response.usage, latencyMs);
          return {
            ok: false,
            failure: createFailure('provider_refusal', '模型内容安全策略拒绝', {
              retryable: false,
              details: { provider: provider.id },
            }),
            callVersion,
            fallbackEligible: false,
          };
        }
        const costMicros = estimateCostMicros(response.usage, endpoint.pricing);
        attempts.push({
          providerId: provider.id,
          model: endpoint.model,
          fallbackUsed,
          status: 'ok',
          latencyMs,
        });
        this.breaker.recordSuccess(breakerKey);
        await this.recordUsage(request, endpoint, callVersion, 'ok', fallbackUsed, response.usage, latencyMs);
        return {
          ok: true,
          success: {
            ok: true,
            response,
            callVersion,
            providerId: provider.id,
            model: endpoint.model,
            fallbackUsed,
            costMicros,
            latencyMs: Math.max(0, this.clock.now().getTime() - overallStartedAtMs),
            attempts,
          },
        };
      } catch (error: unknown) {
        lastError = this.normalizeProviderError(error, request);
        const latencyMs = Math.max(0, this.clock.now().getTime() - attemptStartedAtMs);
        attempts.push({
          providerId: provider.id,
          model: endpoint.model,
          fallbackUsed,
          status: 'error',
          failureCode: lastError.toFailure(provider.id).code,
          latencyMs,
        });
        if (isBreakerCounted(lastError.kind)) {
          this.breaker.recordFailure(breakerKey);
        }
        await this.recordUsage(
          request,
          endpoint,
          callVersion,
          failureToCallStatus(lastError.kind),
          fallbackUsed,
          EMPTY_LLM_USAGE,
          latencyMs,
        );
        const failure = lastError.toFailure(provider.id);
        sawRetryableFailure = sawRetryableFailure || lastError.retryable;
        const canRetry = lastError.retryable && attempt < maxAttempts;
        if (!canRetry) {
          return { ok: false, failure, callVersion, fallbackEligible: sawRetryableFailure };
        }
        await sleep(retryDelayMs(attempt, this.retry), request.signal);
        if (isAborted(request.signal)) {
          return {
            ok: false,
            failure: createFailure('canceled', '调用已取消', { retryable: false }),
            callVersion,
            fallbackEligible: false,
          };
        }
      }
    }
    return {
      ok: false,
      failure:
        lastError?.toFailure(provider.id) ??
        createFailure('provider_error', 'Provider 调用失败', { retryable: false }),
      callVersion,
      fallbackEligible: sawRetryableFailure,
    };
  }

  /** 未知异常归一化为结构化 Provider 错误；不透传原始 message。 */
  private normalizeProviderError(error: unknown, request: LlmCallRequest): ProviderError {
    if (error instanceof ProviderError) {
      return error;
    }
    if (request.signal?.aborted === true) {
      return new ProviderError('canceled', '调用已取消');
    }
    return new ProviderError('server_error', 'Provider 适配器内部异常', { retryable: false });
  }

  /** 调用适配器并施加超时；超时映射 `provider_timeout`。 */
  private async invokeWithTimeout(
    provider: LlmProvider,
    endpoint: ProviderEndpoint,
    request: LlmCallRequest,
    timeoutMs: number,
  ): Promise<Awaited<ReturnType<LlmProvider['call']>>> {
    const controller = new AbortController();
    let timedOut = false;
    const external = request.signal;
    const onExternalAbort = (): void => {
      controller.abort();
    };
    if (external !== undefined) {
      if (external.aborted) {
        throw new ProviderError('canceled', '调用已取消');
      }
      external.addEventListener('abort', onExternalAbort, { once: true });
    }
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);
    try {
      return await provider.call({
        model: endpoint.model,
        messages: request.messages,
        tools: request.tools,
        responseSchema: request.responseSchema,
        generationParams: request.generationParams,
        timeoutMs,
        signal: controller.signal,
      });
    } catch (error: unknown) {
      if (error instanceof ProviderError) {
        if (timedOut && (error.kind === 'canceled' || error.kind === 'timeout')) {
          throw new ProviderError('timeout', `Provider 调用超时（${timeoutMs}ms）`, { retryable: true });
        }
        if (external?.aborted === true && error.kind !== 'canceled') {
          throw new ProviderError('canceled', '调用已取消');
        }
        throw error;
      }
      if (timedOut) {
        throw new ProviderError('timeout', `Provider 调用超时（${timeoutMs}ms）`, { retryable: true });
      }
      if (external?.aborted === true) {
        throw new ProviderError('canceled', '调用已取消');
      }
      throw new ProviderError('server_error', 'Provider 适配器内部异常', { retryable: false });
    } finally {
      clearTimeout(timer);
      external?.removeEventListener('abort', onExternalAbort);
    }
  }

  /** 构造调用版本字符串。 */
  private buildCallVersion(endpoint: ProviderEndpoint, request: LlmCallRequest): string {
    return serializeCallVersion({
      provider: endpoint.providerId,
      model: endpoint.model,
      promptVersion: request.promptVersion,
      outputSchemaVersion: request.outputSchemaVersion,
      generationParams: request.generationParams,
    });
  }

  /** 记录一次尝试的用量；只计量 token 与成本，不含正文。 */
  private async recordUsage(
    request: LlmCallRequest,
    endpoint: ProviderEndpoint,
    callVersion: string,
    status: AiCallStatus,
    fallbackUsed: boolean,
    usage: Parameters<typeof estimateCostMicros>[0],
    latencyMs: number,
  ): Promise<void> {
    const sink = this.options.usageSink;
    if (sink === undefined) {
      return;
    }
    await sink.record({
      capability: request.capability,
      provider: endpoint.providerId,
      model: endpoint.model,
      callVersion,
      status,
      fallbackUsed,
      usage,
      latencyMs,
      estimatedCostMicros: isBillableStatus(status) ? estimateCostMicros(usage, endpoint.pricing) : 0,
      runId: request.runId,
      familyId: request.familyId,
    });
  }

  /** 构造失败结果。 */
  private failure(
    failure: RunFailure,
    callVersion: string | null,
    attempts: readonly CallAttemptSummary[],
    startedAtMs: number,
  ): LlmCallFailure {
    return {
      ok: false,
      failure,
      callVersion,
      latencyMs: Math.max(0, this.clock.now().getTime() - startedAtMs),
      attempts,
    };
  }
}

/**
 * 构造 Provider 网关。
 *
 * @param options Provider 集合、端点、路由与运行策略。
 * @returns 网关实例；调用方应只暴露 {@link LlmGateway} 接口给 Harness 内核。
 */
export function createProviderGateway(options: ProviderGatewayOptions): ProviderGateway {
  if (options.providers.length === 0) {
    throw new Error('Provider 网关至少需要注册一个 Provider 适配器');
  }
  return new ProviderGateway(options);
}
