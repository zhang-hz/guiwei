import { SSE_HEARTBEAT_INTERVAL_MS, SSE_HEARTBEAT_COMMENT } from '@guiwei/shared';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';

import { streamJobEvents } from '@guiwei/backend';

import { HttpError } from './errors.js';

/**
 * SSE 传输辅助（§6.9）。
 *
 * 职责：把任务事件流（`packages/backend` 的 `streamJobEvents`）写成 `text/event-stream`：
 * - 响应头：`text/event-stream`、`no-cache, no-transform`、`X-Accel-Buffering: no`（Caddy 不缓冲）；
 * - 帧格式：`id: <seq>` + `event: progress|done|error` + `data: <JSON>`；心跳为注释行 `: ping`；
 * - 连接登记：受 `SSE_MAX_CONN_PER_PROC` 限制，超限返回 503 `NOT_READY`；
 * - 生命周期：客户端断开或终态事件后关闭；异常只记录日志，不向已劫持响应写 Problem。
 *
 * 边界：SSE 只承载任务/导出/模型进度与终态（ADR-147），不推送业务数据失效。
 *
 * 权威文档：`docs/architecture/implementation/data-and-api.md` §6.9。
 */

/**
 * 把任务事件流写入 SSE 响应。
 *
 * @param app Fastify 实例（读取依赖与连接登记器）。
 * @param request 请求（用于监听客户端断开）。
 * @param reply 响应（内部执行 hijack）。
 * @param jobId 任务 ID。
 * @param familyId 当前家庭（服务端按此过滤事件可见性）。
 * @throws {@link HttpError} SSE 并发连接超限时返回 503 `NOT_READY`。
 */
export async function streamJobEventsResponse(
  app: FastifyInstance,
  request: FastifyRequest,
  reply: FastifyReply,
  jobId: string,
  familyId: string,
): Promise<void> {
  const release = app.deps.sseConnections.tryAcquire();
  if (release === null) {
    throw new HttpError('NOT_READY', 'SSE 连接数已达上限，请稍后重试', { retryAfter: 5 });
  }

  const lastEventHeader = request.headers['last-event-id'];
  const lastEventValue = Array.isArray(lastEventHeader) ? lastEventHeader[0] : lastEventHeader;
  const parsedLastEventId = Number.parseInt(lastEventValue ?? '', 10);
  const lastEventId = Number.isFinite(parsedLastEventId) && parsedLastEventId >= 0 ? parsedLastEventId : undefined;

  const controller = new AbortController();
  request.raw.on('close', () => controller.abort());
  reply.hijack();
  const raw = reply.raw;
  raw.writeHead(200, {
    'content-type': 'text/event-stream; charset=utf-8',
    'cache-control': 'no-cache, no-transform',
    connection: 'keep-alive',
    'x-accel-buffering': 'no',
    'x-request-id': request.id,
  });
  raw.flushHeaders?.();

  try {
    const frames = streamJobEvents(
      {
        readEvents: async (afterSeq) => app.deps.jobs.listEvents(jobId, afterSeq),
        getJob: async () => app.deps.jobs.getJobDto(jobId, familyId),
      },
      {
        ...(lastEventId === undefined ? {} : { lastEventId }),
        signal: controller.signal,
        heartbeatIntervalMs: SSE_HEARTBEAT_INTERVAL_MS,
      },
    );

    for await (const frame of frames) {
      if (raw.writableEnded) {
        break;
      }
      if (frame.kind === 'heartbeat') {
        raw.write(`${SSE_HEARTBEAT_COMMENT}\n\n`);
      } else {
        raw.write(`id: ${frame.id}\nevent: ${frame.event}\ndata: ${JSON.stringify(frame.data)}\n\n`);
      }
      // 背压：写入缓冲满时等待 drain（避免大事件堆积内存）。
      if (raw.writableNeedDrain === true) {
        await new Promise<void>((resolve) => {
          raw.once('drain', resolve);
          controller.signal.addEventListener('abort', () => resolve(), { once: true });
        });
      }
    }
  } catch (error) {
    app.deps.logger.error({ err: error, jobId }, 'SSE 事件流异常终止');
  } finally {
    release();
    if (!raw.writableEnded) {
      raw.end();
    }
  }
}
