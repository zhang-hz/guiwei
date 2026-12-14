/**
 * HTTP 客户端：同源 `/api/v1` 请求的统一入口。
 *
 * 职责（frontend §5.3）：
 * - Cookie 会话（`credentials: include`），无 CORS、无 token 存储；
 * - 请求头：读 `If-None-Match`、写 `If-Match`/`Idempotency-Key`、全请求 `X-Request-Id`；
 * - 响应：JSON 解析、304 复用、Problem+JSON → {@link AppError}；
 * - 超时：普通请求默认 10s，单次调用可覆盖或关闭；上传与大预算管理操作不套用普通请求超时；
 *   读请求网络错误/5xx 指数退避重试 2 次；写请求不自动重试；
 * - 取消：外部 AbortSignal 中止后不重试、不转换成业务错误。
 *
 * 约束：本模块不持有 React 状态、不读写业务缓存；只对单次 HTTP 交换负责。
 */
import {
  API_BASE_PATH,
  API_HEADERS,
  formatVersionEtag,
  PROBLEM_CONTENT_TYPE,
} from "@guiwei/shared/http";

import {
  AppError,
  appErrorFromNetwork,
  appErrorFromParse,
  appErrorFromProblem,
} from "./app-error";
import { createUlid } from "./request-id";
import { publishResponseWarnings } from "./warnings-bus";
import type {
  BinaryResult,
  FetchLike,
  QueryParams,
  ReadOptions,
  ReadResult,
  WriteMethod,
  WriteOptions,
  WriteResult,
} from "./types";

/** 普通请求超时（毫秒）；上传与 SSE 使用各自的超时策略。 */
export const DEFAULT_TIMEOUT_MS = 10_000;

/** 读请求最大重试次数（网络错误与 5xx）。 */
export const DEFAULT_READ_RETRIES = 2;

export interface HttpClientOptions {
  /** API 基路径；默认同源 `/api/v1`。 */
  baseUrl?: string;
  /** fetch 实现；测试注入假实现。 */
  fetchImpl?: FetchLike;
  /** 默认单次请求超时，默认 10s；单次调用可用 `timeoutMs` 覆盖或关闭。 */
  timeoutMs?: number;
  /** 读请求重试次数，默认 2。 */
  readRetries?: number;
  /** 重试退避的休眠实现；测试注入即时返回。 */
  sleep?: (milliseconds: number) => Promise<void>;
  /** 抖动随机源，取值范围 `[0,1)`。 */
  random?: () => number;
  /** 请求 id 生成器；默认 ULID。 */
  requestIdFactory?: () => string;
  /** 401 钩子：全局登出与跳转由会话层挂载，HTTP 层不直接操作路由。 */
  onUnauthorized?: (error: AppError) => void;
  /** 403 钩子：用于页面提示与权限态刷新。 */
  onForbidden?: (error: AppError) => void;
}

/** 读调用附加参数。 */
export interface ReadCallOptions extends ReadOptions {
  query?: QueryParams;
}

/** 写调用附加参数。 */
export interface WriteCallOptions extends WriteOptions {
  query?: QueryParams;
  body?: unknown;
}

/** 原始字节写调用附加参数（发行物资产暂存等 octet-stream 端点）。 */
export interface RawWriteCallOptions extends WriteOptions {
  query?: QueryParams;
  /** 原始字节体；调用方负责内容寻址摘要与大小。 */
  rawBody: Blob;
  /** 请求 Content-Type；模型库资产暂存固定 `application/octet-stream`。 */
  contentType: string;
}

/** 默认休眠实现。 */
function defaultSleep(milliseconds: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, milliseconds);
  });
}

/** 判断是否为取消导致的异常；取消不进入重试，也不转成 AppError。 */
export function isAbortError(error: unknown): boolean {
  return (
    (error instanceof DOMException && error.name === "AbortError") ||
    (error instanceof Error && error.name === "AbortError")
  );
}

/**
 * 从 `Content-Disposition` 解析文件名。
 *
 * 只接受 `filename="..."` 形式（服务端契约只用 ASCII 文件名）；缺失或非法返回 null，
 * 由调用方按 `guiwei-<code>-<W>x<H>mm-<variant>.<ext>` 兜底。
 */
function parseContentDispositionFilename(header: string | null): string | null {
  if (!header) return null;
  const match = /filename="([^"]+)"/u.exec(header);
  return match?.[1] ?? null;
}

/** 把渲染尺寸响应头解析为整数 dots；缺失/非法返回 null。 */
function readIntegerHeader(headers: Headers, name: string): number | null {
  const raw = headers.get(name);
  if (raw === null) return null;
  const value = Number.parseInt(raw, 10);
  return Number.isFinite(value) ? value : null;
}

export class HttpClient {
  private readonly baseUrl: string;
  private readonly fetchImpl: FetchLike;
  private readonly timeoutMs: number;
  private readonly readRetries: number;
  private readonly sleep: (milliseconds: number) => Promise<void>;
  private readonly random: () => number;
  private readonly requestIdFactory: () => string;
  private readonly onUnauthorized?: (error: AppError) => void;
  private readonly onForbidden?: (error: AppError) => void;

  constructor(options: HttpClientOptions = {}) {
    this.baseUrl = options.baseUrl ?? API_BASE_PATH;
    this.fetchImpl = options.fetchImpl ?? ((input, init) => fetch(input, init));
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.readRetries = options.readRetries ?? DEFAULT_READ_RETRIES;
    this.sleep = options.sleep ?? defaultSleep;
    this.random = options.random ?? Math.random;
    this.requestIdFactory = options.requestIdFactory ?? createUlid;
    this.onUnauthorized = options.onUnauthorized;
    this.onForbidden = options.onForbidden;
  }

  /**
   * 条件读：GET + JSON。
   *
   * @param path API 路径（不含基路径，已由调用方完成段编码）。
   * @param options 查询参数、取消信号与缓存 ETag。
   * @returns 200 的 DTO 或 304 的「未修改」标记。
   */
  async read<T>(path: string, options: ReadCallOptions = {}): Promise<ReadResult<T>> {
    const url = this.buildUrl(path, options.query);
    const requestId = this.requestIdFactory();
    const headers = new Headers({ Accept: "application/json" });
    headers.set(API_HEADERS.requestId, requestId);
    if (options.etag) headers.set(API_HEADERS.ifNoneMatch, options.etag);
    for (const [name, value] of Object.entries(options.headers ?? {})) {
      headers.set(name, value);
    }

    for (let attempt = 0; ; attempt += 1) {
      try {
        const response = await this.fetchWithTimeout(
          url,
          {
            method: "GET",
            headers,
            credentials: "include",
            signal: options.signal,
          },
          this.requestTimeoutMs(options.timeoutMs),
        );
        const etag = response.headers.get(API_HEADERS.etag);
        if (response.status === 304) {
          return { data: null, etag: etag ?? options.etag ?? null, notModified: true };
        }
        if (response.ok) {
          const data = await this.parseJson<T>(response, requestId);
          // 软约束警告按作用域只提示、不阻断；发布失败不回滚读结果。
          publishResponseWarnings(data, { requestPath: path });
          return { data, etag, notModified: false };
        }
        throw await this.toAppError(response, requestId);
      } catch (error) {
        if (isAbortError(error)) throw error;
        const retryable = this.isRetryable(error);
        if (!retryable || attempt >= this.readRetries) throw this.normalizeError(error);
        const base = 250 * 2 ** attempt;
        const jitter = Math.floor(this.random() * 100);
        await this.sleep(base + jitter);
      }
    }
  }

  /**
   * 写请求：JSON 体 + 版本/幂等头。
   *
   * 写请求不自动重试：重试会产生重复副作用，必须由用户显式触发并复用幂等键。
   */
  async write<T>(
    method: WriteMethod,
    path: string,
    options: WriteCallOptions = {},
  ): Promise<WriteResult<T>> {
    const url = this.buildUrl(path, options.query);
    const requestId = this.requestIdFactory();
    const headers = new Headers({ Accept: "application/json" });
    headers.set(API_HEADERS.requestId, requestId);
    if (options.body !== undefined) headers.set("Content-Type", "application/json");
    if (options.ifMatch !== undefined && options.ifMatch !== null) {
      headers.set(
        API_HEADERS.ifMatch,
        typeof options.ifMatch === "number" ? formatVersionEtag(options.ifMatch) : options.ifMatch,
      );
    }
    if (options.idempotencyKey) headers.set(API_HEADERS.idempotencyKey, options.idempotencyKey);

    let response: Response;
    try {
      response = await this.fetchWithTimeout(
        url,
        {
          method,
          headers,
          credentials: "include",
          body: options.body === undefined ? undefined : JSON.stringify(options.body),
          signal: options.signal,
        },
        this.requestTimeoutMs(options.timeoutMs),
      );
    } catch (error) {
      if (isAbortError(error)) throw error;
      throw this.normalizeError(error);
    }

    if (!response.ok) throw await this.toAppError(response, requestId);
    const data = await this.parseJson<T>(response, requestId);
    // 上传 complete 等写成功路径同样消费 warnings；成功语义保持不变。
    publishResponseWarnings(data, { requestPath: path });
    return {
      data,
      etag: response.headers.get(API_HEADERS.etag),
      replayed: response.headers.get(API_HEADERS.idempotentReplayed) === "true",
    };
  }

  /**
   * 原始字节写 + JSON 响应（发行物导入资产暂存）。
   *
   * 与 {@link write} 的差异只在请求体：调用方提供 `Blob` 与显式 `Content-Type`，HTTP 层不做
   * JSON 序列化；仍复用版本/幂等头、超时、取消、Problem+JSON 错误映射与 warnings 消费。
   * 不自动重试：内容寻址暂存虽幂等，但重试应由调用方带着同一幂等键显式发起。
   *
   * @param method 写方法（资产暂存为 `PUT`）。
   * @param path API 路径（段已编码）。
   * @param options 原始字节、Content-Type、查询参数、版本/幂等头与取消信号。
   * @returns 解析后的 JSON 写结果；失败抛 `AppError`。
   */
  async writeRawJson<T>(
    method: WriteMethod,
    path: string,
    options: RawWriteCallOptions,
  ): Promise<WriteResult<T>> {
    const url = this.buildUrl(path, options.query);
    const requestId = this.requestIdFactory();
    const headers = new Headers({ Accept: "application/json" });
    headers.set(API_HEADERS.requestId, requestId);
    headers.set("Content-Type", options.contentType);
    if (options.ifMatch !== undefined && options.ifMatch !== null) {
      headers.set(
        API_HEADERS.ifMatch,
        typeof options.ifMatch === "number" ? formatVersionEtag(options.ifMatch) : options.ifMatch,
      );
    }
    if (options.idempotencyKey) headers.set(API_HEADERS.idempotencyKey, options.idempotencyKey);

    let response: Response;
    try {
      response = await this.fetchWithTimeout(
        url,
        {
          method,
          headers,
          credentials: "include",
          body: options.rawBody,
          signal: options.signal,
        },
        this.requestTimeoutMs(options.timeoutMs),
      );
    } catch (error) {
      if (isAbortError(error)) throw error;
      throw this.normalizeError(error);
    }
    if (!response.ok) throw await this.toAppError(response, requestId);
    const data = await this.parseJson<T>(response, requestId);
    publishResponseWarnings(data, { requestPath: path });
    return {
      data,
      etag: response.headers.get(API_HEADERS.etag),
      replayed: response.headers.get(API_HEADERS.idempotentReplayed) === "true",
    };
  }

  /**
   * 二进制读：GET + Blob（标签 PNG/PDF）。
   *
   * 与 JSON 读的差异：不解析响应体为 JSON、不重试（渲染是纯读但重试会重复占用渲染预算，
   * 由用户显式重试）；仍复用超时、取消、Problem+JSON 错误映射与 `X-Request-Id`。
   *
   * @param path API 路径（段已编码）。
   * @param options 查询参数、取消信号。
   * @returns 字节 + 契约渲染头派生字段；缺失头为 null。
   */
  async readBinary(path: string, options: ReadCallOptions = {}): Promise<BinaryResult> {
    return this.requestBinary("GET", path, options);
  }

  /**
   * 二进制写：POST + Blob（批量多页 PDF 生成）。
   *
   * 生成端点虽为 POST，但服务端约定纯读 0 写；不自动重试，失败由调用方决定是否重试。
   */
  async writeBinary(
    method: WriteMethod,
    path: string,
    options: WriteCallOptions = {},
  ): Promise<BinaryResult> {
    return this.requestBinary(method, path, options);
  }

  /** 二进制请求实现：拼头、超时、错误映射与文件头解析。 */
  private async requestBinary(
    method: WriteMethod | "GET",
    path: string,
    options: WriteCallOptions,
  ): Promise<BinaryResult> {
    const url = this.buildUrl(path, options.query);
    const requestId = this.requestIdFactory();
    const headers = new Headers({ Accept: "image/png, application/pdf, application/json" });
    headers.set(API_HEADERS.requestId, requestId);
    if (options.body !== undefined) headers.set("Content-Type", "application/json");
    let response: Response;
    try {
      response = await this.fetchWithTimeout(
        url,
        {
          method,
          headers,
          credentials: "include",
          body: options.body === undefined ? undefined : JSON.stringify(options.body),
          signal: options.signal,
        },
        this.requestTimeoutMs(options.timeoutMs),
      );
    } catch (error) {
      if (isAbortError(error)) throw error;
      throw this.normalizeError(error);
    }
    if (!response.ok) throw await this.toAppError(response, requestId);
    const blob = await response.blob();
    return {
      blob,
      filename: parseContentDispositionFilename(
        response.headers.get("Content-Disposition"),
      ),
      contentType: response.headers.get("Content-Type") ?? blob.type,
      renderKey: response.headers.get("X-Label-Render-Key"),
      widthDots: readIntegerHeader(response.headers, "X-Label-Width-Dots"),
      heightDots: readIntegerHeader(response.headers, "X-Label-Height-Dots"),
      variant: response.headers.get("X-Label-Variant"),
      code: response.headers.get("X-Label-Code"),
    };
  }

  /** 拼接基路径、段路径与查询串；布尔按契约显式转为 `1`/`0`。 */
  private buildUrl(path: string, query?: QueryParams): string {
    const params = new URLSearchParams();
    if (query) {
      for (const [key, value] of Object.entries(query)) {
        if (value === undefined || value === null) continue;
        if (typeof value === "boolean") params.set(key, value ? "1" : "0");
        else params.set(key, String(value));
      }
    }
    const search = params.toString();
    return `${this.baseUrl}${path}${search ? `?${search}` : ""}`;
  }

  /**
   * 解析本次请求的有效总超时。
   *
   * 调用级覆盖优先于客户端默认；`0`、负数与 `null` 均表示不设总时长上限，避免把上传或
   * 服务端已有事务预算的长操作误判为普通请求超时。
   */
  private requestTimeoutMs(override: number | null | undefined): number | null {
    const value = override === undefined ? this.timeoutMs : override;
    return value !== null && value > 0 ? value : null;
  }

  /**
   * 单次 fetch + 可选总超时控制。
   *
   * 外部取消始终透传；只有调用方（或客户端默认）给出有效超时值时才启动计时器。
   * 超时转换为网络错误（可重试），并在 detail 中标注超时来源。
   */
  private async fetchWithTimeout(
    url: string,
    init: RequestInit,
    timeoutMs: number | null,
  ): Promise<Response> {
    const controller = new AbortController();
    const external = init.signal ?? null;
    let timedOut = false;
    const abortExternal = () => controller.abort(external?.reason);
    if (external) {
      if (external.aborted) abortExternal();
      else external.addEventListener("abort", abortExternal, { once: true });
    }
    const timer =
      timeoutMs === null
        ? null
        : setTimeout(() => {
            timedOut = true;
            controller.abort();
          }, timeoutMs);
    try {
      return await this.fetchImpl(url, { ...init, signal: controller.signal });
    } catch (error) {
      if (timedOut) throw appErrorFromNetwork(error, { timeout: true });
      throw error;
    } finally {
      if (timer !== null) clearTimeout(timer);
      external?.removeEventListener("abort", abortExternal);
    }
  }

  /** 解析 JSON 响应体；空体（204 等）按 `undefined` 处理，异常抛解析错误。 */
  private async parseJson<T>(response: Response, requestId: string): Promise<T> {
    const text = await response.text();
    if (text.trim().length === 0) return undefined as T;
    try {
      return JSON.parse(text) as T;
    } catch (error) {
      throw appErrorFromParse(error, requestId);
    }
  }

  /** 错误响应 → AppError，并触发 401/403 全局钩子。 */
  private async toAppError(response: Response, headerRequestId: string): Promise<AppError> {
    let payload: unknown;
    const contentType = response.headers.get("Content-Type") ?? "";
    if (contentType.includes(PROBLEM_CONTENT_TYPE) || contentType.includes("json")) {
      try {
        payload = JSON.parse(await response.text()) as unknown;
      } catch {
        payload = null;
      }
    }
    const error = appErrorFromProblem(payload, response.status, headerRequestId);
    if (error.status === 401) this.onUnauthorized?.(error);
    if (error.status === 403) this.onForbidden?.(error);
    return error;
  }

  /** 读重试判定：网络错误与 5xx；取消、4xx、业务错误不重试。 */
  private isRetryable(error: unknown): boolean {
    if (isAbortError(error)) return false;
    if (error instanceof AppError) {
      if (error.isNetworkError) return true;
      return error.status >= 500;
    }
    // 非 AppError 的未知异常（如 fetch 抛 TypeError）视为网络错误。
    return true;
  }

  /** 非 AppError 统一归一化为网络错误。 */
  private normalizeError(error: unknown): AppError {
    if (error instanceof AppError) return error;
    return appErrorFromNetwork(error);
  }
}

/** 创建默认 HTTP 客户端；应用装配与测试可各自注入选项。 */
export function createHttpClient(options: HttpClientOptions = {}): HttpClient {
  return new HttpClient(options);
}

export type { WriteMethod, WriteOptions, WriteResult, ReadOptions, ReadResult, QueryParams };
