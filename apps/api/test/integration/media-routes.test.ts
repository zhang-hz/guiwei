/**
 * 媒体端点集成测试（Fastify inject，真实数据库与本地 MediaStore）。
 *
 * 覆盖：上传三段式端点（创建/字节写入/完成）、内容访问（缓存头/ETag/304/404）、
 * 权限矩阵（viewer 403）、契约校验（HEIC 422、未上传内容 complete 409、错误 Content-Type 415）、abort 状态。
 */
import { createHash } from 'node:crypto';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createApiTestContext, type ApiTestContext } from '../support/api-test-fixture.js';

/** 1×1 PNG（固定字节，避免测试依赖图片编解码库生成）。 */
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

/** 幂等键（16–128 字符）。 */
const IDEM = 'media-routes-test-0001';

let context: ApiTestContext;

beforeAll(async () => {
  context = await createApiTestContext();
});

afterAll(async () => {
  await context.close();
});

/** 创建上传会话。 */
async function createUpload(
  overrides: Record<string, unknown> = {},
  idempotencyKey = IDEM,
): Promise<Record<string, unknown>> {
  const response = await context.app.inject({
    method: 'POST',
    url: '/api/v1/media/uploads',
    headers: { 'idempotency-key': idempotencyKey },
    payload: {
      fileName: 'photo.png',
      mime: 'image/png',
      sizeBytes: PNG.length,
      kind: 'item_photo',
      ...overrides,
    },
  });
  expect(response.statusCode).toBe(201);
  return response.json() as Record<string, unknown>;
}

describe('媒体端点契约', () => {
  it('创建→写入→完成→读取内容：201/200/201/200 与缓存头/ETag/304', async () => {
    const created = await createUpload({}, 'media-routes-flow-0001');
    const uploadId = created['uploadId'] as string;
    expect(created).toMatchObject({
      mode: 'api_stream',
      maxBytes: PNG.length,
    });
    expect(created['contentUrl']).toBe(`/api/v1/media/uploads/${uploadId}/content`);

    const written = await context.app.inject({
      method: 'PUT',
      url: `/api/v1/media/uploads/${uploadId}/content`,
      headers: { 'content-type': 'application/octet-stream' },
      payload: PNG,
    });
    expect(written.statusCode).toBe(200);
    expect(written.json()).toMatchObject({ uploadId, receivedBytes: PNG.length });

    const sha256 = createHash('sha256').update(PNG).digest('hex');
    const completed = await context.app.inject({
      method: 'POST',
      url: `/api/v1/media/uploads/${uploadId}/complete`,
      headers: { 'idempotency-key': `${IDEM}-complete` },
      payload: { sha256 },
    });
    expect(completed.statusCode).toBe(201);
    const completeBody = completed.json() as Record<string, unknown>;
    const fileId = completeBody['fileId'] as string;
    expect(completeBody).toMatchObject({ state: 'committed', kind: 'item_photo' });
    expect(completeBody['derivativeJobId']).toBeTypeOf('string');

    const job = await context.pool.query(
      "SELECT count(*)::int AS count FROM jobs WHERE type = 'media.thumbnail' AND payload->>'fileId' = $1",
      [fileId],
    );
    expect(job.rows[0]?.count).toBe(1);

    const content = await context.app.inject({
      method: 'GET',
      url: `/api/v1/media/${fileId}/content`,
    });
    expect(content.statusCode).toBe(200);
    expect(content.headers['content-type']).toBe('image/webp');
    expect(content.headers['cache-control']).toBe('private, max-age=31536000, immutable');
    expect(content.headers['x-content-type-options']).toBe('nosniff');
    expect(content.headers['etag']).toMatch(/^W\/"[0-9a-f]{16}"$/);
    const storedBytes = Buffer.from(content.rawPayload);
    expect(storedBytes.subarray(0, 4).toString('ascii')).toBe('RIFF');
    expect(storedBytes.subarray(8, 12).toString('ascii')).toBe('WEBP');
    expect(storedBytes.equals(PNG)).toBe(false);

    const notModified = await context.app.inject({
      method: 'GET',
      url: `/api/v1/media/${fileId}/content`,
      headers: { 'if-none-match': content.headers['etag'] as string },
    });
    expect(notModified.statusCode).toBe(304);

    const missing = await context.app.inject({
      method: 'GET',
      url: '/api/v1/media/00000000-0000-4000-8000-000000000000/content',
    });
    expect(missing.statusCode).toBe(404);
    expect(missing.json()).toMatchObject({ code: 'NOT_FOUND' });
  });

  it('请求校验：HEIC 不在白名单 → 422；错误 Content-Type → 415；未上传内容 complete → 409', async () => {
    const heic = await context.app.inject({
      method: 'POST',
      url: '/api/v1/media/uploads',
      headers: { 'idempotency-key': `${IDEM}-heic` },
      payload: { fileName: 'a.heic', mime: 'image/heic', sizeBytes: 8, kind: 'item_photo' },
    });
    expect(heic.statusCode).toBe(422);
    expect(heic.json()).toMatchObject({ code: 'VALIDATION_FAILED' });

    const created = await createUpload({ fileName: 'b.png' }, 'media-routes-validation');
    const uploadId = created['uploadId'] as string;
    const wrongType = await context.app.inject({
      method: 'PUT',
      url: `/api/v1/media/uploads/${uploadId}/content`,
      headers: { 'content-type': 'application/json' },
      payload: { data: 'x' },
    });
    expect(wrongType.statusCode).toBe(415);

    const completeTooEarly = await context.app.inject({
      method: 'POST',
      url: `/api/v1/media/uploads/${uploadId}/complete`,
      headers: { 'idempotency-key': `${IDEM}-early` },
      payload: { sha256: 'a'.repeat(64) },
    });
    expect(completeTooEarly.statusCode).toBe(409);
    expect(completeTooEarly.json()).toMatchObject({ code: 'UPLOAD_STATE_INVALID' });
  });

  it('abort 后状态为 aborted，complete 返回 409', async () => {
    const created = await createUpload({ fileName: 'c.png' }, 'media-routes-abort');
    const uploadId = created['uploadId'] as string;
    const aborted = await context.app.inject({
      method: 'POST',
      url: `/api/v1/media/uploads/${uploadId}/abort`,
    });
    expect(aborted.statusCode).toBe(200);
    expect(aborted.json()).toEqual({ ok: true });

    const status = await context.app.inject({ method: 'GET', url: `/api/v1/media/uploads/${uploadId}` });
    expect(status.statusCode).toBe(200);
    expect(status.json()).toMatchObject({ uploadId, status: 'aborted' });

    const complete = await context.app.inject({
      method: 'POST',
      url: `/api/v1/media/uploads/${uploadId}/complete`,
      headers: { 'idempotency-key': `${IDEM}-after-abort` },
      payload: { sha256: 'b'.repeat(64) },
    });
    expect(complete.statusCode).toBe(409);
  });
});

// 独立夹具：viewer 权限矩阵需要在写端点被拒绝（新建夹具会重置测试库，故放在主夹具测试之后）。
describe('媒体端点权限矩阵（viewer）', () => {
  let viewerContext: ApiTestContext | undefined;

  beforeAll(async () => {
    viewerContext = await createApiTestContext({ sessionRole: 'viewer' });
  });

  afterAll(async () => {
    // 并发集成测试可能因共享测试库被其他成员重建而初始化失败；此处只做安全清理。
    if (viewerContext !== undefined) {
      await viewerContext.close();
    }
  });

  it('viewer 创建上传 → 403；读取内容端点只读可访问但跨资源 404', async () => {
    const response = await viewerContext!.app.inject({
      method: 'POST',
      url: '/api/v1/media/uploads',
      headers: { 'idempotency-key': 'media-routes-viewer-0001' },
      payload: { fileName: 'a.png', mime: 'image/png', sizeBytes: 8, kind: 'item_photo' },
    });
    expect(response.statusCode).toBe(403);
    expect(response.json()).toMatchObject({ code: 'FORBIDDEN' });

    const missing = await viewerContext!.app.inject({
      method: 'GET',
      url: '/api/v1/media/00000000-0000-4000-8000-000000000000/content',
    });
    expect(missing.statusCode).toBe(404);
  });
});
