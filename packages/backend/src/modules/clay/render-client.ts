/**
 * Clay 渲染服务 HTTP 客户端（backend → `apps/renderer`）。
 *
 * 职责：按渲染服务的二进制帧协议调用 `POST /v1/render`（Bearer、deadline、retryable 重试），
 * 返回每张图的 buffer+sha256+尺寸、回执与 `renderKey`/`derivativeKey`；`health/version` 只读探针。
 *
 * 分层：线协议类型/常量、错误、canonical 哈希、帧解码、配置解析在
 * `clay-render-protocol.ts`（纯函数、可单测）；本文件只做 HTTP 编排（fetch/超时/重试/并发/错误规范化），
 * 并 re-export 协议符号，调用方只需 `import { ClayRenderClient } from './render-client.js'`。
 *
 * 约束：
 * - 不新增依赖（Node 24 `fetch`/`node:crypto`）；后端不依赖 clay-kit/clay-render；
 * - 渲染服务无状态、不写文件/DB：媒体落盘与 DB 绑定由调用方（worker render 任务）负责；
 * - 协议当前由渲染服务用 `sha256(JSON.stringify(ir))` 复核 `irHash`（非 canonical）：客户端发送
 *   `wireIrHash` 并在回执中校验；`renderKey/derivativeKey` 使用 canonical `irHash`（02 章 §6.2）。
 *
 * 权威文档：`implementation/04-render-and-client.md` §5/§7、`implementation/02-data-and-api.md` §6.2、
 * `implementation/render-client-adapter-notes.md`（worker 迁移建议）。
 */

import { randomUUID } from 'node:crypto';

import type {
  ClayIrLike,
  ClayRenderClientConfig,
  ClayRenderHealth,
  ClayRenderImage,
  ClayRenderPurpose,
  ClayRenderReceipt,
  ClayRenderResult,
  ClayRenderVersionInfo,
  ClayRenderViewId,
} from './clay-render-protocol.js';
import {
  CLAY_RENDER_MAX_RETRIES,
  CLAY_RENDER_SCHEMA_VERSION,
  ClayRenderClientError,
  assertImageNames,
  computeDerivativeKey,
  computeRenderKey,
  decodeRenderFrame,
  decodeRenderJson,
  hashClayIr,
  hashClayPalette,
  parseErrorPayload,
  protocolError,
  readClayRenderClientConfig,
} from './clay-render-protocol.js';

export * from './clay-render-protocol.js';

/** 渲染请求选项。 */
export interface ClayRenderOptions {
  /** 用途，默认 `model_render`。 */
  readonly purpose?: ClayRenderPurpose;
  /** 请求视角（默认服务端 `CLAY_VIEW_ORDER`=hero+front/right/back/left；hero 存在时服务端附带 thumb）。 */
  readonly views?: readonly ClayRenderViewId[];
  /** 本次调用的总预算（含重试与退避），默认 `config.timeoutMs`。 */
  readonly deadlineMs?: number;
  /** 覆盖参数（物品换色/缩放/朝向）。 */
  readonly overrides?: Readonly<{ primaryColor?: string; scale?: number; rotationY?: number }>;
  /** 主题/mood（透传；默认由服务端 preset 决定）。 */
  readonly theme?: string;
  readonly mood?: string;
  /** 请求编码：frame（默认，二进制帧）或 json（调试备选，服务端需支持 `?encoding=json`）。 */
  readonly encoding?: 'frame' | 'json';
  /** 幂等 requestId（缺省随机 UUID；重试复用同一个）。 */
  readonly requestId?: string;
  /** 外部取消信号（取消后不再重试，抛 `RENDER_CANCELED`）。 */
  readonly signal?: AbortSignal;
}

/** 请求/响应 fetch 的最小结构类型（避免依赖 DOM lib）。 */
export interface FetchResponseLike {
  readonly ok: boolean;
  readonly status: number;
  readonly headers: { get(name: string): string | null };
  arrayBuffer(): Promise<ArrayBuffer>;
  json(): Promise<unknown>;
  text(): Promise<string>;
}

/** fetch 端口（测试注入；缺省 `globalThis.fetch`）。 */
export type FetchLike = (
  url: string,
  init: {
    readonly method: string;
    readonly headers: Readonly<Record<string, string>>;
    readonly body?: string;
    readonly signal?: AbortSignal;
  },
) => Promise<FetchResponseLike>;

/** 客户端依赖（测试可注入；生产使用默认实现）。 */
export interface ClayRenderClientDeps {
  readonly fetchImpl?: FetchLike;
  readonly sleep?: (ms: number) => Promise<void>;
  readonly now?: () => number;
  readonly randomUUID?: () => string;
  /** 指数退避基数（毫秒，默认 200；测试可设 1）。 */
  readonly retryBaseDelayMs?: number;
}

/** 默认 sleep。 */
function sleepDefault(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

/** 默认 fetch 适配（Node 24 全局 fetch）。 */
const fetchDefault: FetchLike = (url, init) => {
  const fetchImpl = (globalThis as unknown as { fetch?: FetchLike }).fetch;
  if (fetchImpl === undefined) {
    throw new ClayRenderClientError('RENDER_NETWORK', '运行时不支持 fetch（需要 Node ≥18）');
  }
  return fetchImpl(url, init);
};

/** 一次尝试的 AbortSignal（超时 + 外部取消）。 */
interface AttemptSignal {
  readonly signal: AbortSignal;
  readonly cancel: () => void;
}

/** 构造一次尝试的 AbortSignal。 */
function createAttemptSignal(timeoutMs: number, external: AbortSignal | undefined): AttemptSignal {
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort();
  }, timeoutMs);
  let onExternalAbort: (() => void) | null = null;
  if (external !== undefined) {
    if (external.aborted) {
      controller.abort();
    } else {
      onExternalAbort = () => controller.abort();
      external.addEventListener('abort', onExternalAbort, { once: true });
    }
  }
  return {
    signal: controller.signal,
    cancel: () => {
      clearTimeout(timer);
      if (onExternalAbort !== null && external !== undefined) {
        external.removeEventListener('abort', onExternalAbort);
      }
    },
  };
}

/** 判断错误是否为 AbortError（Node undici/标准）。 */
function isAbortError(error: unknown): boolean {
  return (
    (typeof error === 'object' && error !== null && (error as { name?: unknown }).name === 'AbortError') ||
    (error instanceof Error && error.name === 'AbortError')
  );
}

/** 渲染客户端。 */
export class ClayRenderClient {
  private readonly config: ClayRenderClientConfig;
  private readonly fetchImpl: FetchLike;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly now: () => number;
  private readonly randomUUIDImpl: () => string;
  private readonly retryBaseDelayMs: number;
  private active = 0;
  private readonly waiters: (() => void)[] = [];

  /**
   * @param config 客户端配置（缺省从 env 读取）。
   * @param deps 可注入依赖（测试用）。
   */
  public constructor(
    config: ClayRenderClientConfig = readClayRenderClientConfig(),
    deps: ClayRenderClientDeps = {},
  ) {
    this.config = config;
    this.fetchImpl = deps.fetchImpl ?? fetchDefault;
    this.sleep = deps.sleep ?? sleepDefault;
    this.now = deps.now ?? (() => Date.now());
    this.randomUUIDImpl = deps.randomUUID ?? (() => randomUUID());
    this.retryBaseDelayMs = deps.retryBaseDelayMs ?? 200;
  }

  /** 当前配置（只读副本；便于审计/指标）。 */
  public getConfig(): ClayRenderClientConfig {
    return { ...this.config };
  }

  /** 取得并发槽位。 */
  private acquire(): Promise<void> {
    if (this.active < this.config.concurrency) {
      this.active += 1;
      return Promise.resolve();
    }
    return new Promise<void>((resolve) => {
      this.waiters.push(() => {
        this.active += 1;
        resolve();
      });
    });
  }

  /** 释放并发槽位并唤醒等待者。 */
  private release(): void {
    this.active -= 1;
    const next = this.waiters.shift();
    if (next !== undefined) next();
  }

  /** 计算退避毫秒（指数退避，上限 2s）。 */
  private backoffMs(attempt: number): number {
    return Math.min(2_000, this.retryBaseDelayMs * 2 ** (attempt - 1));
  }

  /** 带鉴权的请求头。 */
  private headers(extra: Readonly<Record<string, string>> = {}): Record<string, string> {
    const headers: Record<string, string> = { accept: 'application/octet-stream', ...extra };
    if (this.config.token !== null) headers['authorization'] = `Bearer ${this.config.token}`;
    return headers;
  }

  /** GET 请求（health/version 单次，无重试）。 */
  private async getJson(path: string, deadlineMs: number, external: AbortSignal | undefined): Promise<unknown> {
    const deadlineAt = this.now() + deadlineMs;
    const attempt = createAttemptSignal(Math.min(this.config.timeoutMs, deadlineMs), external);
    try {
      const response = await this.fetchImpl(`${this.config.baseUrl}${path}`, {
        method: 'GET',
        headers: this.headers({ accept: 'application/json' }),
        signal: attempt.signal,
      });
      if (!response.ok) {
        throw parseErrorPayload(await response.json().catch(() => null), response.status);
      }
      return await response.json();
    } catch (error: unknown) {
      throw this.normalizeThrown(error, external, deadlineAt, null);
    } finally {
      attempt.cancel();
    }
  }

  /** 把 fetch 异常/超时/取消规范化为客户端错误。 */
  private normalizeThrown(
    error: unknown,
    external: AbortSignal | undefined,
    deadlineAt: number,
    requestId: string | null,
  ): ClayRenderClientError {
    if (error instanceof ClayRenderClientError) return error;
    if (isAbortError(error)) {
      if (external?.aborted === true) {
        return new ClayRenderClientError('RENDER_CANCELED', '渲染请求已取消', {
          retryable: false,
          requestId,
          cause: error,
        });
      }
      if (this.now() >= deadlineAt) {
        return new ClayRenderClientError('RENDER_DEADLINE_EXCEEDED', '渲染总预算耗尽（deadline）', {
          retryable: false,
          requestId,
          cause: error,
        });
      }
      return new ClayRenderClientError('RENDER_TIMEOUT', '渲染请求超时', { retryable: true, requestId, cause: error });
    }
    const message = error instanceof Error ? error.message : String(error);
    return new ClayRenderClientError('RENDER_NETWORK', `渲染服务网络错误：${message}`, {
      retryable: true,
      requestId,
      cause: error,
    });
  }

  /**
   * 渲染一次 Clay IR。
   *
   * @param ir Clay IR（服务端为唯一内容源；此处只做协议层哈希/透传）。
   * @param options 用途/视角/deadline/覆盖参数等。
   * @returns 图片（buffer+sha256）、回执、`renderKey`/`derivativeKey`、canonical `irHash`。
   * @throws {ClayRenderClientError} `RENDER_*`（含 retryable/status/requestId）。
   */
  public async render(ir: ClayIrLike, options: ClayRenderOptions = {}): Promise<ClayRenderResult> {
    const deadlineMs = options.deadlineMs ?? this.config.timeoutMs;
    if (!Number.isFinite(deadlineMs) || deadlineMs <= 0) {
      throw new ClayRenderClientError('RENDER_CONFIG_INVALID', `deadlineMs 必须 >0（得到 ${String(deadlineMs)}）`);
    }
    const startedAt = this.now();
    const deadlineAt = startedAt + deadlineMs;
    const requestId = options.requestId ?? this.randomUUIDImpl();
    const encoding = options.encoding ?? 'frame';
    const canonicalIrHash = hashClayIr(ir);
    const paletteHash = hashClayPalette(ir.palette);
    // 服务端（renderer）已改用 @guiwei/clay-kit#hashIR 复核；客户端统一发送 canonical irHash。
    const wireIrHash = canonicalIrHash;
    const views = options.views;
    const wireBody = {
      schemaVersion: CLAY_RENDER_SCHEMA_VERSION,
      requestId,
      purpose: options.purpose ?? 'model_render',
      ir,
      irHash: wireIrHash,
      ...(options.overrides === undefined ? {} : { overrides: options.overrides }),
      ...(views === undefined ? {} : { views }),
      ...(options.theme === undefined ? {} : { theme: options.theme }),
      ...(options.mood === undefined ? {} : { mood: options.mood }),
    };
    const path = encoding === 'json' ? '/v1/render?encoding=json' : '/v1/render';
    await this.acquire();
    let lastError: ClayRenderClientError | null = null;
    try {
      for (let attemptIndex = 0; attemptIndex <= CLAY_RENDER_MAX_RETRIES; attemptIndex += 1) {
        const elapsed = this.now() - startedAt;
        const remaining = deadlineMs - elapsed;
        if (remaining <= 0) {
          throw new ClayRenderClientError('RENDER_DEADLINE_EXCEEDED', '渲染总预算耗尽（deadline）', {
            retryable: false,
            requestId,
            cause: lastError,
          });
        }
        const attempt = createAttemptSignal(Math.min(this.config.timeoutMs, remaining), options.signal);
        try {
          const response = await this.fetchImpl(`${this.config.baseUrl}${path}`, {
            method: 'POST',
            headers: this.headers({ 'content-type': 'application/json' }),
            body: JSON.stringify({
              ...wireBody,
              deadlineMs: Math.max(1, Math.round(Math.min(this.config.timeoutMs, remaining))),
            }),
            signal: attempt.signal,
          });
          if (!response.ok) {
            throw parseErrorPayload(await response.json().catch(() => null), response.status);
          }
          const decoded = await this.decodeResponse(response, encoding);
          if (decoded.receipt.requestId !== requestId) {
            throw protocolError(`回执 requestId 不匹配（${decoded.receipt.requestId} ≠ ${requestId}）`);
          }
          if (decoded.receipt.irHash !== wireIrHash) {
            throw protocolError('回执 irHash 与请求 IR 不一致');
          }
          assertImageNames(decoded.images, views);
          const renderKey = computeRenderKey({
            irHash: canonicalIrHash,
            irVersion: decoded.receipt.versions.irVersion,
            kitVersion: decoded.receipt.versions.kitVersion,
            presetVersion: decoded.receipt.versions.presetVersion,
            paletteHash,
          });
          const derivativeKey = computeDerivativeKey({
            renderKey,
            viewSetVersion: decoded.receipt.versions.viewSetVersion,
            rendererVersion: decoded.receipt.versions.rendererVersion,
            platform: decoded.receipt.platform,
          });
          return { images: decoded.images, receipt: decoded.receipt, renderKey, derivativeKey, irHash: canonicalIrHash };
        } catch (error: unknown) {
          const normalized = this.normalizeThrown(error, options.signal, deadlineAt, requestId);
          lastError = normalized;
          if (!normalized.retryable || attemptIndex >= CLAY_RENDER_MAX_RETRIES) {
            throw normalized;
          }
          const elapsedAfter = this.now() - startedAt;
          if (deadlineMs - elapsedAfter <= this.backoffMs(attemptIndex + 1)) {
            throw normalized;
          }
          await this.sleep(this.backoffMs(attemptIndex + 1));
        } finally {
          attempt.cancel();
        }
      }
      throw lastError ?? new ClayRenderClientError('RENDER_INTERNAL', '渲染重试循环异常结束', { requestId });
    } finally {
      this.release();
    }
  }

  /** 解码 HTTP 响应（帧或 JSON 调试）。 */
  private async decodeResponse(
    response: FetchResponseLike,
    encoding: 'frame' | 'json',
  ): Promise<{ readonly receipt: ClayRenderReceipt; readonly images: readonly ClayRenderImage[] }> {
    const contentType = response.headers.get('content-type') ?? '';
    if (encoding === 'json') {
      if (!contentType.includes('application/json')) {
        throw protocolError(`期望 application/json，实际「${contentType}」`);
      }
      return decodeRenderJson(await response.json().catch(() => null));
    }
    if (!contentType.includes('application/octet-stream')) {
      throw protocolError(`期望 application/octet-stream，实际「${contentType}」`);
    }
    return decodeRenderFrame(Buffer.from(await response.arrayBuffer()));
  }

  /**
   * 健康检查（单次；失败抛错误）。
   *
   * @param options deadline/signal。
   * @returns `{ok, service, status}`。
   */
  public async health(
    options: { readonly deadlineMs?: number; readonly signal?: AbortSignal } = {},
  ): Promise<ClayRenderHealth> {
    const deadlineMs = options.deadlineMs ?? this.config.timeoutMs;
    const payload = await this.getJson('/healthz', deadlineMs, options.signal);
    const record = typeof payload === 'object' && payload !== null ? (payload as Record<string, unknown>) : {};
    return { ok: record['ok'] === true, service: typeof record['service'] === 'string' ? record['service'] : null, status: 200 };
  }

  /**
   * 版本查询（单次；失败抛错误）。
   *
   * @param options deadline/signal。
   * @returns 渲染服务版本/平台/页面产物 sha。
   */
  public async version(
    options: { readonly deadlineMs?: number; readonly signal?: AbortSignal } = {},
  ): Promise<ClayRenderVersionInfo> {
    const deadlineMs = options.deadlineMs ?? this.config.timeoutMs;
    const payload = await this.getJson('/version', deadlineMs, options.signal);
    if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) {
      throw protocolError('/version 响应必须是对象');
    }
    const record = payload as Record<string, unknown>;
    const requireString = (key: string): string => {
      const value = record[key];
      if (typeof value !== 'string' || value.length === 0) {
        throw protocolError(`/version.${key} 缺失`);
      }
      return value;
    };
    return {
      service: typeof record['service'] === 'string' ? record['service'] : null,
      rendererVersion: requireString('rendererVersion'),
      platform: requireString('platform'),
      runtimeSha256: typeof record['runtimeSha256'] === 'string' ? record['runtimeSha256'] : null,
      threeVersion: typeof record['threeVersion'] === 'string' ? record['threeVersion'] : null,
      presetVersion: requireString('presetVersion'),
      viewSetVersion: requireString('viewSetVersion'),
    };
  }
}
