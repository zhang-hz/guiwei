/**
 * API 行为测试客户端（基于 fetch，无第三方依赖）。
 *
 * 用途：为 P3 后端/API 行为级测试提供统一请求能力，覆盖 HTTP 全局约定（data-and-api §6）：
 * - 会话 Cookie 维护（`__Host-guiwei_sid`），使多请求共享同一登录态；
 * - `X-Request-Id`、`Idempotency-Key`、`If-Match`/`If-None-Match` 头部构造与回显；
 * - `application/problem+json` 解析与状态/错误码断言入口；
 * - 超时、分页游标遍历、ETag 条件读（304）辅助；
 * - 只允许访问本机回环测试地址，避免测试误连部署实例或外部站点。
 *
 * 类型边界：当前最小接口按 data-and-api §6.2/§6.5 手工描述；`packages/shared` 的
 * api 契约模块稳定后，应将 Problem/Page 等类型替换为 `import type { ... } from '@guiwei/shared'`，
 * 本文件只消费契约、不定义第二套 DTO 语义。
 *
 * 注释：实现中的「为什么」写在此处，具体请求流程在对应函数内说明。
 */

import { randomUUID } from 'node:crypto';

/** 允许的测试主机：仅本机回环（测试库/API 均经本地端口或 SSH 隧道访问）。 */
const LOOPBACK_HOSTNAMES = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);

/** 默认单请求超时；长任务/SSE 由调用方显式传更长时间。 */
export const DEFAULT_REQUEST_TIMEOUT_MS = 15_000;

/** Problem+JSON 的结构化视图（data-and-api §6.2），扩展字段按需透传。 */
export interface ApiProblem {
  readonly type?: string;
  readonly title: string;
  readonly status: number;
  readonly code: string;
  readonly detail?: string;
  readonly instance?: string;
  readonly requestId: string;
  readonly errors?: readonly { path: string; message: string }[];
  readonly current?: unknown;
  readonly currentVersion?: number;
  readonly remaining?: number;
  readonly requested?: number;
  readonly fallback?: 'manual' | 'keyword' | 'basic_stats';
  readonly retryAfter?: number;
}

/** 游标分页响应（data-and-api §6.5）；`total` 仅管理台/通知列表返回。 */
export interface CursorPage<T> {
  readonly items: readonly T[];
  readonly nextCursor: string | null;
  readonly hasMore: boolean;
  readonly total?: number;
}

/** 单次 API 响应视图：正文已解析，头部与状态保留用于契约断言。 */
export interface ApiResponse<T = unknown> {
  readonly status: number;
  readonly ok: boolean;
  /** 304 条件读时为 true，且 body 为 undefined。 */
  readonly notModified: boolean;
  readonly headers: Headers;
  readonly requestId?: string;
  readonly etag?: string;
  readonly contentType?: string;
  readonly body: T;
  readonly problem?: ApiProblem;
  readonly durationMs: number;
  readonly url: string;
}

/** 请求参数：头部字段可用专用参数传入，避免调用方手写头部字符串。 */
export interface ApiRequestOptions {
  readonly method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  readonly path: string;
  readonly query?: Readonly<Record<string, string | number | boolean | undefined | null>>;
  readonly body?: unknown;
  readonly headers?: Readonly<Record<string, string>>;
  readonly timeoutMs?: number;
  readonly signal?: AbortSignal;
  /** 显式请求 ID；缺省自动生成 UUID（服务端允许 ULID/UUID 形式的幂等追踪 ID）。 */
  readonly requestId?: string;
  /** 幂等键；写端点按 §7.17 要求时必须传入。 */
  readonly idempotencyKey?: string;
  readonly ifMatch?: string;
  readonly ifNoneMatch?: string;
  /** 是否携带 cookie jar 中的会话 Cookie，默认 true。 */
  readonly withCookies?: boolean;
}

/** 客户端配置。 */
export interface ApiClientOptions {
  readonly baseUrl: string;
  readonly fetchImpl?: typeof fetch;
  readonly defaultTimeoutMs?: number;
  readonly defaultHeaders?: Readonly<Record<string, string>>;
}

/** 客户端实例。 */
export interface ApiClient {
  readonly baseUrl: string;
  readonly cookies: CookieJar;
  request<T = unknown>(options: ApiRequestOptions): Promise<ApiResponse<T>>;
  get<T = unknown>(path: string, options?: Omit<ApiRequestOptions, 'method' | 'path'>): Promise<ApiResponse<T>>;
  post<T = unknown>(path: string, options?: Omit<ApiRequestOptions, 'method' | 'path'>): Promise<ApiResponse<T>>;
  put<T = unknown>(path: string, options?: Omit<ApiRequestOptions, 'method' | 'path'>): Promise<ApiResponse<T>>;
  patch<T = unknown>(path: string, options?: Omit<ApiRequestOptions, 'method' | 'path'>): Promise<ApiResponse<T>>;
  delete<T = unknown>(path: string, options?: Omit<ApiRequestOptions, 'method' | 'path'>): Promise<ApiResponse<T>>;
  /** 清空 cookie jar（模拟退出登录或重建测试身份）。 */
  clearCookies(): void;
}

/** API 客户端超时错误：与业务错误区分，便于断言「请求确实被超时中断」。 */
export class ApiTimeoutError extends Error {
  readonly code = 'API_TIMEOUT';
  readonly timeoutMs: number;

  constructor(timeoutMs: number, url: string) {
    super(`API 请求超时（${timeoutMs}ms）：${url}`);
    this.name = 'ApiTimeoutError';
    this.timeoutMs = timeoutMs;
  }
}

/** 校验基础地址只指向本机回环；测试 API 不允许指向外部地址或部署实例。 */
export function assertLoopbackBaseUrl(rawBaseUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawBaseUrl);
  } catch {
    throw new Error(`API 基础地址不合法：${rawBaseUrl}`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`API 基础地址只允许 http/https，实际为 ${parsed.protocol}`);
  }
  if (!LOOPBACK_HOSTNAMES.has(parsed.hostname)) {
    throw new Error(
      `API 测试只允许本机回环地址（127.0.0.1/localhost/::1），实际为 ${parsed.hostname}；` +
        '测试必须经本机端口或 SSH 隧道访问，禁止直连部署实例。',
    );
  }
  return parsed;
}

/**
 * 会话 Cookie 容器。
 *
 * 只保留 `name=value` 与过期时间，不解析 Secure/HttpOnly/SameSite 等浏览器策略：
 * 测试客户端不是浏览器，这些属性由服务端设置、由真机浏览器强制；测试需要的是
 * 「同一 cookie jar 中多请求共享会话」这一行为。过期 cookie 会按 Expires/Max-Age 淘汰。
 */
export class CookieJar {
  private readonly cookies = new Map<string, { value: string; expiresAt?: number }>();

  /** 从响应头吸收 Set-Cookie；无 Set-Cookie 时不改动现有会话。 */
  addFromResponse(headers: Headers): void {
    const setCookieHeaders = readSetCookieHeaders(headers);
    for (const header of setCookieHeaders) {
      const segments = header.split(';').map((segment) => segment.trim());
      const first = segments[0] ?? '';
      const separatorIndex = first.indexOf('=');
      if (separatorIndex <= 0) continue;
      const name = first.slice(0, separatorIndex).trim();
      const value = first.slice(separatorIndex + 1).trim();
      if (!name) continue;

      let expiresAt: number | undefined;
      for (const segment of segments.slice(1)) {
        const lower = segment.toLowerCase();
        if (lower.startsWith('max-age=')) {
          const seconds = Number.parseInt(lower.slice('max-age='.length), 10);
          if (Number.isFinite(seconds)) expiresAt = Date.now() + seconds * 1000;
        } else if (lower.startsWith('expires=')) {
          const timestamp = Date.parse(segment.slice('expires='.length));
          if (Number.isFinite(timestamp)) expiresAt = timestamp;
        }
      }

      if (expiresAt !== undefined && expiresAt <= Date.now()) {
        this.cookies.delete(name);
      } else {
        this.cookies.set(name, { value, expiresAt });
      }
    }
  }

  /** 生成请求用 Cookie 头；无可用 cookie 时返回 undefined，避免发送空头。 */
  toHeaderValue(): string | undefined {
    const now = Date.now();
    const parts: string[] = [];
    for (const [name, entry] of this.cookies) {
      if (entry.expiresAt !== undefined && entry.expiresAt <= now) {
        this.cookies.delete(name);
        continue;
      }
      parts.push(`${name}=${entry.value}`);
    }
    return parts.length > 0 ? parts.join('; ') : undefined;
  }

  /** 当前 cookie 名称（断言会话建立/清理用），按名称排序保证输出稳定。 */
  names(): string[] {
    return [...this.cookies.keys()].sort();
  }

  clear(): void {
    this.cookies.clear();
  }
}

/**
 * 兼容 Headers 的 Set-Cookie 读取：Node 20+ 提供 `getSetCookie()`；旧实现只给了合并字符串，
 * 此时按「逗号后紧跟 name=」的启发式拆分，避免 Expires 中的逗号被误切。
 */
function readSetCookieHeaders(headers: Headers): string[] {
  const getSetCookie = (headers as Headers & { getSetCookie?: () => string[] }).getSetCookie;
  if (typeof getSetCookie === 'function') return getSetCookie.call(headers);
  const merged = headers.get('set-cookie');
  if (!merged) return [];
  return merged.split(/,(?=\s*[^;,=\s]+=)/u).map((part) => part.trim());
}

/** 由请求参数构建查询串；undefined/null 参数直接忽略，避免发送空值改变服务端语义。 */
function buildQueryString(query: ApiRequestOptions['query']): string {
  if (!query) return '';
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === null) continue;
    params.append(key, String(value));
  }
  const serialized = params.toString();
  return serialized.length > 0 ? `?${serialized}` : '';
}

/** 判断 content-type 是否为 JSON 系（含 problem+json）；大小写与 charset 参数不敏感。 */
function isJsonContentType(contentType: string | null): boolean {
  if (!contentType) return false;
  const normalized = contentType.toLowerCase();
  return normalized.includes('application/json') || normalized.includes('application/problem+json');
}

/** 解析正文：304/空正文返回 undefined；JSON 系解析为对象，text 系保留字符串。 */
function parseBody(contentType: string | null, text: string): unknown {
  if (text.length === 0) return undefined;
  if (!isJsonContentType(contentType)) return text;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

/** 从响应推导 Problem：优先 content-type，其次状态码 + 结构字段，避免漏掉非标准错误响应。 */
function extractProblem(status: number, contentType: string | null, body: unknown): ApiProblem | undefined {
  if (typeof body !== 'object' || body === null) return undefined;
  const candidate = body as Record<string, unknown>;
  const looksLikeProblem = typeof candidate.title === 'string' && typeof candidate.status === 'number';
  const isProblemContentType = (contentType ?? '').toLowerCase().includes('application/problem+json');
  if (!isProblemContentType && !(status >= 400 && looksLikeProblem)) return undefined;
  if (!looksLikeProblem) return undefined;
  return body as unknown as ApiProblem;
}

/**
 * 组合超时信号与调用方信号：任一触发都会中断请求；超时单独包装为 ApiTimeoutError，
 * 以便测试区分「等待过久」与「连接失败/主动取消」。
 */
function createRequestSignal(
  timeoutMs: number,
  callerSignal: AbortSignal | undefined,
): { signal: AbortSignal; timedOut: () => boolean } {
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  const signal = callerSignal ? AbortSignal.any([callerSignal, timeoutSignal]) : timeoutSignal;
  return { signal, timedOut: () => timeoutSignal.aborted };
}

function createClient(options: ApiClientOptions): ApiClient {
  const parsedBaseUrl = assertLoopbackBaseUrl(options.baseUrl);
  const baseUrl = parsedBaseUrl.toString().replace(/\/$/u, '');
  const fetchImpl = options.fetchImpl ?? fetch;
  const defaultTimeoutMs = options.defaultTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
  const cookieJar = new CookieJar();

  async function request<T = unknown>(requestOptions: ApiRequestOptions): Promise<ApiResponse<T>> {
    const method = requestOptions.method ?? 'GET';
    const url = `${baseUrl}${requestOptions.path}${buildQueryString(requestOptions.query)}`;
    const timeoutMs = requestOptions.timeoutMs ?? defaultTimeoutMs;
    const requestId = requestOptions.requestId ?? randomUUID();

    const headers = new Headers(options.defaultHeaders);
    headers.set('accept', 'application/json, application/problem+json, text/event-stream');
    headers.set('x-request-id', requestId);
    if (requestOptions.idempotencyKey) headers.set('idempotency-key', requestOptions.idempotencyKey);
    if (requestOptions.ifMatch) headers.set('if-match', requestOptions.ifMatch);
    if (requestOptions.ifNoneMatch) headers.set('if-none-match', requestOptions.ifNoneMatch);

    let bodyInit: RequestInit['body'] | undefined;
    if (requestOptions.body !== undefined) {
      if (
        typeof requestOptions.body === 'string' ||
        requestOptions.body instanceof ArrayBuffer ||
        requestOptions.body instanceof Uint8Array
      ) {
        bodyInit = requestOptions.body as RequestInit['body'];
      } else {
        headers.set('content-type', 'application/json; charset=utf-8');
        bodyInit = JSON.stringify(requestOptions.body);
      }
    }

    if (requestOptions.withCookies !== false) {
      const cookieHeader = cookieJar.toHeaderValue();
      if (cookieHeader) headers.set('cookie', cookieHeader);
    }
    for (const [name, value] of Object.entries(requestOptions.headers ?? {})) {
      headers.set(name, value);
    }

    const { signal, timedOut } = createRequestSignal(timeoutMs, requestOptions.signal);
    const startedAt = performance.now();
    let response: Response;
    try {
      response = await fetchImpl(url, {
        method,
        headers,
        body: bodyInit,
        signal,
        redirect: 'manual',
      });
    } catch (error) {
      if (timedOut()) throw new ApiTimeoutError(timeoutMs, url);
      throw error;
    }
    const durationMs = Math.round((performance.now() - startedAt) * 10) / 10;

    cookieJar.addFromResponse(response.headers);

    const responseContentType = response.headers.get('content-type');
    const responseRequestId = response.headers.get('x-request-id') ?? undefined;
    const etag = response.headers.get('etag') ?? undefined;

    // 304 无正文；按 HTTP 语义返回 notModified 标记，调用方可复用本地缓存。
    if (response.status === 304) {
      return {
        status: 304,
        ok: true,
        notModified: true,
        headers: response.headers,
        requestId: responseRequestId,
        etag,
        contentType: responseContentType ?? undefined,
        body: undefined as T,
        durationMs,
        url,
      };
    }

    const rawBody = await response.text();
    const parsedBody = parseBody(responseContentType, rawBody) as T;
    const problem = extractProblem(response.status, responseContentType, parsedBody);

    return {
      status: response.status,
      ok: response.status >= 200 && response.status < 300,
      notModified: false,
      headers: response.headers,
      requestId: responseRequestId,
      etag,
      contentType: responseContentType ?? undefined,
      body: parsedBody,
      problem,
      durationMs,
      url,
    };
  }

  return {
    baseUrl,
    cookies: cookieJar,
    request,
    get: (path, requestOptions = {}) => request({ ...requestOptions, method: 'GET', path }),
    post: (path, requestOptions = {}) => request({ ...requestOptions, method: 'POST', path }),
    put: (path, requestOptions = {}) => request({ ...requestOptions, method: 'PUT', path }),
    patch: (path, requestOptions = {}) => request({ ...requestOptions, method: 'PATCH', path }),
    delete: (path, requestOptions = {}) => request({ ...requestOptions, method: 'DELETE', path }),
    clearCookies: () => cookieJar.clear(),
  };
}

/** 创建 API 测试客户端；基础地址必须为本机回环。 */
export function createApiClient(options: ApiClientOptions): ApiClient {
  return createClient(options);
}

/**
 * ETag 条件读：携带 If-None-Match 发起 GET。
 * 服务端返回 304 时 `notModified=true`，否则返回新正文与新 ETag（缓存复验场景）。
 */
export function conditionalGet<T = unknown>(
  client: ApiClient,
  path: string,
  etag: string,
  options: Omit<ApiRequestOptions, 'method' | 'path' | 'ifNoneMatch'> = {},
): Promise<ApiResponse<T>> {
  return client.get<T>(path, { ...options, ifNoneMatch: etag });
}

/** 构建游标分页查询参数；limit 上限按端点服务端校验（搜索 ≤50、管理台 ≤100）。 */
export function buildCursorQuery(
  params: Readonly<{ cursor?: string | null; limit?: number; sort?: string }>,
): Record<string, string> {
  const query: Record<string, string> = {};
  if (params.cursor) query.cursor = params.cursor;
  if (params.limit !== undefined) query.limit = String(params.limit);
  if (params.sort) query.sort = params.sort;
  return query;
}

/**
 * 遍历游标分页直到 `hasMore=false`，返回按页顺序合并的条目。
 * 上限 `maxPages` 防止服务端分页逻辑缺陷把测试拖死；命中上限直接抛错，而不是静默截断。
 */
export async function collectCursorPages<T>(
  client: ApiClient,
  path: string,
  options: { limit?: number; maxPages?: number; query?: Readonly<Record<string, string | number>> } = {},
): Promise<T[]> {
  const maxPages = options.maxPages ?? 20;
  const items: T[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < maxPages; page += 1) {
    const response: ApiResponse<CursorPage<T>> = await client.get<CursorPage<T>>(path, {
      query: {
        ...buildCursorQuery({ cursor, limit: options.limit ?? 20 }),
        ...options.query,
      },
    });
    if (!response.ok) {
      throw new Error(`分页请求失败：GET ${path} 返回 ${response.status}`);
    }
    const pageBody: CursorPage<T> = response.body;
    if (typeof pageBody !== 'object' || pageBody === null || !Array.isArray(pageBody.items)) {
      throw new Error(`分页响应不是 CursorPage 结构：GET ${path}`);
    }
    items.push(...pageBody.items);
    if (!pageBody.hasMore || !pageBody.nextCursor) return items;
    cursor = pageBody.nextCursor;
  }
  throw new Error(`分页遍历超过 ${maxPages} 页仍未结束：GET ${path}`);
}
