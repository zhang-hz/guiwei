/**
 * SSE（Server-Sent Events）测试辅助。
 *
 * 覆盖规格（data-and-api §6.9）：`text/event-stream`、`event: progress/done/error`、心跳注释行 `: ping`、
 * `id` 续传（`Last-Event-ID`）、终态事件后服务端关闭连接。测试目标可以是本地 mock server（基座自测），
 * 也可以是 P3 后的真实后端任务进度流。
 *
 * 设计：
 * - 解析器为增量纯函数：不假设 chunk 边界与 `\n`/`\r\n` 混用，按规范在空行处派发事件；
 * - 连接辅助基于 fetch ReadableStream，支持外部 signal、首位响应超时、事件读取超时；
 * - 断线重连工具记录重连次数与最近 `Last-Event-ID`，供断言「从 seq 之后续传」；
 * - 与浏览器/后端解耦，不依赖具体业务端点：测试只需给出事件流 URL 与期望事件数。
 *
 * 边界：不实现浏览器 EventSource 语义（Cookie 跨域策略、自动重连退避的完整实现），
 * 测试用显式重连循环代替，便于断言重连次数与续传头。
 */

import { assertLoopbackBaseUrl } from './api-client';

/** 单条 SSE 事件；未出现的字段为 undefined。 */
export interface SseEvent {
  readonly id?: string;
  readonly event?: string;
  readonly data: string;
  readonly retryMs?: number;
}

/** 增量解析器接口：push 喂入解码后的文本块，flush 处理流结束时的残块。 */
export interface SseParser {
  push(chunk: string): SseEvent[];
  flush(): SseEvent[];
}

/** 解析器选项：心跳注释行不计入事件，但可回调用于断言心跳存在。 */
export interface SseParserOptions {
  readonly onComment?: (comment: string) => void;
}

function normalizeLineEndings(text: string): string {
  return text.replace(/\r\n/gu, '\n').replace(/\r/gu, '\n');
}

/** 解析单个事件块（不含分隔空行）；纯注释块返回 undefined。 */
function parseEventBlock(block: string, options: SseParserOptions): SseEvent | undefined {
  const dataLines: string[] = [];
  let eventName: string | undefined;
  let eventId: string | undefined;
  let retryMs: number | undefined;

  for (const line of block.split('\n')) {
    if (line.length === 0) continue;
    if (line.startsWith(':')) {
      options.onComment?.(line.slice(1).trim());
      continue;
    }
    const separatorIndex = line.indexOf(':');
    const field = separatorIndex === -1 ? line : line.slice(0, separatorIndex);
    let value = separatorIndex === -1 ? '' : line.slice(separatorIndex + 1);
    if (value.startsWith(' ')) value = value.slice(1);

    switch (field) {
      case 'data':
        dataLines.push(value);
        break;
      case 'event':
        eventName = value;
        break;
      case 'id':
        // 规范：含 U+0000 的 id 必须忽略。
        if (!value.includes('\u0000')) eventId = value;
        break;
      case 'retry': {
        const parsed = Number.parseInt(value, 10);
        if (Number.isFinite(parsed) && parsed >= 0) retryMs = parsed;
        break;
      }
      default:
        // 未知字段按规范忽略，保持向前兼容。
        break;
    }
  }

  if (dataLines.length === 0 && eventName === undefined && eventId === undefined) {
    return undefined;
  }
  return {
    id: eventId,
    event: eventName,
    data: dataLines.join('\n'),
    retryMs,
  };
}

/**
 * 创建增量 SSE 解析器。
 * 事件以空行分隔；chunk 边界可能落在任意位置，包括 `\r` 与 `\n` 之间。
 */
export function createSseParser(options: SseParserOptions = {}): SseParser {
  let buffer = '';

  const drainCompleteEvents = (): SseEvent[] => {
    const events: SseEvent[] = [];
    for (;;) {
      const match = /\n\n/u.exec(buffer);
      if (!match || match.index === undefined) break;
      const block = buffer.slice(0, match.index);
      buffer = buffer.slice(match.index + 2);
      const event = parseEventBlock(block, options);
      if (event) events.push(event);
    }
    return events;
  };

  return {
    push(chunk) {
      buffer = normalizeLineEndings(buffer + chunk);
      return drainCompleteEvents();
    },
    flush() {
      const remainder = buffer.trimEnd();
      buffer = '';
      if (remainder.length === 0) return [];
      const event = parseEventBlock(remainder, options);
      return event ? [event] : [];
    },
  };
}

/** SSE 超时错误：连接或等待事件超时，与连接失败区分。 */
export class SseTimeoutError extends Error {
  readonly code = 'SSE_TIMEOUT';

  constructor(message: string) {
    super(message);
    this.name = 'SseTimeoutError';
  }
}

/** SSE 连接选项。 */
export interface SseStreamOptions {
  readonly headers?: Readonly<Record<string, string>>;
  /** 建立连接并拿到响应头的超时。 */
  readonly connectTimeoutMs?: number;
  /** 等待下一条事件的超时；超时抛 SseTimeoutError，便于断言服务端不再推送。 */
  readonly eventTimeoutMs?: number;
  readonly signal?: AbortSignal;
  /** 断线续传头：上一次收到的最后事件 id。 */
  readonly lastEventId?: string;
  readonly fetchImpl?: typeof fetch;
  readonly onComment?: (comment: string) => void;
}

/** SSE 连接句柄：事件异步迭代、主动关闭。 */
export interface SseConnection {
  readonly response: Response;
  readonly events: AsyncGenerator<SseEvent, void, void>;
  close(): Promise<void>;
}

const DEFAULT_CONNECT_TIMEOUT_MS = 15_000;
const DEFAULT_EVENT_TIMEOUT_MS = 30_000;

/** 校验并返回 SSE URL（仅本机回环，与 API 测试安全边界一致）。 */
export function assertLoopbackSseUrl(rawUrl: string): URL {
  assertLoopbackBaseUrl(rawUrl);
  return new URL(rawUrl);
}

/**
 * 打开 SSE 连接。
 * 返回后由调用方迭代 `events`；必须调用 `close()`（建议在 finally）取消底层 reader。
 */
export async function openSseStream(rawUrl: string, options: SseStreamOptions = {}): Promise<SseConnection> {
  const url = assertLoopbackSseUrl(rawUrl);
  const fetchImpl = options.fetchImpl ?? fetch;
  const controller = new AbortController();
  const signal = options.signal
    ? AbortSignal.any([options.signal, controller.signal])
    : controller.signal;
  const connectSignal = AbortSignal.any([
    signal,
    AbortSignal.timeout(options.connectTimeoutMs ?? DEFAULT_CONNECT_TIMEOUT_MS),
  ]);

  const headers = new Headers(options.headers);
  headers.set('accept', 'text/event-stream');
  headers.set('cache-control', 'no-cache');
  if (options.lastEventId !== undefined) headers.set('last-event-id', options.lastEventId);

  let response: Response;
  try {
    response = await fetchImpl(url.toString(), {
      method: 'GET',
      headers,
      signal: connectSignal,
      redirect: 'manual',
    });
  } catch (error) {
    controller.abort();
    if (connectSignal.aborted) throw new SseTimeoutError(`SSE 连接超时：${url.toString()}`);
    throw error;
  }
  if (!response.ok) {
    controller.abort();
    throw new Error(`SSE 连接失败：GET ${url.toString()} 返回 ${response.status}`);
  }
  if (!response.body) {
    controller.abort();
    throw new Error(`SSE 响应无正文流：${url.toString()}`);
  }

  const decoder = new TextDecoder();
  const reader = response.body.getReader();
  const parser = createSseParser({ onComment: options.onComment });
  const eventTimeoutMs = options.eventTimeoutMs ?? DEFAULT_EVENT_TIMEOUT_MS;
  let closed = false;

  async function* iterate(): AsyncGenerator<SseEvent, void, void> {
    try {
      for (;;) {
        const result = await withTimeout(reader.read(), eventTimeoutMs, `SSE 事件等待超时：${url.toString()}`);
        if (result.done) {
          for (const event of parser.flush()) yield event;
          return;
        }
        const chunk = decoder.decode(result.value, { stream: true });
        for (const event of parser.push(chunk)) yield event;
      }
    } finally {
      // 正常结束或被 break 时都要释放底层 reader，避免 mock server 连接悬挂。
      await reader.cancel().catch(() => undefined);
    }
  }

  const events = iterate();
  return {
    response,
    events,
    async close() {
      if (closed) return;
      closed = true;
      controller.abort();
      await reader.cancel().catch(() => undefined);
      await events.return().catch(() => undefined);
    },
  };
}

/** Promise + 超时；超时抛 SseTimeoutError 并取消原 Promise（由上层 reader 负责清理）。 */
function withTimeout<T>(promise: Promise<T>, timeoutMs: number, message: string): Promise<T> {
  return Promise.race([
    promise,
    new Promise<never>((_resolve, reject) => {
      const timer = setTimeout(() => reject(new SseTimeoutError(message)), timeoutMs);
      timer.unref?.();
      promise.finally(() => clearTimeout(timer)).catch(() => undefined);
    }),
  ]);
}

/** 收集事件：达到 count 或流关闭即返回；整体超时由 maxWaitMs 控制。 */
export async function collectSseEvents(
  rawUrl: string,
  options: SseStreamOptions & { readonly count: number; readonly maxWaitMs?: number },
): Promise<SseEvent[]> {
  const connection = await openSseStream(rawUrl, options);
  const events: SseEvent[] = [];
  try {
    const iteration = (async () => {
      for await (const event of connection.events) {
        events.push(event);
        if (events.length >= options.count) return;
      }
    })();
    await withTimeout(iteration, options.maxWaitMs ?? 10_000, `SSE 收集 ${options.count} 条事件超时`);
    return events;
  } finally {
    await connection.close();
  }
}

/** 重连续传结果：事件、实际尝试次数、最近事件 id。 */
export interface SseReconnectResult {
  readonly events: SseEvent[];
  readonly attempts: number;
  readonly lastEventId?: string;
}

/**
 * 带重连的事件收集：流提前关闭或连接失败时，用最近 `Last-Event-ID` 重连续传，
 * 直到收集满 count 或达到 maxAttempts。用于验证「id 续传不重复、不丢事件」。
 */
export async function collectSseEventsWithReconnect(
  rawUrl: string,
  options: SseStreamOptions & {
    readonly count: number;
    readonly maxAttempts?: number;
    readonly retryDelayMs?: number;
    readonly onReconnect?: (attempt: number, lastEventId: string | undefined) => void;
  },
): Promise<SseReconnectResult> {
  const maxAttempts = options.maxAttempts ?? 3;
  const retryDelayMs = options.retryDelayMs ?? 50;
  const events: SseEvent[] = [];
  let lastEventId = options.lastEventId;
  let attempts = 0;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    attempts = attempt;
    const connection = await openSseStream(rawUrl, { ...options, lastEventId });
    try {
      for await (const event of connection.events) {
        events.push(event);
        if (event.id !== undefined) lastEventId = event.id;
        if (events.length >= options.count) {
          return { events, attempts, lastEventId };
        }
      }
    } catch (error) {
      if (events.length >= options.count) return { events, attempts, lastEventId };
      if (attempt >= maxAttempts) throw error;
    } finally {
      await connection.close();
    }
    if (events.length >= options.count || attempt >= maxAttempts) break;
    options.onReconnect?.(attempt + 1, lastEventId);
    await new Promise((resolve) => setTimeout(resolve, retryDelayMs));
  }

  return { events, attempts, lastEventId };
}
