/**
 * 公开 CDN 能力 URL 与私有鉴权边界集成测试（Fastify inject，真实数据库 + 本地 MediaStore）。
 *
 * 覆盖：
 * - 公开媒体/模型资产能力 URL 无 Cookie 200、长期公共缓存、CORS/CORP/nosniff、ETag/304、流式字节；
 * - 公开路由拒绝导出归档、导入暂存、参考源与未提交文件（404）；
 * - 私有媒体/模型资产路由未认证仍 401、跨家庭文件 404；导出归档仍可经私有路由下载；
 * - 配置 `CDN_BASE_URL` 后模型目录 DTO 使用公开模型资产绝对 URL。
 *
 * 隔离：与其它 API 集成测试相同，独占测试 schema 并串行执行；不访问外网。
 */
import { createHash, randomUUID } from 'node:crypto';
import type { OutgoingHttpHeaders } from 'node:http';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createFamilyFixture, type FamilyFixture } from '../../../../packages/backend/test/support/database-fixture';
import { createApiTestContext, createTestConfig, type ApiTestContext } from '../support/api-test-fixture';
import { mediaServices } from '../../src/routes/media.js';

/** CDN 基址（测试占位，不产生真实网络请求）。 */
const CDN_BASE_URL = 'https://cdn.example.test';

/** 1×1 PNG 基础字节；测试文件内容不需要可解码，仅用于流式响应断言。 */
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

let context: ApiTestContext;
let otherFamily: FamilyFixture;

/** 公开路由缓存的统一断言。 */
function expectPublicCacheHeaders(headers: OutgoingHttpHeaders): void {
  expect(headers['cache-control']).toBe('public, max-age=31536000, immutable');
  expect(headers['access-control-allow-origin']).toBe('*');
  expect(headers['access-control-allow-methods']).toBe('GET, HEAD');
  expect(headers['cross-origin-resource-policy']).toBe('cross-origin');
  expect(headers['x-content-type-options']).toBe('nosniff');
}

/** 收集流为 Buffer（与媒体集成测试同口径）。 */
async function readStream(stream: NodeJS.ReadableStream): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as unknown as Uint8Array));
  }
  return Buffer.concat(chunks);
}

/**
 * 直接登记媒体文件（公开路由按 fileId/sha256 读取，测试不经过上传链路）。
 *
 * @returns 文件 ID 与内容摘要。
 */
async function insertFile(options: {
  readonly bytes: Buffer;
  readonly kind: 'item_photo' | 'reference_source' | 'export_archive' | 'import_csv' | 'model_preview';
  readonly familyId: string | null;
  readonly state?: 'committed' | 'pending';
  readonly mime?: string;
}): Promise<{ readonly fileId: string; readonly sha256: string }> {
  const stored = await mediaServices(context.app.deps).store.putBuffer(options.bytes);
  const sha256 = createHash('sha256').update(options.bytes).digest('hex');
  const fileId = randomUUID();
  const committed = (options.state ?? 'committed') === 'committed';
  await context.pool.query(
    `INSERT INTO files
       (id, family_id, storage_key, sha256, mime, original_name, size_bytes, kind, state,
        source, meta, committed_at)
     VALUES ($1, $2, $3, $4, $5, NULL, $6, $7, $8, 'test', '{}'::jsonb, $9)`,
    [
      fileId,
      options.familyId,
      stored.storageKey,
      Buffer.from(sha256, 'hex'),
      options.mime ?? 'image/png',
      options.bytes.length,
      options.kind,
      options.state ?? 'committed',
      committed ? new Date() : null,
    ],
  );
  return { fileId, sha256 };
}

/** 生成唯一字节内容，避免同测试文件内的内容寻址唯一索引冲突。 */
function uniqueBytes(prefix = ''): Buffer {
  return Buffer.concat([PNG, Buffer.from(`:${prefix}:${randomUUID()}`)]);
}

/** 在无会话（等价于不带 Cookie 的匿名请求）下执行，结束后恢复夹具会话。 */
async function withoutSession<T>(work: () => Promise<T>): Promise<T> {
  const originalSession = context.session;
  context.setSession(null);
  try {
    return await work();
  } finally {
    context.setSession(originalSession);
  }
}

/** 插入带 hero 资产的已发布系统模型（目录可见性要求非 IR 资产在媒体域已提交）。 */
async function seedPublishedModelWithHero(
  heroSha256: string,
): Promise<{ readonly modelId: string }> {
  const modelId = randomUUID();
  const contentDigest = `sha256:${createHash('sha256').update(`content:${modelId}`).digest('hex')}`;
  const irSha256 = createHash('sha256').update(`ir:${modelId}`).digest('hex');
  const assets = [
    { digest: `sha256:${irSha256}`, role: 'ir', ordinal: 0, sizeBytes: 8, mime: 'application/json' },
    { digest: `sha256:${heroSha256}`, role: 'preview_hero', ordinal: 0, sizeBytes: 8, mime: 'image/webp' },
  ];
  await context.pool.query(
    `INSERT INTO models (id, scope, family_id, name, category, version, created_by)
     VALUES ($1, 'system', NULL, $2, 'storage', 1, $3)`,
    [modelId, 'CDN 测试模型', context.family.userId],
  );
  await context.pool.query(
    `INSERT INTO model_revisions (
       model_id, content_digest, runtime_profile, source_digest, source_ref, ir_asset_digest,
       assets, version_vector, measurements, evaluation, review_status, reviewed_at, reviewed_by)
     VALUES ($1, $2, 'clay-runtime/4', NULL, NULL, $3,
             $4::jsonb, '{"ir":"2"}'::jsonb, '{}'::jsonb, '{}'::jsonb,
             'approved', now(), $5)`,
    [
      modelId,
      contentDigest,
      `sha256:${irSha256}`,
      JSON.stringify(assets),
      context.family.userId,
    ],
  );
  await context.pool.query(
    `UPDATE models
        SET current_revision_digest = $2, published_at = now(), published_by = $3
      WHERE id = $1`,
    [modelId, contentDigest, context.family.userId],
  );
  return { modelId };
}

beforeAll(async () => {
  context = await createApiTestContext({
    config: createTestConfig({ CDN_BASE_URL }),
  });
  otherFamily = await createFamilyFixture(context.pool);
});

afterAll(async () => {
  await context.close();
});

describe('公开媒体能力 URL', () => {
  it('无 Cookie 200：公共缓存/CORS/CORP/nosniff、ETag/304 与流式字节', async () => {
    const bytes = uniqueBytes('public-media');
    const file = await insertFile({
      bytes,
      kind: 'item_photo',
      familyId: context.family.familyId,
    });

    const response = await withoutSession(() =>
      context.app.inject({
        method: 'GET',
        url: `/api/v1/cdn/media/${file.fileId}/content`,
      }),
    );
    expect(response.statusCode).toBe(200);
    expectPublicCacheHeaders(response.headers);
    expect(response.headers['content-type']).toBe('image/png');
    expect(response.headers['content-disposition']).toBe('inline');
    expect(response.headers['etag']).toMatch(/^W\/"[0-9a-f]{16}"$/);
    expect(Buffer.from(response.rawPayload).equals(bytes)).toBe(true);

    const notModified = await context.app.inject({
      method: 'GET',
      url: `/api/v1/cdn/media/${file.fileId}/content`,
      headers: { 'if-none-match': response.headers['etag'] as string },
    });
    expect(notModified.statusCode).toBe(304);
    expect(notModified.headers['etag']).toBe(response.headers['etag']);
    expect(notModified.headers['cache-control']).toBe('public, max-age=31536000, immutable');
  });

  it('拒绝导出归档与未提交文件（404）；导出归档仍可经私有鉴权路由下载', async () => {
    const archive = await insertFile({
      bytes: uniqueBytes('export'),
      kind: 'export_archive',
      familyId: context.family.familyId,
    });
    const publicArchive = await context.app.inject({
      method: 'GET',
      url: `/api/v1/cdn/media/${archive.fileId}/content`,
    });
    expect(publicArchive.statusCode).toBe(404);
    expect(publicArchive.json()).toMatchObject({ code: 'NOT_FOUND' });

    const privateArchive = await context.app.inject({
      method: 'GET',
      url: `/api/v1/media/${archive.fileId}/content`,
    });
    expect(privateArchive.statusCode).toBe(200);
    expect(privateArchive.headers['content-disposition']).toBe('attachment');
    expect(privateArchive.headers['cache-control']).toBe('private, max-age=31536000, immutable');

    const pending = await insertFile({
      bytes: uniqueBytes('pending'),
      kind: 'item_photo',
      familyId: context.family.familyId,
      state: 'pending',
    });
    const publicPending = await context.app.inject({
      method: 'GET',
      url: `/api/v1/cdn/media/${pending.fileId}/content`,
    });
    expect(publicPending.statusCode).toBe(404);
  });
});

describe('公开模型资产能力 URL', () => {
  it('无 Cookie 200：公共缓存/CORS/CORP/nosniff、ETag/304 与流式字节', async () => {
    const bytes = Buffer.from(JSON.stringify({ format: 'test', nonce: randomUUID() }));
    const file = await insertFile({
      bytes,
      kind: 'model_preview',
      familyId: context.family.familyId,
      mime: 'application/json',
    });

    const response = await withoutSession(() =>
      context.app.inject({
        method: 'GET',
        url: `/api/v1/cdn/model-assets/${file.sha256}`,
      }),
    );
    expect(response.statusCode).toBe(200);
    expectPublicCacheHeaders(response.headers);
    expect(response.headers['content-type']).toBe('application/json');
    expect(response.headers['content-disposition']).toBe('inline');
    expect(response.headers['etag']).toBe(`W/"${file.sha256.slice(0, 16)}"`);
    expect(response.headers['content-length']).toBe(String(bytes.length));
    expect(Buffer.from(response.rawPayload).equals(bytes)).toBe(true);

    const notModified = await context.app.inject({
      method: 'GET',
      url: `/api/v1/cdn/model-assets/${file.sha256}`,
      headers: { 'if-none-match': response.headers['etag'] as string },
    });
    expect(notModified.statusCode).toBe(304);
    expect(notModified.headers['etag']).toBe(`W/"${file.sha256.slice(0, 16)}"`);
  });

  it('拒绝导出归档、导入暂存、参考源与不存在的摘要（404）', async () => {
    for (const kind of ['export_archive', 'import_csv', 'reference_source'] as const) {
      const file = await insertFile({
        bytes: uniqueBytes(kind),
        kind,
        familyId: context.family.familyId,
      });
      const response = await context.app.inject({
        method: 'GET',
        url: `/api/v1/cdn/model-assets/${file.sha256}`,
      });
      expect(response.statusCode, kind).toBe(404);
      expect(response.json()).toMatchObject({ code: 'NOT_FOUND' });
    }

    const pending = await insertFile({
      bytes: uniqueBytes('model-pending'),
      kind: 'model_preview',
      familyId: context.family.familyId,
      state: 'pending',
    });
    const publicPending = await context.app.inject({
      method: 'GET',
      url: `/api/v1/cdn/model-assets/${pending.sha256}`,
    });
    expect(publicPending.statusCode).toBe(404);

    const missing = await context.app.inject({
      method: 'GET',
      url: `/api/v1/cdn/model-assets/${'0'.repeat(64)}`,
    });
    expect(missing.statusCode).toBe(404);
  });
});

describe('私有路由鉴权边界', () => {
  it('未认证：私有媒体与私有模型资产路由仍返回 401', async () => {
    const mediaFile = await insertFile({
      bytes: uniqueBytes('auth-media'),
      kind: 'item_photo',
      familyId: context.family.familyId,
    });
    const modelFile = await insertFile({
      bytes: uniqueBytes('auth-model'),
      kind: 'model_preview',
      familyId: context.family.familyId,
      mime: 'application/json',
    });
    const originalSession = context.session;
    context.setSession(null);
    try {
      const mediaResponse = await context.app.inject({
        method: 'GET',
        url: `/api/v1/media/${mediaFile.fileId}/content`,
      });
      expect(mediaResponse.statusCode).toBe(401);
      expect(mediaResponse.json()).toMatchObject({ code: 'AUTH_REQUIRED' });

      const modelResponse = await context.app.inject({
        method: 'GET',
        url: `/api/v1/model-assets/${modelFile.sha256}`,
      });
      expect(modelResponse.statusCode).toBe(401);
      expect(modelResponse.json()).toMatchObject({ code: 'AUTH_REQUIRED' });
    } finally {
      context.setSession(originalSession);
    }
  });

  it('跨家庭：私有媒体内容不可见（404），公开能力 URL 只按不可枚举 ID 读取', async () => {
    const bytes = uniqueBytes('cross-family');
    const file = await insertFile({
      bytes,
      kind: 'item_photo',
      familyId: otherFamily.familyId,
    });

    const privateResponse = await context.app.inject({
      method: 'GET',
      url: `/api/v1/media/${file.fileId}/content`,
    });
    expect(privateResponse.statusCode).toBe(404);
    expect(privateResponse.json()).toMatchObject({ code: 'NOT_FOUND' });

    // 公开能力 URL 不按家庭过滤：不可枚举 UUID 即读取权限。
    const publicResponse = await context.app.inject({
      method: 'GET',
      url: `/api/v1/cdn/media/${file.fileId}/content`,
    });
    expect(publicResponse.statusCode).toBe(200);
    expect(Buffer.from(publicResponse.rawPayload).equals(bytes)).toBe(true);
  });
});

describe('模型资产 URL 配置', () => {
  it('API 组合根把 CDN 基址注入媒体服务；privateFileUrl 保持私有路径', () => {
    const services = mediaServices(context.app.deps);
    const fileId = randomUUID();
    expect(services.access.fileUrl(fileId)).toBe(
      `${CDN_BASE_URL}/api/v1/cdn/media/${fileId}/content`,
    );
    expect(services.access.privateFileUrl(fileId)).toBe(`/api/v1/media/${fileId}/content`);
  });

  it('配置 CDN 基址后目录 DTO 使用公开模型资产绝对 URL', async () => {
    const heroBytes = uniqueBytes('hero');
    const hero = await insertFile({
      bytes: heroBytes,
      kind: 'model_preview',
      familyId: context.family.familyId,
      mime: 'image/webp',
    });
    const model = await seedPublishedModelWithHero(hero.sha256);

    const response = await context.app.inject({ method: 'GET', url: '/api/v1/models' });
    expect(response.statusCode).toBe(200);
    const page = response.json() as {
      readonly items: readonly {
        readonly id: string;
        readonly coverUrl: string | null;
        readonly currentRevision: { readonly previewUrls: readonly string[] };
      }[];
    };
    const item = page.items.find((entry) => entry.id === model.modelId);
    expect(item).toBeDefined();
    const expectedUrl = `${CDN_BASE_URL}/api/v1/cdn/model-assets/${hero.sha256}`;
    expect(item?.coverUrl).toBe(expectedUrl);
    expect(item?.currentRevision.previewUrls).toContain(expectedUrl);
    // 目录只读取 DTO，不打开文件流；媒体字节仍可由公开能力 URL 读取。
    const heroHandle =
      await mediaServices(context.app.deps).access.openPublicModelAsset(hero.sha256);
    expect((await readStream(heroHandle.stream)).equals(heroBytes)).toBe(true);
  });
});
