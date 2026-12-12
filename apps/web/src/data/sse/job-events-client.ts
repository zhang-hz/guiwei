/**
 * 任务事件流客户端（SSE + 轮询回退）。
 *
 * 权威依据：`frontend.md` §6.5、§9.4 与 `data-and-api.md` §6.9。
 *
 * 行为：
 * - 连接 `GET /jobs/:id/events`，按 `Last-Event-ID` 续传，终态事件后主动关闭；
 * - 连接失败按指数退避重连，超过上限降级为 `GET /jobs/:id` 轮询（1–2s 退避），
 *   轮询到终态即停止；降级不向用户显示为错误页，只在任务卡上展示当前状态；
 * - 取消（unsubscribe/外部 signal）立即中止连接与定时器，不产生额外事件。
 *
 * 边界：SSE 只承载任务/导出/模型进度，不用于业务数据失效（业务缓存用 ETag + 聚焦重取）。
 */
import { AppError, isAppError } from "../http/app-error";
import type { FetchLike } from "../http/types";
import type {
  JobResponse,
  SseDoneEvent,
  SseErrorEvent,
  SseProgressEvent,
} from "@guiwei/shared";
import { type SseFrame, SseParser } from "./event-parser";

/** 任务事件联合：与后端 SSE 事件一一对应。 */
export type JobEvent =
  | { type: "progress"; id?: string; payload: SseProgressEvent }
  | { type: "done"; id?: string; payload: SseDoneEvent }
  | { type: "error"; id?: string; payload: SseErrorEvent };

export interface JobEventsHandlers {
  onEvent: (event: JobEvent) => void;
  /** 连接异常（进入重连/轮询前）的一次性提示；不要求界面展示为错误页。 */
  onDegraded?: (reason: "reconnect" | "polling" | "closed", error?: unknown) => void;
}

/** 轮询回退接口：由 jobs 阅读方法适配，返回任务当前状态。 */
export interface JobPoller {
  poll(jobId: string, signal?: AbortSignal): Promise<JobResponse>;
}

export interface JobEventsClientOptions {
  /** API 基路径（同源），默认 `/api/v1`。 */
  baseUrl?: string;
  /** fetch 实现；测试注入。 */
  fetchImpl?: FetchLike;
  /** 休眠实现；测试注入即时返回。 */
  sleep?: (milliseconds: number) => Promise<void>;
  /** 初始重连上限（超过后切换轮询），默认 3。 */
  maxReconnects?: number;
  /** 轮询间隔上限（毫秒），默认 2000。 */
  pollIntervalMs?: number;
  /** 轮询回退实现；未提供则不回退（保持重连）。 */
  poller?: JobPoller;
}

interface Subscription {
  controller: AbortController;
  stopped: boolean;
  lastEventId?: string;
  attempts: number;
  pollTimer?: ReturnType<typeof setTimeout>;
}

/** 判断事件是否为终态（done/error）。 */
function isTerminal(event: JobEvent): boolean {
  return event.type === "done" || event.type === "error";
}

/** 从 SSE 帧解析为强类型任务事件；未知事件名丢弃（前向兼容心跳/新字段）。 */
function parseFrame(frame: SseFrame): JobEvent | null {
  let payload: unknown;
  try {
    payload = JSON.parse(frame.data) as unknown;
  } catch {
    return null;
  }
  if (frame.event === "progress") {
    return { type: "progress", id: frame.id, payload: payload as SseProgressEvent };
  }
  if (frame.event === "done") {
    return { type: "done", id: frame.id, payload: payload as SseDoneEvent };
  }
  if (frame.event === "error") {
    return { type: "error", id: frame.id, payload: payload as SseErrorEvent };
  }
  return null;
}

export class JobEventsClient {
  private readonly baseUrl: string;
  private readonly fetchImpl: FetchLike;
  private readonly sleep: (milliseconds: number) => Promise<void>;
  private readonly maxReconnects: number;
  private readonly pollIntervalMs: number;
  private readonly poller?: JobPoller;

  constructor(options: JobEventsClientOptions = {}) {
    this.baseUrl = options.baseUrl ?? "/api/v1";
    this.fetchImpl = options.fetchImpl ?? ((input, init) => fetch(input, init));
    this.sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    this.maxReconnects = options.maxReconnects ?? 3;
    this.pollIntervalMs = options.pollIntervalMs ?? 2000;
    this.poller = options.poller;
  }

  /**
   * 订阅任务事件；返回取消函数（幂等）。
   *
   * @param jobId 任务 id。
   * @param handlers 事件与降级回调。
   */
  subscribe(jobId: string, handlers: JobEventsHandlers): () => void {
    const subscription: Subscription = {
      controller: new AbortController(),
      stopped: false,
      attempts: 0,
    };
    void this.run(jobId, subscription, handlers);
    return () => this.stop(subscription);
  }

  /** 停止订阅：中止连接并清理轮询定时器。 */
  private stop(subscription: Subscription): void {
    if (subscription.stopped) return;
    subscription.stopped = true;
    subscription.controller.abort();
    if (subscription.pollTimer) clearTimeout(subscription.pollTimer);
  }

  private async run(
    jobId: string,
    subscription: Subscription,
    handlers: JobEventsHandlers,
  ): Promise<void> {
    while (!subscription.stopped) {
      try {
        await this.connectOnce(jobId, subscription, handlers);
        if (subscription.stopped) return;
        // 服务端在终态后关闭连接；若被对端正常关闭但未收到终态，按可重连处理。
        handlers.onDegraded?.("closed");
      } catch (error) {
        if (subscription.stopped || subscription.controller.signal.aborted) return;
        subscription.attempts += 1;
        if (subscription.attempts > this.maxReconnects && this.poller) {
          handlers.onDegraded?.("polling", error);
          await this.poll(jobId, subscription, handlers);
          return;
        }
        handlers.onDegraded?.("reconnect", error);
        if (subscription.attempts > this.maxReconnects * 2) return;
        await this.sleep(backoffDelay(subscription.attempts, this.pollIntervalMs));
      }
    }
  }

  /** 建立一次 SSE 连接并消费到结束；返回即表示连接被关闭。 */
  private async connectOnce(
    jobId: string,
    subscription: Subscription,
    handlers: JobEventsHandlers,
  ): Promise<void> {
    const headers = new Headers({ Accept: "text/event-stream" });
    if (subscription.lastEventId) headers.set("Last-Event-ID", subscription.lastEventId);
    const response = await this.fetchImpl(`${this.baseUrl}/jobs/${encodeURIComponent(jobId)}/events`, {
      method: "GET",
      headers,
      credentials: "include",
      signal: subscription.controller.signal,
    });
    if (!response.ok) {
      throw new AppError({
        code: response.status === 404 ? "NOT_FOUND" : "INTERNAL",
        status: response.status,
        title: "任务事件订阅失败",
      });
    }
    if (!response.body) {
      throw new AppError({ code: "INTERNAL", status: 500, title: "任务事件流不可读" });
    }

    const parser = new SseParser();
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        const frames = parser.push(decoder.decode(value, { stream: true }));
        for (const frame of frames) {
          if (frame.id) subscription.lastEventId = frame.id;
          const event = parseFrame(frame);
          if (!event) continue;
          handlers.onEvent(event);
          if (isTerminal(event)) {
            this.stop(subscription);
            return;
          }
        }
      }
    } finally {
      reader.releaseLock();
      parser.flush();
    }
  }

  /** 轮询回退：按 1–2s 退避读取任务状态，直到终态或取消。 */
  private async poll(
    jobId: string,
    subscription: Subscription,
    handlers: JobEventsHandlers,
  ): Promise<void> {
    if (!this.poller) return;
    let interval = 1000;
    while (!subscription.stopped) {
      try {
        const response = await this.poller.poll(jobId, subscription.controller.signal);
        const job = response.job;
        const payload: SseProgressEvent = {
          jobId: job.id,
          status: job.status,
          stage: job.stage,
          progress: job.progress,
          message: job.message ?? undefined,
        };
        if (job.status === "done") {
          handlers.onEvent({ type: "done", payload: payload as SseDoneEvent });
          this.stop(subscription);
          return;
        }
        if (job.status === "dead" || job.status === "canceled") {
          handlers.onEvent({
            type: "error",
            payload: {
              jobId: job.id,
              status: job.status,
              stage: job.stage,
              code: job.error?.code ?? "INTERNAL",
              message: job.error?.message ?? "任务已终止",
            } as SseErrorEvent,
          });
          this.stop(subscription);
          return;
        }
        handlers.onEvent({ type: "progress", payload });
      } catch (error) {
        if (subscription.stopped || isAppError(error)) {
          if (isAppError(error) && error.status !== 0) return;
        }
      }
      interval = Math.min(interval + 500, this.pollIntervalMs);
      await this.sleep(interval);
    }
  }
}

/** 指数退避（含上限），重连间隔与轮询上限共用。 */
function backoffDelay(attempt: number, maxMs: number): number {
  return Math.min(250 * 2 ** Math.max(0, attempt - 1), maxMs);
}
