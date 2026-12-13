/**
 * API 测试客户端自测：验证 cookie 会话、头部构造、Problem+JSON 解析、超时、ETag 与分页辅助。
 *
 * 用最小本地 HTTP server 模拟契约行为，不依赖后端业务路由或数据库；
 * 这些用例保护测试基座自身，避免「客户端写错导致后续所有 API 测试假失败」。
 */

import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  ApiTimeoutError,
  collectCursorPages,
  conditionalGet,
  createApiClient,
  type ApiClient,
} from '../helpers/api-client';

interface RecordedHit {
  readonly method: string;
  readonly url: string;
}

interface EchoBody {
  readonly method: string;
  readonly headers: {
    readonly xRequestId?: string;
    readonly idempotencyKey?: string;
    readonly ifMatch?: string;
    readonly cookie?: string;
  };
  readonly body?: unknown;
}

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

function readBodyAsJson(request: IncomingMessage): Promise<unknown> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => chunks.push(chunk));
    request.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      resolve(raw.length === 0 ? undefined : (JSON.parse(raw) as unknown));
    });
  });
}

function sendJson(response: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}) {
  response.writeHead(status, { 'content-type': 'application/json; charset=utf-8', ...headers });
  response.end(JSON.stringify(body));
}

/** Node 请求头可能是 string[]（重复头），测试断言只接受单值字符串，统一收窄。 */
function headerString(value: string | string[] | undefined): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

describe('API 测试客户端', () => {
  let server: Server;
  let client: ApiClient;
  const hits: RecordedHit[] = [];

  beforeAll(async () => {
    server = createServer((request, response) => {
      const url = new URL(request.url ?? '/', 'http://127.0.0.1');
      hits.push({ method: request.method ?? 'GET', url: `${url.pathname}${url.search}` });

      switch (url.pathname) {
        case '/echo': {
          void readBodyAsJson(request).then((body) => {
            response.setHeader('set-cookie', [
              '__Host-guiwei_sid=sess-123; Path=/; HttpOnly; Secure; SameSite=Lax',
              'theme=porcelain; Path=/',
            ]);
            response.setHeader('x-request-id', headerString(request.headers['x-request-id']) ?? '');
            sendJson(response, 200, {
              method: request.method ?? 'GET',
              headers: {
                xRequestId: headerString(request.headers['x-request-id']),
                idempotencyKey: headerString(request.headers['idempotency-key']),
                ifMatch: headerString(request.headers['if-match']),
                cookie: headerString(request.headers.cookie),
              },
              body,
            } satisfies EchoBody);
          });
          break;
        }
        case '/problem': {
          response.writeHead(409, { 'content-type': 'application/problem+json; charset=utf-8' });
          response.end(
            JSON.stringify({
              type: 'https://guiwei.local/errors/conflict',
              title: '版本冲突',
              status: 409,
              code: 'CONFLICT',
              detail: '资源版本不一致',
              requestId: 'req-problem',
              currentVersion: 2,
              current: { name: '旧值' },
            }),
          );
          break;
        }
        case '/text-error': {
          response.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' });
          response.end('boom');
          break;
        }
        case '/etag': {
          const etag = 'W/"3"';
          if (request.headers['if-none-match'] === etag) {
            response.writeHead(304, { etag });
            response.end();
            break;
          }
          sendJson(response, 200, { version: 3 }, { etag });
          break;
        }
        case '/paged': {
          const all = Array.from({ length: 5 }, (_unused, index) => ({ id: index + 1 }));
          const cursor = url.searchParams.get('cursor');
          if (cursor === 'c2') {
            sendJson(response, 200, { items: all.slice(2, 4), nextCursor: 'c3', hasMore: true });
          } else if (cursor === 'c3') {
            sendJson(response, 200, { items: all.slice(4), nextCursor: null, hasMore: false });
          } else {
            sendJson(response, 200, { items: all.slice(0, 2), nextCursor: 'c2', hasMore: true });
          }
          break;
        }
        case '/slow': {
          setTimeout(() => sendJson(response, 200, { ok: true }), 400);
          break;
        }
        default: {
          sendJson(response, 404, { title: '未找到', status: 404, code: 'NOT_FOUND', requestId: 'req-x' });
        }
      }
    });
    const port = await listen(server);
    client = createApiClient({ baseUrl: `http://127.0.0.1:${port}` });
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('维护 cookie 会话并正确发送请求/幂等/版本头', async () => {
    const first = await client.post('/echo', {
      body: { hello: 'world' },
      idempotencyKey: 'idem-0001',
      ifMatch: 'W/"7"',
    });
    expect(first.status).toBe(200);
    const firstBody = first.body as EchoBody;
    expect(firstBody.body).toEqual({ hello: 'world' });
    expect(firstBody.headers.idempotencyKey).toBe('idem-0001');
    expect(firstBody.headers.ifMatch).toBe('W/"7"');
    expect(first.requestId).toBeTruthy();
    expect(firstBody.headers.xRequestId).toBe(first.requestId);

    // Set-Cookie 被 cookie jar 吸收，后续请求自动携带会话（不依赖手动复制 Cookie 头）。
    expect(client.cookies.names()).toEqual(['__Host-guiwei_sid', 'theme']);
    const second = await client.get('/echo', { requestId: 'req-explicit-0001' });
    const secondBody = second.body as EchoBody;
    expect(secondBody.headers.cookie).toContain('__Host-guiwei_sid=sess-123');
    expect(secondBody.headers.cookie).toContain('theme=porcelain');
    expect(second.requestId).toBe('req-explicit-0001');
  });

  it('解析 problem+json 扩展字段，非 JSON 错误保留原文', async () => {
    const problem = await client.post('/problem', { body: {} });
    expect(problem.ok).toBe(false);
    expect(problem.status).toBe(409);
    expect(problem.problem?.code).toBe('CONFLICT');
    expect(problem.problem?.requestId).toBe('req-problem');
    expect(problem.problem?.currentVersion).toBe(2);

    const textError = await client.get('/text-error');
    expect(textError.status).toBe(500);
    expect(textError.body).toBe('boom');
    expect(textError.problem).toBeUndefined();
    expect(textError.contentType).toContain('text/plain');
  });

  it('超时中断、ETag 条件读 304、游标分页遍历', async () => {
    await expect(client.get('/slow', { timeoutMs: 50 })).rejects.toBeInstanceOf(ApiTimeoutError);

    const fresh = await client.get<{ version: number }>('/etag');
    expect(fresh.etag).toBe('W/"3"');
    expect(fresh.notModified).toBe(false);
    expect(fresh.body).toEqual({ version: 3 });

    const cached = await conditionalGet<{ version: number }>(client, '/etag', fresh.etag ?? '');
    expect(cached.status).toBe(304);
    expect(cached.notModified).toBe(true);
    expect(cached.body).toBeUndefined();

    const items = await collectCursorPages<{ id: number }>(client, '/paged', { limit: 2 });
    expect(items.map((item) => item.id)).toEqual([1, 2, 3, 4, 5]);
    expect(hits.filter((hit) => hit.url.startsWith('/paged')).length).toBe(3);
  });
});
