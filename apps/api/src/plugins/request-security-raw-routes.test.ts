/**
 * 字节流写端点内容类型白名单测试（P0 回归：客户端渲染产物上传）。
 *
 * 覆盖：
 * - 白名单只包含「媒体上传」「客户端渲染产物上传」「模型发行资产写入」「发行物整包上传」四个精确端点，路径/方法/大小上限正确；
 * - `inspectWriteRequest` 对 `/render-jobs/:id/complete` 的 octet-stream 请求放行，且对错误方法、
 *   近似路径、错误内容类型、超限长度、非法长度逐项拒绝（源回归：complete 被 415 拦截）；
 * - 用真实 Fastify 请求验证 onRequest 钩子不再把 complete 拒绝在内容类型解析器之前。
 *
 * 不启动数据库、不访问网络；来源校验使用固定测试 origin。
 */
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import { describe, expect, it } from 'vitest';
import { MAX_RELEASE_PACKAGE_BYTES } from '@guiwei/shared';

import type { ApiDependencies } from '../deps.js';
import {
  createRawWriteRoutes,
  createRequestSecurityPolicy,
  inspectWriteRequest,
  matchRawWriteRoute,
  registerRequestSecurity,
} from './request-security.js';

/** 测试用站点 origin。 */
const ORIGIN = 'https://guiwei.test';

/** 测试用媒体上传上限（小值便于断言）。 */
const MEDIA_UPLOAD_MAX_BYTES = 8 * 1024 * 1024;

/** 客户端渲染产物上传的任务 id（UUID）。 */
const TASK_ID = '6c5e29f4-401b-444a-a465-e78c2f489ad8';

/** 策略工厂。 */
function policy() {
  // 策略只读取 origin 与媒体上传上限；测试不构造完整 Config。
  return createRequestSecurityPolicy({
    publicOrigin: ORIGIN,
    media: { uploadMaxBytes: MEDIA_UPLOAD_MAX_BYTES },
  } as never);
}

/** 构造 `inspectWriteRequest` 所需的请求替身。 */
function fakeRequest(input: {
  readonly method: string;
  readonly url: string;
  readonly headers?: Readonly<Record<string, string>>;
  readonly rawHeaders?: readonly string[];
}): FastifyRequest {
  const headers = input.headers ?? {};
  const rawHeaders =
    input.rawHeaders ?? Object.entries(headers).flatMap(([name, value]) => [name, value]);
  return {
    method: input.method,
    url: input.url,
    headers,
    raw: { rawHeaders },
  } as unknown as FastifyRequest;
}

/** 构造已通过来源校验的 octet-stream 写请求。 */
function octetRequest(input: {
  readonly method?: string;
  readonly url?: string;
  readonly contentLength?: number;
  readonly contentType?: string;
  readonly origin?: string | null;
  readonly fetchSite?: string;
}): FastifyRequest {
  const headers: Record<string, string> = {
    'content-type': input.contentType ?? 'application/octet-stream',
    'sec-fetch-site': input.fetchSite ?? 'same-origin',
  };
  if (input.origin !== null) {
    headers['origin'] = input.origin ?? ORIGIN;
  }
  if (input.contentLength !== undefined) {
    headers['content-length'] = String(input.contentLength);
  }
  return fakeRequest({
    method: input.method ?? 'POST',
    url: input.url ?? `/api/v1/render-jobs/${TASK_ID}/complete`,
    headers,
  });
}

describe('createRawWriteRoutes', () => {
  it('只登记四个精确字节流端点，且大小上限来自配置/共享契约', () => {
    const routes = createRawWriteRoutes(MEDIA_UPLOAD_MAX_BYTES);
    expect(routes.map((route) => route.id)).toEqual([
      'media.upload',
      'clay.render.complete',
      'model.release-asset',
      'model.release-package',
    ]);
    // 方法必须与路由注册一致：媒体内容写入是 PUT，渲染完成/整包上传是 POST，发行资产暂存是 PUT。
    expect(routes.map((route) => route.method)).toEqual(['PUT', 'POST', 'PUT', 'POST']);
    expect(routes[0]?.maxBytes).toBe(MEDIA_UPLOAD_MAX_BYTES);
    // 客户端渲染帧上限是共享契约常量（16 MiB），必须与路由 bodyLimit 同源。
    expect(routes[1]?.maxBytes).toBe(16 * 1024 * 1024);
    // 发行资产按内容寻址（路径摘要），大小受媒体上传上限约束。
    expect(routes[2]?.maxBytes).toBe(MEDIA_UPLOAD_MAX_BYTES);
    expect(routes[0]?.path.test('/api/v1/media/uploads/abc/content')).toBe(true);
    expect(routes[1]?.path.test(`/api/v1/render-jobs/${TASK_ID}/complete`)).toBe(true);
    expect(routes[2]?.path.test(`/api/v1/model-assets/${'a'.repeat(64)}`)).toBe(true);
    expect(routes[2]?.path.test('/api/v1/model-assets/not-a-digest')).toBe(false);
    expect(routes[2]?.path.test(`/api/v1/model-assets/${'a'.repeat(64)}/extra`)).toBe(false);
    // 发行物整包上传受发行物格式上限约束，路径必须精确。
    expect(routes[3]?.maxBytes).toBe(MAX_RELEASE_PACKAGE_BYTES);
    expect(routes[3]?.path.test('/api/v1/admin/model-library/releases/import/package')).toBe(true);
    expect(routes[3]?.path.test('/api/v1/admin/model-library/releases/import/package/')).toBe(false);
    expect(routes[3]?.path.test('/api/v1/admin/model-library/releases/import/preview')).toBe(false);
  });

  it('路径正则拒绝近似路径：前缀、后缀、多段 id、查询外的尾斜杠', () => {
    const route = createRawWriteRoutes(MEDIA_UPLOAD_MAX_BYTES)[1]!;
    expect(route.path.test(`/api/v1/render-jobs/${TASK_ID}/complete/extra`)).toBe(false);
    expect(route.path.test('/api/v1/render-jobs/a/b/complete')).toBe(false);
    expect(route.path.test(`/api/v1/render-jobs/${TASK_ID}/complete/`)).toBe(false);
    expect(route.path.test(`/api/v1/render-jobs/${TASK_ID}/release`)).toBe(false);
    expect(route.path.test('/api/v2/render-jobs/x/complete')).toBe(false);
  });

  it('方法不匹配不命中白名单（只有路由注册的方法可走字节流）', () => {
    expect(matchRawWriteRoute(policy(), 'POST', `/api/v1/render-jobs/${TASK_ID}/complete`)).not.toBeNull();
    expect(matchRawWriteRoute(policy(), 'PUT', `/api/v1/render-jobs/${TASK_ID}/complete`)).toBeNull();
    expect(matchRawWriteRoute(policy(), 'PUT', '/api/v1/media/uploads/abc/content')).not.toBeNull();
    expect(matchRawWriteRoute(policy(), 'POST', '/api/v1/media/uploads/abc/content')).toBeNull();
    expect(
      matchRawWriteRoute(policy(), 'PUT', `/api/v1/model-assets/${'a'.repeat(64)}`),
    ).not.toBeNull();
    expect(
      matchRawWriteRoute(policy(), 'POST', `/api/v1/model-assets/${'a'.repeat(64)}`),
    ).toBeNull();
  });
});

describe('inspectWriteRequest：客户端渲染产物上传', () => {
  it('complete 的 octet-stream 请求放行（不再 415/CONTENT_TYPE_REJECTED）', () => {
    expect(inspectWriteRequest(octetRequest({ contentLength: 1024 }), policy())).toBeNull();
  });

  it('媒体上传（PUT）与 complete（POST）同为字节流端点，各自放行', () => {
    expect(
      inspectWriteRequest(
        octetRequest({
          method: 'PUT',
          url: '/api/v1/media/uploads/abc/content',
          contentLength: 1024,
        }),
        policy(),
      ),
    ).toBeNull();
    // 媒体内容写入按路由注册只接受 PUT；同路径 POST 回落 JSON 要求并拒绝 octet-stream。
    expect(
      inspectWriteRequest(
        octetRequest({ method: 'POST', url: '/api/v1/media/uploads/abc/content', contentLength: 12 }),
        policy(),
      )?.code,
    ).toBe('CONTENT_TYPE_REJECTED');
  });

  it('错误内容类型在 complete 上仍拒绝 415', () => {
    const rejection = inspectWriteRequest(
      octetRequest({ contentType: 'application/json', contentLength: 2 }),
      policy(),
    );
    expect(rejection).toMatchObject({
      code: 'CONTENT_TYPE_REJECTED',
      errorCode: 'UNSUPPORTED_FORMAT',
    });
  });

  it('非白名单路径的 octet-stream 仍拒绝 415', () => {
    const rejection = inspectWriteRequest(
      octetRequest({ url: `/api/v1/render-jobs/${TASK_ID}/release`, contentLength: 2 }),
      policy(),
    );
    expect(rejection).toMatchObject({
      code: 'CONTENT_TYPE_REJECTED',
      errorCode: 'UNSUPPORTED_FORMAT',
    });
  });

  it('近似路径（尾随段/多段 id）的 octet-stream 拒绝', () => {
    for (const url of [
      `/api/v1/render-jobs/${TASK_ID}/complete/extra`,
      '/api/v1/render-jobs/a/b/complete',
      `/api/v1/render-jobs/${TASK_ID}/complete/`,
    ]) {
      expect(inspectWriteRequest(octetRequest({ url }), policy())?.code).toBe('CONTENT_TYPE_REJECTED');
    }
  });

  it('Content-Length 超过帧上限提前 413 PAYLOAD_TOO_LARGE', () => {
    const rejection = inspectWriteRequest(
      octetRequest({ contentLength: 16 * 1024 * 1024 + 1 }),
      policy(),
    );
    expect(rejection).toMatchObject({
      code: 'CONTENT_LENGTH_TOO_LARGE',
      errorCode: 'PAYLOAD_TOO_LARGE',
    });
  });

  it('Content-Length 等于上限放行；非法/重复长度拒绝', () => {
    expect(inspectWriteRequest(octetRequest({ contentLength: 16 * 1024 * 1024 }), policy())).toBeNull();
    expect(inspectWriteRequest(octetRequest({ contentLength: -1 }), policy())?.code).toBe(
      'CONTENT_LENGTH_INVALID',
    );
    const duplicated = fakeRequest({
      method: 'POST',
      url: `/api/v1/render-jobs/${TASK_ID}/complete`,
      headers: { 'content-type': 'application/octet-stream', origin: ORIGIN },
      rawHeaders: [
        'content-type',
        'application/octet-stream',
        'origin',
        ORIGIN,
        'content-length',
        '1',
        'content-length',
        '2',
      ],
    });
    expect(inspectWriteRequest(duplicated, policy())?.code).toBe('CONTENT_LENGTH_INVALID');
  });

  it('缺少 Content-Type 的字节流请求拒绝（不能退化为 JSON 端点）', () => {
    const request = fakeRequest({
      method: 'POST',
      url: `/api/v1/render-jobs/${TASK_ID}/complete`,
      headers: { origin: ORIGIN, 'sec-fetch-site': 'same-origin' },
    });
    expect(inspectWriteRequest(request, policy())?.code).toBe('CONTENT_TYPE_MISSING');
  });

  it('来源校验仍先于内容类型：缺 Origin/Referer 拒绝 403', () => {
    const rejection = inspectWriteRequest(octetRequest({ origin: null }), policy());
    expect(rejection).toMatchObject({ code: 'ORIGIN_MISSING', errorCode: 'FORBIDDEN' });
  });
});

/** 构造 Fastify 端到端测试用依赖替身（不连库；仅安全审计需要 UoW/限流器/日志）。 */
function fakeDeps(): ApiDependencies {
  const executor = { query: async () => ({ rows: [], rowCount: 0 }) };
  return {
    config: {
      publicOrigin: ORIGIN,
      media: { uploadMaxBytes: MEDIA_UPLOAD_MAX_BYTES },
    },
    logger: { warn: () => undefined, info: () => undefined, error: () => undefined },
    rateLimiter: { consume: () => ({ allowed: true, remaining: 59, resetAt: new Date() }) },
    uow: { runSystem: async (_options: unknown, work: (tx: unknown) => Promise<unknown>) => work(executor) },
  } as unknown as ApiDependencies;
}

/** 构造带 request-security + complete 桩路由的 Fastify 应用。 */
async function buildHarness(): Promise<FastifyInstance> {
  const app = Fastify({ logger: false });
  app.decorate('deps', fakeDeps());
  registerRequestSecurity(app);
  app.register(async (plugin) => {
    plugin.addContentTypeParser('application/octet-stream', { parseAs: 'buffer' }, (_request, body, done) => {
      done(null, body);
    });
    plugin.post('/api/v1/render-jobs/:id/complete', { bodyLimit: 16 * 1024 * 1024 }, async (request) => ({
      bytes: Buffer.isBuffer(request.body) ? request.body.byteLength : -1,
    }));
    plugin.put('/api/v1/media/uploads/:id/content', { bodyLimit: 8 * 1024 * 1024 }, async (request) => ({
      bytes: Buffer.isBuffer(request.body) ? request.body.byteLength : -1,
    }));
  });
  await app.ready();
  return app;
}

describe('registerRequestSecurity：complete 端到端注入', () => {
  it('octet-stream 帧请求通过 onRequest 钩子并到达路由（200）', async () => {
    const app = await buildHarness();
    try {
      const payload = Buffer.from([0, 0, 0, 0, 1, 2, 3]);
      const response = await app.inject({
        method: 'POST',
        url: `/api/v1/render-jobs/${TASK_ID}/complete`,
        headers: {
          origin: ORIGIN,
          'sec-fetch-site': 'same-origin',
          'content-type': 'application/octet-stream',
        },
        payload,
      });
      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual({ bytes: payload.byteLength });
    } finally {
      await app.close();
    }
  });

  it('媒体上传 PUT octet-stream 通过 onRequest 钩子并到达路由（200）', async () => {
    const app = await buildHarness();
    try {
      const payload = Buffer.from([1, 2, 3]);
      const response = await app.inject({
        method: 'PUT',
        url: '/api/v1/media/uploads/upload-1/content',
        headers: {
          origin: ORIGIN,
          'sec-fetch-site': 'same-origin',
          'content-type': 'application/octet-stream',
        },
        payload,
      });
      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual({ bytes: payload.byteLength });
    } finally {
      await app.close();
    }
  });

  it('错误内容类型仍被钩子拒绝为 415（审计写入走替身）', async () => {
    const app = await buildHarness();
    try {
      const response = await app.inject({
        method: 'POST',
        url: `/api/v1/render-jobs/${TASK_ID}/complete`,
        headers: {
          origin: ORIGIN,
          'sec-fetch-site': 'same-origin',
          'content-type': 'application/json',
        },
        payload: '{}',
      });
      expect(response.statusCode).toBe(415);
      expect(response.json()).toMatchObject({ code: 'UNSUPPORTED_FORMAT' });
    } finally {
      await app.close();
    }
  });
});
