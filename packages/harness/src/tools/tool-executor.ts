/**
 * ToolExecutor：工具串行执行、超时、重试、契约校验与结果落 artifact。
 *
 * 职责：按 DSH 三重契约执行单个工具调用——校验入参、串行执行、校验 canonical value、
 * 渲染模型可见 content 与 UI meta、落 artifact、按工具 retention 剪枝回填；
 * 失败返回结构化错误，交还模型修正或按 Profile 重试，不抛出裸异常。
 *
 * 权威文档：`docs/architecture/implementation/model-and-ai.md` §3.4「工具契约与结果栈」；
 * 概念边界见 `docs/architecture/backend/ai-harness.md` §10「工具契约与结果」。
 *
 * 约束：
 * - 工具全部串行：本执行器不提供并发入口；并发由 RunEngine 的循环语义排除。
 * - 工具超时是唯一执行策略；无 guard、无工具级人工审批。
 * - canonical value 全量落 artifact；上下文只拿到剪枝后的 content + artifactId 提示。
 *
 * 维护归属：AI Harness 与网关（backend-platform）。
 */
import type { ArtifactStore, Clock } from '../contracts/ports.js';
import type {
  ArtifactRef,
  HarnessHost,
  RunScope,
  ToolDefinition,
  ToolExecutionContext,
  ToolExecutionError,
  ToolExecutionOutcome,
} from '../contracts/tool.js';
import { serializeToolErrorForModel } from '../contracts/tool.js';
import { pruneContent } from '../context/prune.js';
import type { JsonValue } from '../schema/json-schema.js';
import { formatSchemaIssues, isJsonValue, validateJsonSchema } from '../schema/json-schema.js';
import { sanitizeErrorMessage } from '../providers/errors.js';

/** 工具调用请求；由 RunEngine 从模型输出构造，Harness 已通过命名空间/白名单授权。 */
export interface ToolCallRequest {
  /** 工具调用稳定 ID（`${runId}:${turn}:${index}`）；领域工具用作幂等键。 */
  readonly callId: string;
  /** 所属 Run ID。 */
  readonly runId: string;
  /** 当前 Run 宿主。 */
  readonly runKind: HarnessHost;
  /** Run 作用域；由 Harness 注入。 */
  readonly scope: RunScope;
  /** 模型生成的参数 JSON 文本。 */
  readonly argumentsJson: string;
  /** 取消信号。 */
  readonly signal: AbortSignal;
}

/** 工具执行选项。 */
export interface ToolExecuteOptions {
  /** 可重试失败的重试次数；0 表示不重试。 */
  readonly retryAttempts: number;
}

/** 执行器构造参数。 */
export interface ToolExecutorOptions {
  /** 产物存储端口。 */
  readonly artifacts: ArtifactStore;
  /** 时钟；测试注入固定时钟。 */
  readonly clock: Clock;
}

/** 内部超时信号；与工具自身抛错区分。 */
class ToolTimeoutSignal extends Error {}

/** 内部取消信号；与工具自身抛错区分。 */
class ToolAbortedSignal extends Error {}

/** 工具输出契约错误（不可重试）。 */
class ToolOutputContractError extends Error {
  public constructor(message: string) {
    super(message);
    this.name = 'ToolOutputContractError';
  }
}

/** artifact 落库失败（不可重试，避免未计量/未落库的结果被使用）。 */
class ToolArtifactWriteError extends Error {
  public constructor() {
    super('工具结果落 artifact 失败');
    this.name = 'ToolArtifactWriteError';
  }
}

/** 在超时/取消竞速下等待工具执行。 */
async function runToolWithDeadline(
  tool: ToolDefinition,
  args: JsonValue,
  context: ToolExecutionContext,
  externalSignal: AbortSignal,
): Promise<JsonValue> {
  if (externalSignal.aborted) {
    throw new ToolAbortedSignal();
  }
  const localAbort = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let onExternalAbort: (() => void) | undefined;
  const cancellation = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      localAbort.abort();
      reject(new ToolTimeoutSignal());
    }, tool.timeoutMs);
    localAbort.signal.addEventListener(
      'abort',
      () => {
        reject(new ToolTimeoutSignal());
      },
      { once: true },
    );
    onExternalAbort = (): void => {
      // 先以取消原因落定竞速，再触发本地 abort；否则本地 abort 监听会先以超时原因落定。
      reject(new ToolAbortedSignal());
      localAbort.abort();
    };
    externalSignal.addEventListener('abort', onExternalAbort, { once: true });
  });
  try {
    return await Promise.race([Promise.resolve(tool.execute(args, context)), cancellation]);
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
    if (onExternalAbort !== undefined) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
    localAbort.abort();
  }
}

/** 构造失败结果。 */
function failureOutcome(
  error: ToolExecutionError,
  attempts: number,
  startedAtMs: number,
  now: () => number,
): ToolExecutionOutcome {
  return {
    ok: false,
    error,
    attempts,
    durationMs: Math.max(0, now() - startedAtMs),
  };
}

/**
 * 工具执行器；一个 RunEngine 实例持有一个执行器。
 */
export class ToolExecutor {
  private readonly artifacts: ArtifactStore;
  private readonly clock: Clock;

  /**
   * @param options 产物存储与时钟。
   */
  public constructor(options: ToolExecutorOptions) {
    this.artifacts = options.artifacts;
    this.clock = options.clock;
  }

  /**
   * 串行执行一次工具调用。
   *
   * @param tool 已授权并解析的工具定义。
   * @param request 调用请求（参数 JSON、作用域、信号）。
   * @param options 重试次数。
   * @returns 成功（含剪枝后 content、canonical value、artifact 引用）或结构化失败；
   * 参数/schema 校验失败不计入执行尝试次数。
   */
  public async execute(
    tool: ToolDefinition,
    request: ToolCallRequest,
    options: ToolExecuteOptions,
  ): Promise<ToolExecutionOutcome> {
    const startedAtMs = this.clock.now().getTime();
    const now = (): number => this.clock.now().getTime();
    const retryAttempts = Math.max(0, options.retryAttempts);
    if (request.signal.aborted) {
      return failureOutcome(
        { code: 'canceled', message: '工具执行已取消', retryable: false },
        0,
        startedAtMs,
        now,
      );
    }
    const parsedArguments = this.parseArguments(request.argumentsJson);
    if (!parsedArguments.ok) {
      return failureOutcome(
        {
          code: 'invalid_arguments',
          message: parsedArguments.message,
          retryable: false,
          details: { rawLength: parsedArguments.rawLength },
        },
        0,
        startedAtMs,
        now,
      );
    }
    const validated = validateJsonSchema(tool.inputSchema, parsedArguments.value);
    if (!validated.ok) {
      return failureOutcome(
        {
          code: 'invalid_arguments',
          message: `工具参数不符合输入 schema：${formatSchemaIssues(validated.issues)}`,
          retryable: false,
          details: { fieldPaths: validated.issues.slice(0, 10).map((issue) => issue.path) },
        },
        0,
        startedAtMs,
        now,
      );
    }
    const args = validated.value;
    let attempts = 0;
    let lastError: ToolExecutionError | null = null;
    while (attempts <= retryAttempts) {
      attempts += 1;
      if (request.signal.aborted) {
        return failureOutcome(
          { code: 'canceled', message: '工具执行已取消', retryable: false },
          attempts - 1,
          startedAtMs,
          now,
        );
      }
      try {
        const context: ToolExecutionContext = {
          runId: request.runId,
          callId: request.callId,
          runKind: request.runKind,
          scope: request.scope,
          signal: request.signal,
          startedAt: this.clock.now(),
        };
        const execution = await runToolWithDeadline(tool, args, context, request.signal);
        return await this.finalize(tool, args, execution, request, attempts, startedAtMs, now);
      } catch (error: unknown) {
        lastError = this.normalizeExecutionError(error, tool, attempts <= retryAttempts);
        if (!lastError.retryable) {
          return failureOutcome(lastError, attempts, startedAtMs, now);
        }
      }
    }
    return failureOutcome(
      lastError ?? { code: 'tool_error', message: '工具执行失败', retryable: false },
      attempts,
      startedAtMs,
      now,
    );
  }

  /** 解析参数 JSON 文本。 */
  private parseArguments(
    raw: string,
  ): { ok: true; value: JsonValue } | { ok: false; message: string; rawLength: number } {
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw) as unknown;
    } catch {
      return { ok: false, message: '工具参数不是合法 JSON', rawLength: raw.length };
    }
    if (!isJsonValue(parsed)) {
      return { ok: false, message: '工具参数不是合法 JSON 值', rawLength: raw.length };
    }
    return { ok: true, value: parsed };
  }

  /** 校验 canonical value、渲染 content/meta、落 artifact 并剪枝；契约错误抛内部异常。 */
  private async finalize(
    tool: ToolDefinition,
    args: JsonValue,
    execution: JsonValue,
    request: ToolCallRequest,
    attempts: number,
    startedAtMs: number,
    now: () => number,
  ): Promise<ToolExecutionOutcome> {
    const validated = validateJsonSchema(tool.outputSchema, execution);
    if (!validated.ok) {
      throw new ToolOutputContractError(
        `工具 canonical value 不符合输出 schema：${formatSchemaIssues(validated.issues)}`,
      );
    }
    const canonicalValue = validated.value;
    let content: string;
    try {
      content = tool.render(args, canonicalValue);
    } catch {
      throw new ToolOutputContractError('工具 render 失败');
    }
    let presentationMeta: JsonValue;
    try {
      const meta = tool.presentationMeta(args, canonicalValue);
      if (!isJsonValue(meta)) {
        throw new ToolOutputContractError('工具 presentationMeta 返回的不是 JSON 值');
      }
      presentationMeta = meta;
    } catch (error: unknown) {
      if (error instanceof ToolOutputContractError) {
        throw error;
      }
      throw new ToolOutputContractError('工具 presentationMeta 失败');
    }
    const characterCount = [...content].length;
    let artifact: ArtifactRef;
    try {
      artifact = await this.artifacts.put({
        runId: request.runId,
        toolName: tool.name,
        callId: request.callId,
        canonicalValue,
        renderedContent: content,
        createdAt: this.clock.now(),
      });
    } catch {
      throw new ToolArtifactWriteError();
    }
    const pruned = pruneContent(content, tool.retention);
    return {
      ok: true,
      content: pruned.text,
      canonicalValue,
      presentationMeta,
      artifact: { ...artifact, contentChars: characterCount },
      omittedChars: pruned.omittedChars,
      attempts,
      durationMs: Math.max(0, now() - startedAtMs),
    };
  }

  /** 归一化工具执行异常。 */
  private normalizeExecutionError(
    error: unknown,
    tool: ToolDefinition,
    canRetry: boolean,
  ): ToolExecutionError {
    if (error instanceof ToolOutputContractError) {
      return { code: 'output_invalid', message: error.message, retryable: false };
    }
    if (error instanceof ToolTimeoutSignal) {
      return {
        code: 'timeout',
        message: `工具执行超时（${tool.timeoutMs}ms）`,
        retryable: canRetry,
      };
    }
    if (error instanceof ToolAbortedSignal) {
      return { code: 'canceled', message: '工具执行已取消', retryable: false };
    }
    if (error instanceof ToolArtifactWriteError) {
      return { code: 'tool_error', message: '工具结果落 artifact 失败', retryable: false };
    }
    const message = error instanceof Error ? sanitizeErrorMessage(error.message) : '工具执行失败';
    return {
      code: 'tool_error',
      message: message.length === 0 ? '工具执行失败' : message,
      retryable: canRetry,
    };
  }
}

/**
 * 把工具错误序列化为模型可读内容；供 RunEngine 构造 tool 消息。
 *
 * @param error 结构化工具错误。
 * @returns JSON 文本；只含 code/message/retryable/details。
 */
export function toolErrorContent(error: ToolExecutionError): string {
  return serializeToolErrorForModel(error);
}
