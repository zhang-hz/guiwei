/**
 * SSE 测试辅助自测：增量解析器（分块/CRLF/注释/多行 data）与断线重连续传。
 *
 * 使用最小本地 SSE mock server，不依赖后端任务路由；用于保护测试基座自身：
 * 解析器必须与浏览器 EventSource 行为一致，重连必须携带 Last-Event-ID 以验证续传语义。
 */

import { createServer, type Server } from 'node:http';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { collectSseEventsWithReconnect, createSseParser } from '../helpers/sse-test';

function listen(server: Server): Promise<number> {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (address === null || typeof address === 'string') {
        reject(new Error('测试 server 未获得 TCP 端口'));
        return;
      }
      resolve(address.port);
    });
  });
}

describe('SSE 测试辅助', () => {
  let server: Server;
  let baseUrl: string;
  const connectionLog: { lastEventId?: string }[] = [];

  beforeAll(async () => {
    server = createServer((request, response) => {
      const url = new URL(request.url ?? '/', 'http://127.0.0.1');
      if (url.pathname !== '/events') {
        response.writeHead(404);
        response.end();
        return;
      }

      const lastEventIdHeader = request.headers['last-event-id'];
      connectionLog.push({
        lastEventId: typeof lastEventIdHeader === 'string' ? lastEventIdHeader : undefined,
      });
      const attempt = connectionLog.length;

      response.writeHead(200, {
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-cache',
        connection: 'keep-alive',
      });

      if (attempt === 1) {
        // 第一次连接：心跳注释 + 一条 progress 事件后主动断开，模拟网络中断。
        response.write(': ping\n\n');
        response.write('event: progress\nid: 1\n');
        setTimeout(() => {
          response.write('data: {"progress":50}\n\n');
          setTimeout(() => response.end(), 30);
        }, 20);
      } else {
        // 续传连接：只推送终态事件（真实实现会按 Last-Event-ID 从 seq 之后续传）。
        response.write('event: done\nid: 2\ndata: {"progress":100}\n\n');
        setTimeout(() => response.end(), 20);
      }
    });
    const port = await listen(server);
    baseUrl = `http://127.0.0.1:${port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('增量解析器处理分块、CRLF、注释与多行 data', () => {
    const comments: string[] = [];
    const parser = createSseParser({ onComment: (comment) => comments.push(comment) });

    // 注释块不算事件；即便 event/id 字段已到达，没有空行前也不能派发。
    expect(parser.push(': ping\r\n\r\nevent: progress\r\nid: 1\r\n')).toEqual([]);
    const progressEvents = parser.push('data: {"progress":50}\r\n\r\n');
    expect(progressEvents).toEqual([{ id: '1', event: 'progress', data: '{"progress":50}', retryMs: undefined }]);

    const multiLine = parser.push('event: done\ndata: line1\ndata: line2\n\n');
    expect(multiLine[0]?.data).toBe('line1\nline2');

    // 流结束时没有结尾空行：flush 需要补派发残块。
    expect(parser.push('event: tail\ndata: last')).toEqual([]);
    expect(parser.flush()[0]?.data).toBe('last');
    expect(comments).toEqual(['ping']);
  });

  it('断线后携带 Last-Event-ID 重连并续传事件', async () => {
    const reconnects: { attempt: number; lastEventId?: string }[] = [];
    const result = await collectSseEventsWithReconnect(`${baseUrl}/events`, {
      count: 2,
      maxAttempts: 2,
      retryDelayMs: 20,
      eventTimeoutMs: 2000,
      onReconnect: (attempt, lastEventId) => reconnects.push({ attempt, lastEventId }),
    });

    expect(result.events.map((event) => event.id)).toEqual(['1', '2']);
    expect(result.events[0]?.event).toBe('progress');
    expect(result.events[1]?.event).toBe('done');
    expect(result.attempts).toBe(2);
    expect(reconnects).toEqual([{ attempt: 2, lastEventId: '1' }]);

    // 第二次连接必须带 Last-Event-ID: 1，证明续传而不是从头重放。
    expect(connectionLog).toHaveLength(2);
    expect(connectionLog[1]?.lastEventId).toBe('1');
  });
});
