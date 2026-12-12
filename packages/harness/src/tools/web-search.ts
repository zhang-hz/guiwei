/**
 * 联网搜索端口与 `web.search` 工具契约（REQ-0166、ADR-137）。
 *
 * 职责：为 AI 添加/补全与模型生产提供只读联网参考能力：
 * - `WebSearchPort` 抽象搜索执行（可注入 Mock/HTTP 实现；测试不访问外网）；
 * - `web.search` 工具声明（名称/描述/输入输出 schema）与 Harness/Harness 生产工具共用；
 * - 失败降级：搜索不可用/网络受限时返回 `degraded=true` 的空结果，由调用方跳过、不阻塞本轮生成
 *   （不把错误抛进模型上下文）。
 *
 * 权威文档：`docs/architecture/backend/ai-harness.md` §7–§10；`model-generation.md` §2–§6；
 * ADR-137（AI 添加/补全与生产模型生成可联网搜索；addition-only）。
 *
 * 约束：搜索结果为外部公开资料摘要，只作为建议参考，不写系统记忆/业务表；不把密钥/正文写日志；
 * 结果进入上下文前由 Harness 按 retention 剪枝。默认 HTTP 端口从环境变量读取部署配置
 * （`WEB_SEARCH_URL`、可选 `WEB_SEARCH_API_KEY`；缺省时返回不可用端口并由工具降级）。
 *
 * 维护归属：AI Harness 与网关（backend-platform）。
 */
import type { LlmToolDeclaration } from '../contracts/call.js';
import type { JsonSchema } from '../schema/json-schema.js';

/** 搜索来源引用。 */
export interface WebSearchCitation {
  /** 页面标题。 */
  readonly title: string;
  /** 来源 URL（仅 http/https）。 */
  readonly url: string;
  /** 摘要片段（≤300 字符）。 */
  readonly snippet: string;
}

/** 一次搜索的结果。 */
export interface WebSearchResult {
  /** 查询词（回显，便于审计）。 */
  readonly query: string;
  /** 摘要文本（公开资料归纳，非系统记忆）。 */
  readonly summary: string;
  /** 来源引用（按相关性排序）。 */
  readonly citations: readonly WebSearchCitation[];
}

/** 搜索调用选项。 */
export interface WebSearchOptions {
  /** 期望条数（1–8，默认 5）。 */
  readonly limit?: number;
  /** 取消信号（随模型调用/任务取消传播）。 */
  readonly signal?: AbortSignal;
}

/** 搜索端口（可注入 Mock/HTTP/Provider 原生搜索实现）。 */
export interface WebSearchPort {
  /**
   * 执行一次联网搜索。
   *
   * @param query 查询词（1–200 字符）。
   * @param options 条数与取消信号。
   * @returns 摘要与来源引用。
   * @throws {@link WebSearchUnavailableError} 未配置/网络失败等（由工具执行器降级为跳过结果）。
   */
  search(query: string, options?: WebSearchOptions): Promise<WebSearchResult>;
}

/** 搜索不可用（未配置/网络受限/响应非法）。 */
export class WebSearchUnavailableError extends Error {
  /** 稳定原因码（进入降级结果的 `reason`，不含敏感信息）。 */
  public readonly code: string;

  /**
   * @param code 稳定原因码。
   * @param message 可读原因（不含密钥）。
   */
  public constructor(code: string, message: string) {
    super(message);
    this.name = 'WebSearchUnavailableError';
    this.code = code;
  }
}

/** 工具名（与共享 AI 工具注册表一致）。 */
export const WEB_SEARCH_TOOL_NAME = 'web.search';

/** 工具用途描述（进入 Provider 工具声明，不进入业务 Prompt）。 */
export const WEB_SEARCH_TOOL_DESCRIPTION =
  '联网搜索公开资料，返回摘要与来源引用；只读参考，不写系统记忆，不可用时跳过。';

/** 工具输入 schema。 */
export const WEB_SEARCH_INPUT_SCHEMA: JsonSchema = {
  type: 'object',
  properties: {
    query: { type: 'string', minLength: 1, maxLength: 200 },
    limit: { type: 'integer', minimum: 1, maximum: 8 },
  },
  required: ['query'],
  additionalProperties: false,
};

/** 工具输出 schema（degraded 表示搜索不可用、已跳过）。 */
export const WEB_SEARCH_OUTPUT_SCHEMA: JsonSchema = {
  type: 'object',
  properties: {
    query: { type: 'string' },
    summary: { type: 'string' },
    citations: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          url: { type: 'string' },
          snippet: { type: 'string' },
        },
        required: ['title', 'url', 'snippet'],
        additionalProperties: false,
      },
    },
    degraded: { type: 'boolean' },
    reason: { type: 'string' },
  },
  required: ['query', 'summary', 'citations', 'degraded'],
  additionalProperties: false,
};

/** Provider 工具声明（供运行时 AI 与生产 Profile 共用）。 */
export const WEB_SEARCH_TOOL_DECLARATION: LlmToolDeclaration = Object.freeze({
  name: WEB_SEARCH_TOOL_NAME,
  description: WEB_SEARCH_TOOL_DESCRIPTION,
  inputSchema: WEB_SEARCH_INPUT_SCHEMA,
});

/** 工具规范化输出。 */
export interface WebSearchToolOutput {
  /** 查询词。 */
  readonly query: string;
  /** 摘要（降级时为空串或跳过说明）。 */
  readonly summary: string;
  /** 来源引用。 */
  readonly citations: readonly WebSearchCitation[];
  /** 是否降级（搜索不可用/参数非法时跳过，不阻塞）。 */
  readonly degraded: boolean;
  /** 降级原因码（正常为 null）。 */
  readonly reason: string | null;
}

/** 单次搜索条数上限（工具/端口共用）。 */
const MAX_CITATIONS = 8;

/** 摘要片段最长字符数。 */
const MAX_SNIPPET_CHARS = 300;

/** 把外部结果限制为安全的引用形状。 */
function normalizeCitation(value: unknown): WebSearchCitation | null {
  if (typeof value !== 'object' || value === null) return null;
  const record = value as Record<string, unknown>;
  const title = typeof record['title'] === 'string' ? record['title'].trim() : '';
  const url = typeof record['url'] === 'string' ? record['url'].trim() : '';
  const snippet = typeof record['snippet'] === 'string' ? record['snippet'].trim() : '';
  if (title.length === 0 || snippet.length === 0) return null;
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(url);
  } catch {
    return null;
  }
  if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') return null;
  return { title: title.slice(0, 200), url: parsedUrl.toString(), snippet: snippet.slice(0, MAX_SNIPPET_CHARS) };
}

/**
 * 创建不可用搜索端口（未配置/测试降级用）。
 *
 * @param reason 原因码（默认 `WEB_SEARCH_UNCONFIGURED`）。
 * @returns 每次调用都抛 {@link WebSearchUnavailableError} 的端口。
 */
export function createUnavailableWebSearchPort(
  reason = 'WEB_SEARCH_UNCONFIGURED',
): WebSearchPort {
  return {
    async search(): Promise<WebSearchResult> {
      throw new WebSearchUnavailableError(reason, '联网搜索未配置或不可用');
    },
  };
}

/** HTTP 搜索端口选项。 */
export interface HttpWebSearchPortOptions {
  /** 搜索服务端点（POST，JSON `{query, limit}`；响应 `{summary, results:[{title,url,snippet}]}`）。 */
  readonly endpoint: string;
  /** 可选 Bearer 密钥（只从部署配置读取，不落仓库/日志）。 */
  readonly apiKey?: string | undefined;
  /** fetch 实现（测试注入；默认全局 fetch）。 */
  readonly fetchImpl?: typeof fetch;
  /** 单次超时毫秒（默认 8000；超时视为不可用）。 */
  readonly timeoutMs?: number;
}

/**
 * 创建 HTTP 搜索端口（部署配置驱动；失败统一抛 {@link WebSearchUnavailableError}）。
 *
 * @param options 端点、可选密钥、fetch 与超时。
 * @returns 搜索端口。
 */
export function createHttpWebSearchPort(options: HttpWebSearchPortOptions): WebSearchPort {
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const timeoutMs = options.timeoutMs ?? 8_000;
  return {
    async search(query: string, searchOptions: WebSearchOptions = {}): Promise<WebSearchResult> {
      const limit = Math.min(MAX_CITATIONS, Math.max(1, Math.trunc(searchOptions.limit ?? 5)));
      const timeoutSignal = AbortSignal.timeout(timeoutMs);
      const signal =
        searchOptions.signal === undefined
          ? timeoutSignal
          : AbortSignal.any([searchOptions.signal, timeoutSignal]);
      let response: Response;
      try {
        response = await fetchImpl(options.endpoint, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            accept: 'application/json',
            ...(options.apiKey === undefined ? {} : { authorization: `Bearer ${options.apiKey}` }),
          },
          body: JSON.stringify({ query, limit }),
          signal,
        });
      } catch (error) {
        throw new WebSearchUnavailableError(
          'WEB_SEARCH_NETWORK_ERROR',
          error instanceof Error ? error.message.slice(0, 120) : '联网搜索网络失败',
        );
      }
      if (!response.ok) {
        throw new WebSearchUnavailableError(
          'WEB_SEARCH_HTTP_ERROR',
          `联网搜索服务返回 ${response.status}`,
        );
      }
      let payload: unknown;
      try {
        payload = await response.json();
      } catch {
        throw new WebSearchUnavailableError('WEB_SEARCH_INVALID_RESPONSE', '联网搜索结果不是合法 JSON');
      }
      if (typeof payload !== 'object' || payload === null) {
        throw new WebSearchUnavailableError('WEB_SEARCH_INVALID_RESPONSE', '联网搜索结果结构非法');
      }
      const record = payload as Record<string, unknown>;
      const summary = typeof record['summary'] === 'string' ? record['summary'].trim().slice(0, 4_000) : '';
      const rawResults = Array.isArray(record['results']) ? record['results'] : [];
      const citations: WebSearchCitation[] = [];
      for (const item of rawResults) {
        const citation = normalizeCitation(item);
        if (citation !== null) citations.push(citation);
        if (citations.length >= limit) break;
      }
      if (summary.length === 0 && citations.length === 0) {
        throw new WebSearchUnavailableError('WEB_SEARCH_EMPTY_RESULT', '联网搜索未返回可用结果');
      }
      return { query, summary, citations };
    },
  };
}

/**
 * 从部署环境变量创建默认搜索端口。
 *
 * @param env 环境变量（默认 `process.env`；只读取 `WEB_SEARCH_URL`/`WEB_SEARCH_API_KEY`）。
 * @returns HTTP 端口；未配置时返回不可用端口（工具降级、不阻塞生成）。
 */
export function createDefaultWebSearchPort(
  env: Readonly<Record<string, string | undefined>> = process.env,
): WebSearchPort {
  const endpoint = env['WEB_SEARCH_URL'];
  if (typeof endpoint !== 'string' || endpoint.length === 0) {
    return createUnavailableWebSearchPort();
  }
  const apiKey = env['WEB_SEARCH_API_KEY'];
  return createHttpWebSearchPort({ endpoint, ...(apiKey === undefined ? {} : { apiKey }) });
}

/** 读取输入参数（防御式；非法时抛错由 execute 归一为降级）。 */
function readInput(input: unknown): { readonly query: string; readonly limit: number } {
  if (typeof input !== 'object' || input === null) {
    throw new WebSearchUnavailableError('WEB_SEARCH_INVALID_QUERY', '搜索参数必须是对象');
  }
  const record = input as Record<string, unknown>;
  const query = typeof record['query'] === 'string' ? record['query'].trim() : '';
  if (query.length === 0 || query.length > 200) {
    throw new WebSearchUnavailableError('WEB_SEARCH_INVALID_QUERY', '搜索词长度必须为 1–200 字符');
  }
  const rawLimit = record['limit'];
  const limit =
    typeof rawLimit === 'number' && Number.isFinite(rawLimit)
      ? Math.min(MAX_CITATIONS, Math.max(1, Math.trunc(rawLimit)))
      : 5;
  return { query, limit };
}

/**
 * 执行 `web.search` 工具（失败跳过不阻塞）。
 *
 * @param port 搜索端口。
 * @param input 工具输入（`{query, limit?}`）。
 * @returns 规范化结果；不可用/网络失败/参数非法时返回 `degraded=true` 空结果。
 */
export async function executeWebSearch(
  port: WebSearchPort,
  input: unknown,
): Promise<WebSearchToolOutput> {
  let parsed: { readonly query: string; readonly limit: number };
  try {
    parsed = readInput(input);
  } catch (error) {
    return {
      query: '',
      summary: '',
      citations: [],
      degraded: true,
      reason: error instanceof WebSearchUnavailableError ? error.code : 'WEB_SEARCH_INVALID_QUERY',
    };
  }
  try {
    const result = await port.search(parsed.query, { limit: parsed.limit });
    return {
      query: result.query,
      summary: result.summary.slice(0, 4_000),
      citations: result.citations.slice(0, parsed.limit),
      degraded: false,
      reason: null,
    };
  } catch (error) {
    return {
      query: parsed.query,
      summary: '',
      citations: [],
      degraded: true,
      reason: error instanceof WebSearchUnavailableError ? error.code : 'WEB_SEARCH_UNAVAILABLE',
    };
  }
}

/**
 * 渲染工具结果供模型上下文使用（摘要 + 来源列表；有界长度）。
 *
 * @param output 工具输出。
 * @returns 纯文本（≤4,500 字符）。
 */
export function renderWebSearchToolResult(output: WebSearchToolOutput): string {
  if (output.degraded) {
    return `联网搜索不可用（${output.reason ?? 'WEB_SEARCH_UNAVAILABLE'}），已跳过；请基于已有信息继续。`;
  }
  const lines = [`查询：${output.query}`, `摘要：${output.summary}`];
  output.citations.forEach((citation, index) => {
    lines.push(`来源${index + 1}：${citation.title} — ${citation.url}`);
  });
  return lines.join('\n').slice(0, 4_500);
}
