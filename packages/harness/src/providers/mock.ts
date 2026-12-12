/**
 * Mock Provider：脚本化的测试用适配器，不访问网络。
 *
 * 职责：按脚本顺序返回文本/工具调用/错误/延迟，让 Run 全链路、重试回退、成本计量与检查点恢复
 * 可以在无外部网络、无真实密钥的条件下被确定性验证。
 *
 * 权威文档：`docs/architecture/backend/testing-and-quality.md` §4「契约与共享」（Mock 等价）；
 * `docs/architecture/backend/ai-usage.md` §8「AI 网关」（Provider 适配边界）。
 *
 * 约束：
 * - 必须显式传入脚本才会被构造；网关在生产环境拒绝 Mock Provider，禁止静默启用。
 * - 不读取环境变量、不读取仓库外文件、不发起任何网络请求。
 * - 记录调用请求用于断言，但只保留内存引用，不落库、不打印。
 *
 * 维护归属：AI Harness 与网关（backend-platform）。
 */
import type { LlmProviderResponse, LlmToolCall, LlmUsage } from '../contracts/call.js';
import type { JsonValue } from '../schema/json-schema.js';
import type { LlmProvider, ProviderCapabilities, ProviderInvocation } from './contracts.js';
import { ProviderError } from './errors.js';
import type { ProviderErrorKind } from './errors.js';

/** 脚本中的工具调用：只给出工具名与 JSON 参数，调用 ID 由 Mock 生成。 */
export interface MockToolCallScript {
  /** 工具名。 */
  readonly name: string;
  /** JSON 参数。 */
  readonly arguments: JsonValue;
}

/** 脚本中的单次模型响应。 */
export interface MockProviderStep {
  /** 助手文本；默认为空串。 */
  readonly text?: string;
  /** 提议的工具调用；默认无。 */
  readonly toolCalls?: readonly MockToolCallScript[];
  /** 结束原因；默认有工具调用时为 `tool_calls`，否则 `stop`。 */
  readonly finishReason?: LlmProviderResponse['finishReason'];
  /** 用量；缺省字段按 10 输入 / 5 输出 / 0 图片补齐。 */
  readonly usage?: Partial<LlmUsage>;
  /** 制造一次 Provider 错误（用于重试/回退测试）。 */
  readonly error?: ProviderErrorKind;
  /** 错误摘要；不得包含密钥（会被网关再次清理）。 */
  readonly errorMessage?: string;
  /** 该次调用延迟，毫秒；用于超时/取消测试。 */
  readonly delayMs?: number;
}

/** Mock Provider 构造选项。 */
export interface MockProviderOptions {
  /** Provider 标识；默认 `mock`。 */
  readonly id?: string;
  /** 能力声明；默认视觉关闭、原生 tool-update 打开。 */
  readonly capabilities?: Partial<ProviderCapabilities>;
  /** 按顺序消费的脚本；耗尽后调用返回 `invalid_response`。 */
  readonly steps: readonly MockProviderStep[];
  /** 未逐步指定时的默认延迟，毫秒；默认 0。 */
  readonly defaultDelayMs?: number;
}

/** 等待指定毫秒，支持取消信号。 */
async function delayWithSignal(delayMs: number, signal: AbortSignal): Promise<void> {
  if (delayMs <= 0) {
    if (signal.aborted) {
      throw new ProviderError('canceled', '调用已取消');
    }
    return;
  }
  if (signal.aborted) {
    throw new ProviderError('canceled', '调用已取消');
  }
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, delayMs);
    const onAbort = (): void => {
      clearTimeout(timer);
      reject(new ProviderError('canceled', '调用已取消'));
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * 脚本化 Mock Provider。
 *
 * @remarks 每次 `call` 消费一条脚本；第 N 次调用对应 `steps[N-1]`。调用记录保存在
 * {@link MockProvider.invocations}，供测试断言路由、超时与上下文剪枝结果。
 */
export class MockProvider implements LlmProvider {
  /** Provider 标识。 */
  public readonly id: string;

  /** 能力声明。 */
  public readonly capabilities: ProviderCapabilities;

  private readonly steps: readonly MockProviderStep[];
  private readonly defaultDelayMs: number;
  private readonly invocationLog: ProviderInvocation[] = [];

  /**
   * @param options 脚本与能力配置；`steps` 必须显式提供。
   */
  public constructor(options: MockProviderOptions) {
    this.id = options.id ?? 'mock';
    this.capabilities = {
      vision: options.capabilities?.vision ?? false,
      nativeToolUpdate: options.capabilities?.nativeToolUpdate ?? true,
      reasoning: options.capabilities?.reasoning ?? false,
    };
    this.steps = options.steps.map((step) => Object.freeze({ ...step }));
    this.defaultDelayMs = options.defaultDelayMs ?? 0;
  }

  /** 已发生的调用请求（只读快照）；测试用于断言上下文与工具声明。 */
  public get invocations(): readonly ProviderInvocation[] {
    return this.invocationLog;
  }

  /** 已发生的调用次数。 */
  public get callCount(): number {
    return this.invocationLog.length;
  }

  /**
   * 按脚本返回响应或错误。
   *
   * @param invocation 网关构造的调用请求。
   * @returns 标准化响应。
   * @throws {@link ProviderError} 脚本指定错误、脚本耗尽或调用被取消。
   */
  public async call(invocation: ProviderInvocation): Promise<LlmProviderResponse> {
    this.invocationLog.push(invocation);
    const index = this.invocationLog.length - 1;
    if (invocation.signal.aborted) {
      throw new ProviderError('canceled', '调用已取消');
    }
    const step = this.steps[index];
    if (step === undefined) {
      throw new ProviderError('invalid_response', 'Mock Provider 脚本已耗尽');
    }
    await delayWithSignal(step.delayMs ?? this.defaultDelayMs, invocation.signal);
    if (step.error !== undefined) {
      throw new ProviderError(step.error, step.errorMessage ?? `Mock Provider 按脚本返回 ${step.error}`);
    }
    const toolCalls: LlmToolCall[] = (step.toolCalls ?? []).map((call, callIndex) => ({
      id: `mock-call-${index}-${callIndex}`,
      name: call.name,
      argumentsJson: JSON.stringify(call.arguments),
    }));
    const usage: LlmUsage = {
      inputTokens: step.usage?.inputTokens ?? 10,
      outputTokens: step.usage?.outputTokens ?? 5,
      imageCount: step.usage?.imageCount ?? 0,
    };
    return {
      text: step.text ?? '',
      toolCalls,
      finishReason: step.finishReason ?? (toolCalls.length > 0 ? 'tool_calls' : 'stop'),
      usage,
      model: invocation.model,
      providerRequestId: `mock-request-${index}`,
    };
  }
}

/**
 * 构造 Mock Provider。
 *
 * @param options 脚本与能力配置。
 * @returns 新的 Mock Provider 实例。
 */
export function createMockProvider(options: MockProviderOptions): MockProvider {
  return new MockProvider(options);
}
