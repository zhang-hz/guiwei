import type { ErrorCode, JobStatus, SseEventType } from '@guiwei/shared';

import type { JobDto, JobEventRow } from './types.js';
import { isTerminalJobStatus } from './types.js';

/**
 * 任务 SSE 事件流读取器。
 *
 * 职责：把 `job_events` 表转换为 SSE 帧（progress/done/error + 心跳注释），实现：
 * - 按 `Last-Event-ID`（= `job_events.seq`）从断点续传，不重复、不丢事件；
 * - 终态事件发送后由调用方关闭连接；
 * - 连接空闲时按配置发送心跳（`: ping`）保活；
 * - 订阅晚于事件保留期时，从当前任务状态合成终态事件（不补历史）。
 *
 * 边界：本模块只产出帧，不写 HTTP；连接/背压/关闭由 API 传输层负责（ADR-147：SSE 只承载任务进度）。
 *
 * 权威文档：`docs/architecture/implementation/data-and-api.md` §6.9。
 */

/** SSE 帧：事件帧或心跳注释。 */
export type JobSseFrame =
  | {
      readonly kind: 'event';
      /** SSE `id`，等于 `job_events.seq`。 */
      readonly id: number;
      /** 事件名。 */
      readonly event: SseEventType;
      /** 事件 data 对象（序列化为 JSON）。 */
      readonly data: Readonly<Record<string, unknown>>;
    }
  | {
      readonly kind: 'heartbeat';
      /** 注释行内容（如 `ping`）。 */
      readonly comment: string;
    };

/** 事件流数据源：由 API 路由注入（任务服务 + 可见性过滤后的 DTO）。 */
export interface JobEventStreamSource {
  /** 读取 seq 之后的事件。 */
  readEvents(afterSeq: number): Promise<JobEventRow[]>;
  /** 读取任务当前 DTO（用于终态合成与存在性检查）。 */
  getJob(): Promise<JobDto | null>;
}

/** 事件流选项。 */
export interface JobEventStreamOptions {
  /** 客户端 `Last-Event-ID`；缺省从头读取（受保留期限制）。 */
  readonly lastEventId?: number;
  /** 连接中止信号；触发后停止产出帧。 */
  readonly signal: AbortSignal;
  /** 轮询间隔（毫秒）；默认 300。 */
  readonly pollIntervalMs?: number;
  /** 心跳间隔（毫秒）；默认 15000。 */
  readonly heartbeatIntervalMs?: number;
  /** 时钟注入（测试用）；默认 Date.now。 */
  readonly now?: () => number;
}

/**
 * 判断事件是否终态事件。
 *
 * @param event 事件名。
 * @returns `done`/`error` 为终态事件。
 */
function isTerminalEvent(event: SseEventType): boolean {
  return event === 'done' || event === 'error';
}

/**
 * 把事件行映射为 SSE 帧。
 *
 * @param row 事件行。
 * @returns SSE 帧。
 */
function toFrame(row: JobEventRow): JobSseFrame {
  const data =
    typeof row.data === 'object' && row.data !== null && !Array.isArray(row.data)
      ? (row.data as Record<string, unknown>)
      : { jobId: row.job_id };
  return { kind: 'event', id: row.seq, event: row.event, data };
}

/**
 * 由任务当前状态合成终态事件（事件保留期外订阅或事件丢失时的兜底）。
 *
 * @param job 任务 DTO。
 * @param fallbackId 合成事件使用的 id（通常为客户端已知的最后 seq）。
 * @returns SSE 帧。
 */
function synthesizeTerminalFrame(job: JobDto, fallbackId: number): JobSseFrame {
  if (job.status === 'dead') {
    const code = (job.error?.code ?? 'INTERNAL') as ErrorCode;
    return {
      kind: 'event',
      id: fallbackId,
      event: 'error',
      data: {
        jobId: job.id,
        status: job.status satisfies JobStatus,
        stage: job.error?.stage ?? job.stage,
        code,
        message: job.error?.message ?? '任务失败',
      },
    };
  }
  return {
    kind: 'event',
    id: fallbackId,
    event: 'done',
    data: {
      jobId: job.id,
      status: job.status,
      stage: job.stage,
      progress: job.progress,
      ...(job.result === null ? {} : { result: job.result }),
    },
  };
}

/**
 * 可中止的等待。
 *
 * @param delayMs 等待毫秒数。
 * @param signal 中止信号。
 * @returns 正常结束返回 true；被中止返回 false。
 */
function wait(delayMs: number, signal: AbortSignal): Promise<boolean> {
  if (signal.aborted) return Promise.resolve(false);
  return new Promise<boolean>((resolve) => {
    const timer = setTimeout(() => {
      cleanup();
      resolve(true);
    }, delayMs);
    const onAbort = (): void => {
      cleanup();
      resolve(false);
    };
    const cleanup = (): void => {
      clearTimeout(timer);
      signal.removeEventListener('abort', onAbort);
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * 生成任务 SSE 帧流。
 *
 * @param source 事件与任务数据源。
 * @param options 续传位置、中止信号与节流参数。
 * @yields SSE 帧；终态事件之后生成器结束。
 */
export async function* streamJobEvents(
  source: JobEventStreamSource,
  options: JobEventStreamOptions,
): AsyncGenerator<JobSseFrame, void, void> {
  const pollIntervalMs = options.pollIntervalMs ?? 300;
  const heartbeatIntervalMs = options.heartbeatIntervalMs ?? 15_000;
  const now = options.now ?? Date.now;
  let afterSeq = options.lastEventId ?? 0;
  let lastActivityAt = now();

  while (!options.signal.aborted) {
    const events = await source.readEvents(afterSeq);
    if (events.length > 0) {
      for (const event of events) {
        afterSeq = Math.max(afterSeq, event.seq);
        lastActivityAt = now();
        yield toFrame(event);
        if (isTerminalEvent(event.event)) {
          return;
        }
      }
      continue;
    }

    const job = await source.getJob();
    if (job === null) {
      return;
    }
    if (isTerminalJobStatus(job.status)) {
      yield synthesizeTerminalFrame(job, afterSeq);
      return;
    }

    const sinceHeartbeat = now() - lastActivityAt;
    const waitMs = Math.max(1, Math.min(pollIntervalMs, heartbeatIntervalMs - sinceHeartbeat));
    const waited = await wait(waitMs, options.signal);
    if (!waited) {
      return;
    }
    if (now() - lastActivityAt >= heartbeatIntervalMs) {
      lastActivityAt = now();
      yield { kind: 'heartbeat', comment: 'ping' };
    }
  }
}
