/**
 * OpenAI 兼容 Provider 适配器（DeepSeek 主 / MiMo 回退使用同一实现）。
 *
 * 职责：把 {@link ProviderInvocation} 转换为 OpenAI Chat Completions 协议请求，解析标准响应，
 * 并把 HTTP/协议/内容拒绝统一归一为 {@link ProviderError}；不重试、不路由、不计量。
 *
 * 权威文档：`docs/architecture/implementation/model-and-ai.md` §9.1「Provider 与模型」、
 * §9.4「网关职责」；概念边界见 `docs/architecture/backend/ai-usage.md` §8「AI 网关」。
 *
 * 设计取舍：
 * - 传输层通过 {@link HttpTransport} 注入：本包不直接调用全局 `fetch`，测试可用假传输、
 *   生产由 Host 注入受控 fetch，保证「Harness 不会自发访问网络」且密钥只在请求头出现一次。
 * - 错误只保留状态码、`Retry-After` 与请求 ID；**不保留上游响应正文**，防止正文/密钥进入日志。
 * - 结构化输出默认使用 `json_object`（DeepSeek/MiMo 均兼容），`json_schema` 需显式开启；
 *   无论哪种模式，最终都以服务端 JSON Schema 校验为准。
 * - 思考模式是能力而非默认协议：只有 {@link ProviderCapabilities.reasoning} 为真的 Provider 才发送
 *   `reasoning_effort` / `thinking`，并把历史 assistant 消息的 `reasoning_content` 原样回传；未知
 *   Provider（如 MiMo）不接收 DeepSeek 专属字段。思考模式忽略 `temperature`，因此发送思考参数时
 *   请求体不携带温度，避免让调用方误以为该值生效。
 * - 公开工具名保留 `namespace.action` 契约，但 OpenAI 兼容 `function.name` 只允许
 *   `[a-zA-Z0-9_-]`（DeepSeek 对含点名称返回 400）。适配器按请求建立「公开名 ↔ wire 名」映射：
 *   请求声明与 assistant 历史写 wire 名，响应 tool_calls 还原公开名，执行器/审计不受协议限制影响。
 *
 * 维护归属：AI Harness 与网关（backend-platform）。
 */
import type {
  LlmContentPart,
  LlmMessage,
  LlmProviderResponse,
  LlmToolCall,
  LlmToolDeclaration,
} from '../contracts/call.js';
import type { JsonSchema, JsonValue } from '../schema/json-schema.js';
import type { LlmProvider, ProviderCapabilities, ProviderInvocation } from './contracts.js';
import { ProviderError } from './errors.js';
import type { Secret } from './secret.js';

/** 一次 HTTP 传输请求；由适配器构造，不含密钥以外的元数据。 */
export interface HttpRequest {
  /** 绝对 URL。 */
  readonly url: string;
  /** HTTP 方法；当前固定 POST。 */
  readonly method: 'POST';
  /** 请求头；`Authorization` 含明文密钥，禁止记录。 */
  readonly headers: Readonly<Record<string, string>>;
  /** 请求体 JSON 文本。 */
  readonly body: string;
  /** 取消信号。 */
  readonly signal: AbortSignal;
}

/** 一次 HTTP 传输响应；正文可为错误体，适配器只解析需要的字段。 */
export interface HttpResponse {
  /** HTTP 状态码。 */
  readonly status: number;
  /** 响应头（键名大小写不敏感处理）。 */
  readonly headers?: Readonly<Record<string, string>>;
  /** 响应正文文本。 */
  readonly body: string;
  /** 从发起请求到收到响应头的耗时（毫秒）；传输层可提供。 */
  readonly headersMs?: number;
}

/**
 * HTTP 传输函数。
 *
 * @remarks 生产注入 fetch 包装；测试注入假函数/假服务器客户端。传输层抛出的错误由适配器
 * 统一转为 `network` 分类，且**不透传原始 message**。
 */
export type HttpTransport = (request: HttpRequest) => Promise<HttpResponse>;

/** fetch 兼容的最小接口；避免依赖 DOM lib。 */
export interface FetchLikeResponse {
  /** HTTP 状态码。 */
  readonly status: number;
  /** 响应头集合。 */
  readonly headers: { forEach(callback: (value: string, key: string) => void): void };
  /** 读取响应正文。 */
  text(): Promise<string>;
}

/** fetch 兼容的最小函数签名；生产由 Host 注入全局 fetch。 */
export type FetchLike = (
  url: string,
  init: { method: string; headers: Record<string, string>; body: string; signal: AbortSignal },
) => Promise<FetchLikeResponse>;

/**
 * 用 fetch 兼容函数构造传输层。
 *
 * @param fetchImpl fetch 函数（生产为全局 `fetch`；测试可为受控实现）。
 * @returns 传输函数；响应头统一小写键。
 */
export function createFetchTransport(fetchImpl: FetchLike): HttpTransport {
  return async (request) => {
    const startedAt = Date.now();
    const response = await fetchImpl(request.url, {
      method: request.method,
      headers: { ...request.headers },
      body: request.body,
      signal: request.signal,
    });
    const headersMs = Date.now() - startedAt;
    const body = await response.text();
    const headers: Record<string, string> = {};
    response.headers.forEach((value, key) => {
      headers[key.toLowerCase()] = value;
    });
    return { status: response.status, headers, body, headersMs };
  };
}

/** 结构化输出模式：`json_object` 兼容性最好，`json_schema` 需 Provider 支持。 */
export type StructuredOutputMode = 'none' | 'json_object' | 'json_schema';

/** 适配器构造选项。 */
export interface OpenAiCompatibleOptions {
  /** Provider 标识（如 `deepseek`、`mimo`）；写入错误与路由审计。 */
  readonly providerId: string;
  /** Provider API 基地址（如 `https://api.deepseek.com/v1`）。 */
  readonly baseUrl: string;
  /** 密钥；只在 `Authorization` 头出现一次，不进入错误/日志。 */
  readonly apiKey: Secret;
  /** 传输函数。 */
  readonly transport: HttpTransport;
  /** 能力声明；默认视觉关闭、原生 tool-update 关闭（由部署按 Provider 真实能力配置）。 */
  readonly capabilities?: Partial<ProviderCapabilities>;
  /** 结构化输出模式；默认 `json_object`。 */
  readonly structuredOutput?: StructuredOutputMode;
  /** 聊天补全路径；默认 `/chat/completions`。 */
  readonly chatPath?: string;
  /** 额外请求头（如 `x-api-version`）；不得包含密钥。 */
  readonly extraHeaders?: Readonly<Record<string, string>>;
}

/** 请求体形状（OpenAI 兼容子集）；仅用于构造，不做运行期校验。 */
interface ChatCompletionRequestBody {
  model: string;
  messages: unknown[];
  temperature?: number;
  max_tokens?: number;
  top_p?: number;
  tools?: unknown[];
  tool_choice?: 'auto';
  response_format?: unknown;
  /** 思考强度；仅在 Provider 声明 `reasoning` 能力时发送。 */
  reasoning_effort?: string;
  /** 思考模式开关（OpenAI SDK 的 `extra_body.thinking`）；仅在能力允许时发送。 */
  thinking?: { type: 'enabled' | 'disabled' };
}

/** 未知 JSON 对象访问辅助。 */
function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/** 大小写不敏感读取响应头。 */
function readHeader(headers: Readonly<Record<string, string>> | undefined, name: string): string | undefined {
  if (headers === undefined) {
    return undefined;
  }
  const target = name.toLowerCase();
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === target) {
      return value;
    }
  }
  return undefined;
}

/** 解析 `Retry-After`（秒或 HTTP 日期）；失败返回 `undefined`。 */
function parseRetryAfter(raw: string | undefined): number | undefined {
  if (raw === undefined) {
    return undefined;
  }
  const trimmed = raw.trim();
  const seconds = Number(trimmed);
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.round(seconds * 1000);
  }
  const dateMs = Date.parse(trimmed);
  if (Number.isFinite(dateMs)) {
    return Math.max(0, dateMs - Date.now());
  }
  return undefined;
}

/** 把文本/图片分片映射为 OpenAI 消息内容。 */
function mapContent(message: LlmMessage): unknown {
  const parts = message.parts;
  if (parts === undefined || parts.length === 0) {
    return message.content;
  }
  const mapped = parts.map((part: LlmContentPart) => {
    if (part.type === 'text') {
      return { type: 'text', text: part.text };
    }
    return {
      type: 'image_url',
      image_url: { url: `data:${part.mediaType};base64,${part.base64}` },
    };
  });
  // 多模态消息的 content 常承载评价说明/图序；若 parts 只有图片，必须保留文本，不能丢。
  if (!parts.some((part) => part.type === 'text') && message.content.length > 0) {
    mapped.unshift({ type: 'text', text: message.content });
  }
  return mapped;
}

/** OpenAI 兼容 `function.name` 允许的字符集；DeepSeek 按 `^[a-zA-Z0-9_-]+$` 校验，违者 400。 */
const WIRE_TOOL_NAME_PATTERN = /^[a-zA-Z0-9_-]+$/;

/**
 * 单次请求内的工具名映射（公开名 ↔ wire 名）。
 *
 * @remarks 公开工具契约保留 `namespace.action`（如 `web.search`），wire 名只用于协议传输；
 * 同一请求内必须共用同一映射，保证请求声明、assistant 历史调用与响应解析三处一致。
 */
interface ToolNameMapping {
  /** 公开工具名 → wire 名。 */
  readonly toWire: ReadonlyMap<string, string>;
  /** wire 名 → 公开工具名。 */
  readonly fromWire: ReadonlyMap<string, string>;
}

/**
 * 把公开工具名规范化为 wire 合法名。
 *
 * @remarks 只替换非法字符、不做语义改写：合法名（如 `shape_lookup`）保持不变；含点名称按
 * `web.search` → `web_search` 映射，执行器/审计仍看到公开名。名称冲突由
 * {@link createToolNameMapping} 追加数字后缀消歧，保证同一请求内 wire 名唯一。
 */
function toWireToolName(name: string): string {
  if (WIRE_TOOL_NAME_PATTERN.test(name)) {
    return name;
  }
  const sanitized = name.replace(/[^a-zA-Z0-9_-]/gu, '_');
  return sanitized.length === 0 ? '_' : sanitized;
}

/** 为一次请求建立双向工具名映射；声明顺序决定冲突消歧后缀，保证确定性。 */
function createToolNameMapping(tools: readonly LlmToolDeclaration[]): ToolNameMapping {
  const toWire = new Map<string, string>();
  const fromWire = new Map<string, string>();
  const used = new Set<string>();
  for (const tool of tools) {
    if (toWire.has(tool.name)) {
      continue;
    }
    const base = toWireToolName(tool.name);
    let wire = base;
    let suffix = 1;
    while (used.has(wire)) {
      suffix += 1;
      wire = `${base}_${suffix}`;
    }
    used.add(wire);
    toWire.set(tool.name, wire);
    fromWire.set(wire, tool.name);
  }
  return { toWire, fromWire };
}

/** 读取公开名对应的 wire 名；未在本次请求声明的历史工具按同一规则裸规范化。 */
function wireNameOf(mapping: ToolNameMapping, name: string): string {
  return mapping.toWire.get(name) ?? toWireToolName(name);
}

/**
 * 把会话消息映射为 OpenAI 消息数组。
 *
 * @param messages 会话消息。
 * @param mapping 本次请求的工具名映射。
 * @param echoReasoningContent 是否回传 assistant 历史 `reasoning_content`；只有支持思考协议的
 *   Provider 才允许发送，避免把 DeepSeek 专属字段带给 MiMo 等未知 Provider。
 */
function mapMessages(
  messages: readonly LlmMessage[],
  mapping: ToolNameMapping,
  echoReasoningContent: boolean,
): unknown[] {
  return messages.map((message) => {
    switch (message.role) {
      case 'assistant': {
        const toolCalls = message.toolCalls ?? [];
        // 思考模式 + tools 的后续轮次必须原样回传思维链；不带 reasoningContent 时保持消息形状不变。
        const reasoning =
          echoReasoningContent && message.reasoningContent !== undefined
            ? { reasoning_content: message.reasoningContent }
            : {};
        if (toolCalls.length === 0) {
          return { role: 'assistant', content: mapContent(message), ...reasoning };
        }
        return {
          role: 'assistant',
          content: message.content.length === 0 ? null : message.content,
          tool_calls: toolCalls.map((call) => ({
            id: call.id,
            type: 'function',
            function: { name: wireNameOf(mapping, call.name), arguments: call.argumentsJson },
          })),
          ...reasoning,
        };
      }
      case 'tool':
        return {
          role: 'tool',
          tool_call_id: message.toolCallId ?? '',
          content: message.content,
        };
      default:
        return { role: message.role, content: mapContent(message) };
    }
  });
}

/** 构造请求体。 */
function buildRequestBody(
  invocation: ProviderInvocation,
  options: OpenAiCompatibleOptions,
  capabilities: ProviderCapabilities,
  mapping: ToolNameMapping,
): ChatCompletionRequestBody {
  const params = invocation.generationParams;
  const reasoningActive =
    capabilities.reasoning &&
    params.thinkingEnabled !== false &&
    (params.reasoningEffort !== undefined || params.thinkingEnabled === true);
  const body: ChatCompletionRequestBody = {
    model: invocation.model,
    messages: mapMessages(invocation.messages, mapping, capabilities.reasoning),
  };
  // 思考模式不支持 temperature（DeepSeek 文档：设置不报错但不生效）；发送思考参数时省略该字段。
  if (!reasoningActive && params.temperature !== undefined) {
    body.temperature = params.temperature;
  }
  if (params.maxOutputTokens !== undefined) {
    body.max_tokens = params.maxOutputTokens;
  }
  if (params.topP !== undefined) {
    body.top_p = params.topP;
  }
  if (capabilities.reasoning) {
    if (params.reasoningEffort !== undefined && params.thinkingEnabled !== false) {
      body.reasoning_effort = params.reasoningEffort;
    }
    if (params.thinkingEnabled !== undefined) {
      body.thinking = { type: params.thinkingEnabled ? 'enabled' : 'disabled' };
    }
  }
  if (invocation.tools.length > 0) {
    body.tools = invocation.tools.map((tool) => ({
      type: 'function',
      function: {
        name: wireNameOf(mapping, tool.name),
        description: tool.description,
        parameters: tool.inputSchema,
      },
    }));
    body.tool_choice = 'auto';
  }
  const structured = options.structuredOutput ?? 'json_object';
  if (invocation.responseSchema !== null && structured !== 'none') {
    body.response_format =
      structured === 'json_object'
        ? { type: 'json_object' }
        : {
            type: 'json_schema',
            json_schema: { name: 'response', strict: true, schema: invocation.responseSchema },
          };
  }
  return body;
}

/** 根据 HTTP 状态与错误体判定 Provider 错误分类。 */
function classifyHttpError(
  status: number,
  body: string,
  headers: Readonly<Record<string, string>> | undefined,
): ProviderError {
  const retryAfterMs = parseRetryAfter(readHeader(headers, 'retry-after'));
  const requestId = readHeader(headers, 'x-request-id') ?? readHeader(headers, 'request-id');
  const options = {
    statusCode: status,
    ...(retryAfterMs === undefined ? {} : { retryAfterMs }),
    ...(requestId === undefined ? {} : { providerRequestId: requestId }),
  };
  if (status === 401 || status === 403) {
    return new ProviderError('auth_error', 'Provider 鉴权失败（凭据或权限问题）', options);
  }
  if (status === 404) {
    return new ProviderError('client_error', 'Provider 端点或模型不存在', options);
  }
  if (status === 408) {
    return new ProviderError('timeout', 'Provider 请求超时', options);
  }
  if (status === 429) {
    return new ProviderError('rate_limited', 'Provider 限流', options);
  }
  if (status >= 500) {
    return new ProviderError('server_error', 'Provider 服务端错误', options);
  }
  // 4xx 内容拒绝：只按错误码/类型判断，不解析正文文本，避免把上游原文带进错误。
  const parsed = asRecord(safeJsonParse(body));
  const error = parsed === null ? null : asRecord(parsed['error']);
  const code = typeof error?.['code'] === 'string' ? error['code'].toLowerCase() : '';
  const type = typeof error?.['type'] === 'string' ? error['type'].toLowerCase() : '';
  if (code.includes('content') || code.includes('safety') || code.includes('moderation') || type.includes('content')) {
    return new ProviderError('refusal', 'Provider 内容安全策略拒绝', options);
  }
  return new ProviderError('client_error', 'Provider 请求被拒绝（参数或内容策略）', options);
}

/** JSON 解析失败返回 `undefined`。 */
function safeJsonParse(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

/** 解析结束原因。 */
function parseFinishReason(raw: unknown, hasToolCalls: boolean): LlmProviderResponse['finishReason'] {
  if (raw === 'tool_calls' || raw === 'function_call') {
    return 'tool_calls';
  }
  if (raw === 'length' || raw === 'max_tokens') {
    return 'length';
  }
  if (raw === 'content_filter') {
    return 'content_filter';
  }
  if (raw === 'stop' || raw === 'end_turn') {
    return 'stop';
  }
  return hasToolCalls ? 'tool_calls' : 'stop';
}

/**
 * 从响应中解析工具调用，并把 wire 名还原为公开工具名。
 *
 * @param raw 响应中的 `message.tool_calls`。
 * @param fromWire 本次请求的 wire → 公开名映射；未命中时保留模型返回值（可能是公开名）。
 * @returns 工具调用；执行器/审计只看到公开名。
 */
function parseToolCalls(raw: unknown, fromWire: ReadonlyMap<string, string>): LlmToolCall[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const calls: LlmToolCall[] = [];
  for (const [index, item] of raw.entries()) {
    const record = asRecord(item);
    const fn = record === null ? null : asRecord(record['function']);
    if (record === null || fn === null) {
      continue;
    }
    const name = fn['name'];
    const args = fn['arguments'];
    const id = record['id'];
    if (typeof name !== 'string' || name.length === 0) {
      continue;
    }
    calls.push({
      id: typeof id === 'string' && id.length > 0 ? id : `tool-call-${index}`,
      name: fromWire.get(name) ?? name,
      argumentsJson: typeof args === 'string' ? args : JSON.stringify(args ?? {}),
    });
  }
  return calls;
}

/**
 * OpenAI 兼容 Provider 适配器。
 *
 * @remarks 同一实现可承载 DeepSeek 主路由与 MiMo 回退，差异只在 Provider 标识、基地址、
 * 模型名与能力声明；路由器据能力声明决定能否使用原生 `tool-update`。
 */
export class OpenAiCompatibleProvider implements LlmProvider {
  /** Provider 标识。 */
  public readonly id: string;

  /** 能力声明。 */
  public readonly capabilities: ProviderCapabilities;

  private readonly options: OpenAiCompatibleOptions;
  private readonly chatUrl: string;

  /**
   * @param options 基地址、密钥、传输与能力配置。
   */
  public constructor(options: OpenAiCompatibleOptions) {
    const baseUrl = options.baseUrl.replace(/\/+$/, '');
    const chatPath = options.chatPath ?? '/chat/completions';
    this.id = options.providerId;
    this.options = options;
    this.chatUrl = `${baseUrl}${chatPath.startsWith('/') ? chatPath : `/${chatPath}`}`;
    this.capabilities = {
      vision: options.capabilities?.vision ?? false,
      nativeToolUpdate: options.capabilities?.nativeToolUpdate ?? false,
      reasoning: options.capabilities?.reasoning ?? false,
    };
  }

  /**
   * 执行一次 OpenAI 兼容调用。
   *
   * @param invocation 网关构造的调用请求。
   * @returns 标准响应。
   * @throws {@link ProviderError} 网络/HTTP/协议失败；不抛裸错误。
   */
  public async call(invocation: ProviderInvocation): Promise<LlmProviderResponse> {
    if (invocation.signal.aborted) {
      throw new ProviderError('canceled', '调用已取消');
    }
    // 工具名映射按请求建立：请求体、assistant 历史与响应解析共用同一份，避免三处规则漂移。
    const toolNames = createToolNameMapping(invocation.tools);
    const body = JSON.stringify(
      buildRequestBody(invocation, this.options, this.capabilities, toolNames),
    );
    let response: HttpResponse;
    try {
      response = await this.options.transport({
        url: this.chatUrl,
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json',
          authorization: `Bearer ${this.options.apiKey.reveal()}`,
          ...this.options.extraHeaders,
        },
        body,
        signal: invocation.signal,
      });
    } catch (error: unknown) {
      if (error instanceof ProviderError) {
        throw error;
      }
      if (invocation.signal.aborted) {
        throw new ProviderError('canceled', '调用已取消');
      }
      // 故意不透传传输层原始 message：可能包含 URL、请求头或上游正文。
      throw new ProviderError('network', 'Provider 网络请求失败');
    }
    if (response.status < 200 || response.status >= 300) {
      throw classifyHttpError(response.status, response.body, response.headers);
    }
    return parseSuccessResponse(response, invocation, toolNames);
  }
}

/**
 * 统计请求中的图片分片数（视觉输入张数）。
 *
 * @remarks OpenAI 兼容协议的 `usage` 只返回 token，不返回图片数；图片按「已发送的输入分片」
 * 计量，因此以请求消息中的 `image` 分片数为准，使 `ai_usage.image_count` 与真实视觉输入一致。
 */
function countImageParts(messages: readonly LlmMessage[]): number {
  let count = 0;
  for (const message of messages) {
    for (const part of message.parts ?? []) {
      if (part.type === 'image') {
        count += 1;
      }
    }
  }
  return count;
}

/** 解析成功响应；协议不完整按 `invalid_response` 处理。 */
function parseSuccessResponse(
  response: HttpResponse,
  invocation: ProviderInvocation,
  toolNames: ToolNameMapping,
): LlmProviderResponse {
  const parsed = asRecord(safeJsonParse(response.body));
  if (parsed === null) {
    throw new ProviderError('invalid_response', 'Provider 响应不是合法 JSON', {
      statusCode: response.status,
    });
  }
  const choices = parsed['choices'];
  const choice = Array.isArray(choices) ? asRecord(choices[0]) : null;
  const message = choice === null ? null : asRecord(choice['message']);
  if (choice === null || message === null) {
    throw new ProviderError('invalid_response', 'Provider 响应缺少 choices[0].message', {
      statusCode: response.status,
    });
  }
  const text = typeof message['content'] === 'string' ? message['content'] : '';
  // 思考模式把思维链放在与 content 同级的 reasoning_content；原样保留供下一轮 tools 请求回传。
  const reasoningContent =
    typeof message['reasoning_content'] === 'string' ? message['reasoning_content'] : undefined;
  const toolCalls = parseToolCalls(message['tool_calls'], toolNames.fromWire);
  const finishReason = parseFinishReason(choice['finish_reason'], toolCalls.length > 0);
  const usageRecord = asRecord(parsed['usage']);
  const inputTokens = usageRecord === null ? 0 : readNonNegativeInteger(usageRecord['prompt_tokens']);
  const outputTokens = usageRecord === null ? 0 : readNonNegativeInteger(usageRecord['completion_tokens']);
  const completionDetails = usageRecord === null ? null : asRecord(usageRecord['completion_tokens_details']);
  const reasoningTokens =
    completionDetails !== null
      ? readOptionalNonNegativeInteger(completionDetails['reasoning_tokens'])
      : usageRecord === null
        ? undefined
        : readOptionalNonNegativeInteger(usageRecord['reasoning_tokens']);
  // OpenAI 兼容响应不返回图片张数：按实际发送给 Provider 的图片分片计数，
  // 否则 `ai_usage.image_count` 恒为 0，识别能力无法按图片计量与核对成本。
  const imageCount = countImageParts(invocation.messages);
  const model = typeof parsed['model'] === 'string' && parsed['model'].length > 0 ? parsed['model'] : invocation.model;
  const jsonRequestId = typeof parsed['id'] === 'string' ? parsed['id'] : undefined;
  const requestId =
    jsonRequestId ??
    readHeader(response.headers, 'x-request-id') ??
    readHeader(response.headers, 'request-id');
  return {
    text,
    toolCalls,
    finishReason,
    usage: {
      inputTokens,
      outputTokens,
      imageCount,
      ...(reasoningTokens === undefined ? {} : { reasoningTokens }),
    },
    model,
    ...(jsonRequestId === undefined ? {} : { requestId: jsonRequestId }),
    ...(requestId === undefined ? {} : { providerRequestId: requestId }),
    ...(response.headersMs === undefined ? {} : { headersMs: response.headersMs }),
    ...(reasoningContent === undefined ? {} : { reasoningContent }),
  };
}

/** 读取非负整数；非法/缺失返回 0。 */
function readNonNegativeInteger(value: unknown): number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : 0;
}

/** 读取可选非负整数；非法/缺失返回 undefined。 */
function readOptionalNonNegativeInteger(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : undefined;
}

/**
 * 创建 OpenAI 兼容 Provider。
 *
 * @param options 适配器配置。
 * @returns Provider 实例。
 */
export function createOpenAiCompatibleProvider(options: OpenAiCompatibleOptions): OpenAiCompatibleProvider {
  return new OpenAiCompatibleProvider(options);
}

/** 工具 schema 在请求体中的形态（导出供测试断言，不承诺稳定）。 */
export type OpenAiToolSchema = JsonSchema;
/** 响应体 JSON 值形态（导出供测试构造假响应，不承诺稳定）。 */
export type OpenAiResponseJson = JsonValue;
