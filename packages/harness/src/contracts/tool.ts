/**
 * 工具契约：DSH 三重契约、命名空间授权、结果保留与结构化工具错误。
 *
 * 职责：定义领域模块必须实现的工具形态——输入 schema、强制输出 schema（canonical value）、
 * 模型可见 `render`、UI 回放 `presentationMeta`、唯一执行策略 `timeoutMs`；
 * Harness 只做协议、校验、串行调度与记录，不实现领域逻辑。
 *
 * 权威文档：`docs/architecture/implementation/model-and-ai.md` §3.4「工具契约与结果栈」、
 * `docs/architecture/backend/ai-harness.md` §10「工具契约与结果」；
 * 概念边界见 `docs/architecture/backend/ai-integration.md` §5「工具层」。
 *
 * 约束：
 * - 工具副作用分为读 / 算 / 草稿写 / 证据写 / 人工交接 / 发布；**发布永不在工具集**注册。
 * - 命名空间静态授权：`shared.read` 两端可用，`runtime` 仅运行时，`production` 仅生产；
 *   权限在注册与 Run 启动时确定，不做动态 guard/审批。
 * - 工具全部串行执行；失败返回结构化错误（`code`/`message`/`retryable`），不抛裸字符串。
 *
 * 维护归属：AI Harness 与网关（backend-platform）。
 */
import type { JsonSchema, JsonValue } from '../schema/json-schema.js';

/** Harness 宿主：运行时（API 内存）与生产（Worker 持久）。 */
export type HarnessHost = 'runtime' | 'production';

/** 工具命名空间；决定工具在哪个宿主可见。 */
export type ToolNamespace = 'shared.read' | 'runtime' | 'production';

/** 全部工具命名空间（注册表与测试据此断言集合封闭）。 */
export const TOOL_NAMESPACES: readonly ToolNamespace[] = Object.freeze([
  'shared.read',
  'runtime',
  'production',
] as const);

/** 工具副作用等级；越权等级在注册阶段拒绝。 */
export type ToolSideEffect =
  | 'read'
  | 'compute'
  | 'draft_write'
  | 'evidence_write'
  | 'human_handoff'
  | 'publish';

/**
 * 判断命名空间在给定宿主是否可用。
 *
 * @param namespace 工具命名空间。
 * @param host Harness 宿主。
 * @returns `shared.read` 恒可用；`runtime` 仅运行时宿主；`production` 仅生产宿主。
 */
export function isToolNamespaceAllowed(namespace: ToolNamespace, host: HarnessHost): boolean {
  switch (namespace) {
    case 'shared.read':
      return true;
    case 'runtime':
      return host === 'runtime';
    case 'production':
      return host === 'production';
  }
}

/**
 * 工具结果保留策略（仅影响模型上下文，不改变 canonical value）。
 *
 * - `none`：完整回填（仅用于极小结果）；
 * - `head`：保留前 N 字符；
 * - `tail`：保留后 N 字符；
 * - `headTail`：保留前 N + 后 M 字符，中间以精确 omitted 计数标记。
 */
export type ToolRetention =
  | { readonly mode: 'none' }
  | { readonly mode: 'head'; readonly maxChars: number }
  | { readonly mode: 'tail'; readonly maxChars: number }
  | { readonly mode: 'headTail'; readonly headChars: number; readonly tailChars: number };

/** 工具产物引用：canonical value 落 artifact 存储后的定位信息。 */
export interface ArtifactRef {
  /** artifact 稳定 ID；模型可经 `tool.result.read` 按 locator 分页读取。 */
  readonly artifactId: string;
  /** 产生该结果的工具名。 */
  readonly toolName: string;
  /** 工具调用 ID；用于审计去重与重放。 */
  readonly callId: string;
  /** 格式化后完整 content 的字符数（未剪枝前）。 */
  readonly contentChars: number;
  /** canonical value 的 UTF-8 字节数；用于排查大结果。 */
  readonly canonicalBytes: number;
}

/**
 * Run 作用域：家庭作用域由 Harness 注入，工具不得接触其他家庭数据；系统级生产任务为 `system`。
 */
export type RunScope =
  | { readonly kind: 'family'; readonly familyId: string }
  | { readonly kind: 'system' };

/** 工具执行上下文；由 Harness 构造并注入，模型不可伪造。 */
export interface ToolExecutionContext {
  /** 当前 Run ID；用于审计与预算归因。 */
  readonly runId: string;
  /** 工具调用稳定 ID（`${runId}:${turn}:${index}`）；领域工具用作幂等键。 */
  readonly callId: string;
  /** 当前 Run 宿主。 */
  readonly runKind: HarnessHost;
  /** Run 作用域；工具只能读取该作用域内的数据。 */
  readonly scope: RunScope;
  /** 取消/超时信号；工具必须在长耗时操作中协作检查。 */
  readonly signal: AbortSignal;
  /** 执行开始时刻（UTC）；工具不得自行读系统时间以保持可回放。 */
  readonly startedAt: Date;
}

/**
 * 工具定义：领域模块注册到 ToolRegistry 的唯一形态。
 *
 * @remarks 输入与输出都是 JSON Schema；`execute` 接收已通过输入校验的 JSON 值，返回 canonical value。
 * `render` 只生成模型可见内容，`presentationMeta` 只生成 UI 回放 meta；两者都不得包含业务决策。
 */
export interface ToolDefinition {
  /** 工具名（如 `shape.lookup`）；全局唯一，不以命名空间为前缀。 */
  readonly name: string;
  /** 命名空间；决定可见宿主。 */
  readonly namespace: ToolNamespace;
  /** 模型可读用途说明；写入工具声明。 */
  readonly description: string;
  /** 输入 schema；Registry 校验参数后才执行。 */
  readonly inputSchema: JsonSchema;
  /** 强制输出 schema；canonical value 校验失败即工具失败。 */
  readonly outputSchema: JsonSchema;
  /** 副作用等级；`publish` 在此层永不接受。 */
  readonly sideEffect: ToolSideEffect;
  /** 唯一执行策略：单次执行超时，毫秒，正整数；无重试策略、无动态 guard。 */
  readonly timeoutMs: number;
  /** 结果保留策略；只影响回填模型的 content。 */
  readonly retention: ToolRetention;
  /**
   * 执行工具。
   *
   * @param args 已通过 `inputSchema` 校验的 JSON 参数。
   * @param context Harness 注入的执行上下文（作用域、信号、调用 ID）。
   * @returns canonical value；必须通过 `outputSchema` 校验。
   */
  execute(args: JsonValue, context: ToolExecutionContext): Promise<JsonValue>;
  /**
   * 渲染模型可见内容。
   *
   * @param args 已校验的 JSON 参数。
   * @param value 已校验的 canonical value。
   * @returns content 文本；Harness 按 retention 剪枝后回填上下文。
   */
  render(args: JsonValue, value: JsonValue): string;
  /**
   * 渲染 UI 回放 meta。
   *
   * @param args 已校验的 JSON 参数。
   * @param value 已校验的 canonical value。
   * @returns 可 JSON 序列化的展示数据；不得包含业务决策。
   */
  presentationMeta(args: JsonValue, value: JsonValue): JsonValue;
}

/** 工具执行失败分类；`retryable` 决定 Harness 是否按 Profile 重试。 */
export type ToolErrorCode =
  | 'invalid_arguments'
  | 'output_invalid'
  | 'render_failed'
  | 'timeout'
  | 'tool_error'
  | 'canceled';

/** 结构化工具错误；模型收到的是该结构的 JSON 文本。 */
export interface ToolExecutionError {
  /** 失败分类码。 */
  readonly code: ToolErrorCode;
  /** 中文短摘要；不得包含密钥或上游原始响应。 */
  readonly message: string;
  /** 是否允许 Harness 重试；参数/输出契约失败不可重试。 */
  readonly retryable: boolean;
  /** 机器可读补充信息（字段路径、状态）；不承载正文。 */
  readonly details?: JsonValue;
}

/** 工具执行成功结果。 */
export interface ToolExecutionSuccess {
  /** 成功标记。 */
  readonly ok: true;
  /** 按 retention 剪枝后的模型可见内容。 */
  readonly content: string;
  /** canonical value 全量（已通过输出 schema）；供上层业务消费。 */
  readonly canonicalValue: JsonValue;
  /** UI 回放 meta。 */
  readonly presentationMeta: JsonValue;
  /** artifact 引用；canonical value 落存储后的定位。 */
  readonly artifact: ArtifactRef;
  /** content 因 retention 被省略的字符数（精确值）；未剪枝为 0。 */
  readonly omittedChars: number;
  /** 执行耗时，毫秒；含重试的总耗时。 */
  readonly durationMs: number;
  /** 实际尝试次数（≥1）。 */
  readonly attempts: number;
}

/** 工具执行失败结果。 */
export interface ToolExecutionFailure {
  /** 成功标记。 */
  readonly ok: false;
  /** 结构化错误。 */
  readonly error: ToolExecutionError;
  /** 执行耗时，毫秒；含重试的总耗时。 */
  readonly durationMs: number;
  /** 实际尝试次数（≥1）。 */
  readonly attempts: number;
}

/** 工具执行结果。 */
export type ToolExecutionOutcome = ToolExecutionSuccess | ToolExecutionFailure;

/**
 * 把工具错误序列化为模型可见的 JSON 文本。
 *
 * @param error 结构化工具错误。
 * @returns 形如 `{"error":{"code":"timeout","message":"…","retryable":true}}` 的稳定 JSON；
 * 模型据此修正参数或放弃该工具，不暴露堆栈与 Provider 原文。
 */
export function serializeToolErrorForModel(error: ToolExecutionError): string {
  return JSON.stringify({
    error: {
      code: error.code,
      message: error.message,
      ...(error.details === undefined ? {} : { details: error.details }),
      retryable: error.retryable,
    },
  });
}

/**
 * 把工具参数摘要为短字符串，供 run_steps 与日志使用。
 *
 * @param args 已校验的 JSON 参数。
 * @param maxChars 最大字符数，默认 200；超出截断并附省略计数。
 * @returns 单行参数摘要；不用于模型上下文，也不得包含敏感全文。
 */
export function summarizeToolArgs(args: JsonValue, maxChars = 200): string {
  const raw = JSON.stringify(args);
  if (raw.length <= maxChars) {
    return raw;
  }
  return `${raw.slice(0, maxChars)}…[省略 ${raw.length - maxChars} 字符]`;
}
