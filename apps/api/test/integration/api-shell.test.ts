import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { afterEach, describe, expect, it } from 'vitest';

import { getRequestContext } from '@guiwei/backend';
import { createFamilyFixture } from '../../../../packages/backend/test/support/database-fixture';
import { injectJson } from '../../../../tests/helpers/fastify-inject';
import { buildCursorPage, decodeCursor, encodeCursor } from '../../src/plugins/pagination';
import { defineRoute } from '../../src/plugins/validation';
import { createApiTestContext, type ApiTestContext } from '../support/api-test-fixture';
import { asInjectable } from '../support/inject-adapter';

/**
 * API 外壳集成测试（L3 传输层）：健康检查、Problem+JSON、会话/权限、Zod 校验、
 * 请求上下文（AsyncLocalStorage）、ETag/条件读、幂等、分页辅助、限流与体积限制、任务路由。
 *
 * 使用 qa 的 `tests/helpers/fastify-inject.ts`（injectJson）与真实数据库；测试扩展路由仅在测试中注册，
 * 用于验证传输层辅助（生产应用不包含这些端点）。路由框架会给路径加 `/api/v1` 前缀。
 */

const contexts: ApiTestContext[] = [];

afterEach(async () => {
  while (contexts.length > 0) {
    await contexts.pop()?.close();
  }
});

/** 创建并登记上下文（afterEach 统一关闭）。 */
async function createContext(
  ...args: Parameters<typeof createApiTestContext>
): Promise<ApiTestContext> {
  const context = await createApiTestContext(...args);
  contexts.push(context);
  return context;
}

/** 传输层探针扩展：仅在测试中注册（同步注册，不经过 Fastify 插件封装）。 */
function createProbeExtensions(): readonly ((app: FastifyInstance) => void)[] {
  return [
    (app) => {
      // 请求上下文探针：返回 AsyncLocalStorage 中的 requestId（经路由框架自动建立上下文）。
      defineRoute(app, {
        method: 'GET',
        path: '/__test/context',
        operation: '__test.context',
        auth: 'public',
        handler: () => ({ requestId: getRequestContext()?.requestId ?? null }),
      });

      // ETag / If-None-Match 探针：固定当前版本 5。
      app.get('/__test/versioned', async (request, reply) => {
        const etag = 'W/"5"';
        reply.header('etag', etag).header('cache-control', 'private, no-cache');
        const ifNoneMatch = request.headers['if-none-match'];
        if (
          typeof ifNoneMatch === 'string' &&
          ifNoneMatch
            .split(',')
            .map((value: string) => value.trim())
            .includes(etag)
        ) {
          reply.code(304).send();
          return;
        }
        reply.send({ value: 'versioned', version: 5 });
      });

      // 幂等探针：要求 Idempotency-Key，返回回显值（创建语义 201）。
      defineRoute(app, {
        method: 'POST',
        path: '/__test/idempotent',
        operation: '__test.idempotent',
        auth: 'member',
        body: z.strictObject({ value: z.number() }),
        idempotency: true,
        successStatus: 201,
        handler: ({ input }) => ({ echo: (input.body as { value: number }).value }),
      });

      // 限流探针：2 次/分钟。
      defineRoute(app, {
        method: 'GET',
        path: '/__test/limited',
        operation: '__test.limited',
        auth: 'member',
        rateLimit: { limit: 2, windowMs: 60_000 },
        handler: () => ({ ok: true }),
      });

      // 体积探针：接收任意 JSON（用于验证 1MB 全局上限）。
      defineRoute(app, {
        method: 'POST',
        path: '/__test/echo',
        operation: '__test.echo',
        auth: 'public',
        body: z.unknown(),
        successStatus: 200,
        handler: () => ({ received: true }),
      });
    },
  ];
}

describe('健康检查与全局错误', () => {
  it('/healthz 恒 200，/readyz 校验依赖并返回 ok', async () => {
    const context = await createContext();
    const health = await context.app.inject({ method: 'GET', url: '/healthz' });
    expect(health.statusCode).toBe(200);
    expect(health.body).toBe('ok');
    expect(health.headers['x-request-id']).toBeTruthy();

    const ready = await context.app.inject({ method: 'GET', url: '/readyz' });
    expect(ready.statusCode).toBe(200);
    expect(ready.body).toBe('ok');
  });

  it('未知路由返回 404 Problem+JSON', async () => {
    const context = await createContext();
    const response = await injectJson<{ code: string; status: number; requestId: string }>(
      asInjectable(context.app),
      { method: 'GET', url: '/api/v1/does-not-exist' },
    );

    expect(response.statusCode).toBe(404);
    expect(response.body.code).toBe('NOT_FOUND');
    expect(response.body.status).toBe(404);
    expect(response.body.requestId).toBeTruthy();
    expect(String(response.headers['content-type'])).toContain('application/problem+json');
  });

  it('未登录访问成员端点返回 401 AUTH_REQUIRED', async () => {
    const context = await createContext({ session: null });
    const response = await injectJson<{ code: string }>(asInjectable(context.app), {
      method: 'GET',
      url: `/api/v1/jobs/${crypto.randomUUID()}`,
    });

    expect(response.statusCode).toBe(401);
    expect(response.body.code).toBe('AUTH_REQUIRED');
  });

  it('路径参数非法返回 422 VALIDATION_FAILED 带字段错误', async () => {
    const context = await createContext();
    const response = await injectJson<{
      code: string;
      errors?: Array<{ path: string; message: string }>;
    }>(asInjectable(context.app), { method: 'GET', url: '/api/v1/jobs/not-a-uuid' });

    expect(response.statusCode).toBe(422);
    expect(response.body.code).toBe('VALIDATION_FAILED');
    expect(response.body.errors?.length).toBeGreaterThan(0);
  });

  it('透传合法 X-Request-Id，非法值由服务端重新生成', async () => {
    const context = await createContext();
    const supplied = 'client-request-id-0001';
    const passed = await context.app.inject({
      method: 'GET',
      url: '/healthz',
      headers: { 'x-request-id': supplied },
    });
    expect(passed.headers['x-request-id']).toBe(supplied);

    const invalid = 'x'.repeat(80);
    const regenerated = await context.app.inject({
      method: 'GET',
      url: '/healthz',
      headers: { 'x-request-id': invalid },
    });
    expect(regenerated.headers['x-request-id']).not.toBe(invalid);
  });

  it('请求体超过 1MB 返回 413 PAYLOAD_TOO_LARGE', async () => {
    const context = await createContext({ extensions: createProbeExtensions() });
    const response = await injectJson<{ code: string }>(asInjectable(context.app), {
      method: 'POST',
      url: '/api/v1/__test/echo',
      payload: { blob: 'x'.repeat(1_100_000) },
    });

    expect(response.statusCode).toBe(413);
    expect(response.body.code).toBe('PAYLOAD_TOO_LARGE');
  });
});

describe('任务路由', () => {
  /** 在指定家庭下创建任务并返回 ID。 */
  async function enqueueFamilyJob(context: ApiTestContext, familyId: string): Promise<string> {
    const row = await context.uow.runSystem({ requestId: 'api-test-enqueue' }, (tx) =>
      context.jobs.enqueue(tx, {
        type: 'ops.cleanup',
        payload: { targets: [] },
        familyId,
      }),
    );
    return row.id;
  }

  it('读取本家庭任务返回 DTO', async () => {
    const context = await createContext();
    const jobId = await enqueueFamilyJob(context, context.family.familyId);

    const response = await injectJson<{ job: { id: string; status: string; type: string } }>(
      asInjectable(context.app),
      { method: 'GET', url: `/api/v1/jobs/${jobId}` },
    );

    expect(response.statusCode).toBe(200);
    expect(response.body.job.id).toBe(jobId);
    expect(response.body.job.status).toBe('queued');
    expect(response.body.job.type).toBe('ops.cleanup');
  });

  it('跨家庭任务按不存在处理（404）', async () => {
    const context = await createContext();
    const otherFamily = await createFamilyFixture(context.pool);
    const otherJobId = await enqueueFamilyJob(context, otherFamily.familyId);

    const response = await injectJson<{ code: string }>(asInjectable(context.app), {
      method: 'GET',
      url: `/api/v1/jobs/${otherJobId}`,
    });
    expect(response.statusCode).toBe(404);
    expect(response.body.code).toBe('NOT_FOUND');
  });

  it('排队期取消返回 canceled；终态再次取消返回 409 JOB_NOT_CANCELABLE', async () => {
    const context = await createContext();
    const jobId = await enqueueFamilyJob(context, context.family.familyId);

    const canceled = await injectJson<{ job: { status: string } }>(asInjectable(context.app), {
      method: 'POST',
      url: `/api/v1/jobs/${jobId}/cancel`,
    });
    expect(canceled.statusCode).toBe(200);
    expect(canceled.body.job.status).toBe('canceled');

    const again = await injectJson<{ code: string }>(asInjectable(context.app), {
      method: 'POST',
      url: `/api/v1/jobs/${jobId}/cancel`,
    });
    expect(again.statusCode).toBe(409);
    expect(again.body.code).toBe('JOB_NOT_CANCELABLE');
  });
});

describe('传输层辅助（测试扩展路由）', () => {
  it('AsyncLocalStorage 上下文在 handler 内可用，且 requestId 与响应头一致', async () => {
    const context = await createContext({ extensions: createProbeExtensions() });
    const response = await injectJson<{ requestId: string | null }>(asInjectable(context.app), {
      method: 'GET',
      url: '/api/v1/__test/context',
      headers: { 'x-request-id': 'als-probe-0001' },
    });

    expect(response.statusCode).toBe(200);
    expect(response.body.requestId).toBe('als-probe-0001');
  });

  it('If-None-Match 命中返回 304 且无正文', async () => {
    const context = await createContext({ extensions: createProbeExtensions() });

    const first = await injectJson(asInjectable(context.app), { method: 'GET', url: '/__test/versioned' });
    expect(first.statusCode).toBe(200);
    expect(first.headers.etag).toBe('W/"5"');

    const cached = await injectJson(asInjectable(context.app), {
      method: 'GET',
      url: '/__test/versioned',
      headers: { 'if-none-match': 'W/"5"' },
    });
    expect(cached.statusCode).toBe(304);
    expect(cached.rawBody).toBe('');
  });

  it('幂等键重放返回首次响应，不同请求体复用返回 409', async () => {
    const context = await createContext({ extensions: createProbeExtensions() });
    const idempotencyKey = 'idempotency-test-key-001';

    const first = await injectJson<{ echo: number }>(asInjectable(context.app), {
      method: 'POST',
      url: '/api/v1/__test/idempotent',
      payload: { value: 7 },
      headers: { 'idempotency-key': idempotencyKey },
    });
    expect(first.statusCode).toBe(201);
    expect(first.body.echo).toBe(7);
    expect(first.headers['idempotent-replayed']).toBeUndefined();

    const replay = await injectJson<{ echo: number }>(asInjectable(context.app), {
      method: 'POST',
      url: '/api/v1/__test/idempotent',
      payload: { value: 7 },
      headers: { 'idempotency-key': idempotencyKey },
    });
    expect(replay.statusCode).toBe(201);
    expect(replay.body.echo).toBe(7);
    expect(replay.headers['idempotent-replayed']).toBe('true');

    const conflict = await injectJson<{ code: string }>(asInjectable(context.app), {
      method: 'POST',
      url: '/api/v1/__test/idempotent',
      payload: { value: 8 },
      headers: { 'idempotency-key': idempotencyKey },
    });
    expect(conflict.statusCode).toBe(409);
    expect(conflict.body.code).toBe('IDEMPOTENCY_KEY_REUSED');

    const stored = await context.pool.query<{ count: string }>(
      'SELECT count(*)::text AS count FROM idempotency_keys',
    );
    expect(stored.rows[0]?.count).toBe('1');
  });

  it('幂等写端点缺少 Idempotency-Key 返回 422', async () => {
    const context = await createContext({ extensions: createProbeExtensions() });
    const response = await injectJson<{ code: string }>(asInjectable(context.app), {
      method: 'POST',
      url: '/api/v1/__test/idempotent',
      payload: { value: 1 },
    });
    expect(response.statusCode).toBe(422);
    expect(response.body.code).toBe('VALIDATION_FAILED');
  });

  it('限流超过阈值返回 429 并携带 Retry-After 语义字段', async () => {
    const context = await createContext({ extensions: createProbeExtensions() });

    const first = await injectJson(asInjectable(context.app), { method: 'GET', url: '/api/v1/__test/limited' });
    const second = await injectJson(asInjectable(context.app), { method: 'GET', url: '/api/v1/__test/limited' });
    const third = await injectJson<{ code: string; retryAfter?: number }>(asInjectable(context.app), {
      method: 'GET',
      url: '/api/v1/__test/limited',
    });

    expect(first.statusCode).toBe(200);
    expect(first.headers['ratelimit-limit']).toBe('2');
    expect(second.statusCode).toBe(200);
    expect(third.statusCode).toBe(429);
    expect(third.body.code).toBe('RATE_LIMITED');
    expect(third.body.retryAfter).toBeGreaterThanOrEqual(1);
  });
});

describe('分页辅助', () => {
  it('游标编解码保持排序键与 id，非法游标抛 INVALID_CURSOR', () => {
    const cursor = encodeCursor({ keys: ['2026-11-09T08:00:00.000Z'], id: 'item-1' });
    const decoded = decodeCursor(cursor);
    expect(decoded).toEqual({ keys: ['2026-11-09T08:00:00.000Z'], id: 'item-1' });

    expect(() => decodeCursor('not-base64!!')).toThrowError(/INVALID_CURSOR/);
  });

  it('多取一条时返回 nextCursor 与 hasMore', () => {
    const rows = [1, 2, 3].map((index) => ({ id: `row-${index}` }));
    const page = buildCursorPage(rows, 2, (row) => ({ keys: [row.id], id: row.id }));

    expect(page.items.map((row) => row.id)).toEqual(['row-1', 'row-2']);
    expect(page.hasMore).toBe(true);
    expect(page.nextCursor).not.toBeNull();

    const lastPage = buildCursorPage([{ id: 'row-3' }], 2, (row) => ({ keys: [row.id], id: row.id }));
    expect(lastPage.hasMore).toBe(false);
    expect(lastPage.nextCursor).toBeNull();
  });
});
