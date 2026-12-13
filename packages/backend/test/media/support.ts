/**
 * 媒体域集成测试夹具：真实数据库 + 本地临时 MediaStore + 真实 sharp + 可控任务端口。
 *
 * 职责：为上传/缩略图/GC 用例提供可复现装配；任务入队使用内存端口捕获（不真实执行 Worker），
 * 其余依赖（UoW/存储/编解码）走生产实现，保证验证真实的约束、事务与文件落盘路径。
 *
 * 约束：连接数 ≤4、串行执行；存储根目录为系统临时目录下的唯一目录，用后清理；不访问网络。
 */
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { Pool } from 'pg';
import sharp from 'sharp';

import type { UnitOfWork } from '../../src/db/uow.js';
import type { FamilyFixture } from '../support/database-fixture.js';
import { createFamilyFixture } from '../support/database-fixture.js';
import { createTestPool } from '../support/test-database.js';
import { applyMigrations } from '../../src/migrations/runner.js';
import { resetPublicSchema } from '../support/test-database.js';
import { createLocalMediaStore, type MediaStore } from '../../src/modules/media/media-store.js';
import { createSharpImageCodec, type ImageCodec } from '../../src/modules/media/image-codec.js';
import { createQuotaService, type QuotaService } from '../../src/modules/media/quota-service.js';
import { createUploadService, type UploadService } from '../../src/modules/media/upload-service.js';
import type { MediaJobPort } from '../../src/modules/media/upload-service.js';
import { createFileAccessService, type FileAccessService } from '../../src/modules/media/file-access-service.js';
import { createThumbnailService, type ThumbnailService } from '../../src/modules/media/thumbnail-service.js';
import { createMediaGcService, type MediaGcService } from '../../src/modules/media/gc-service.js';
import { createUnitOfWork } from '../../src/db/uow.js';

/** 已捕获的缩略图任务。 */
export interface CapturedThumbnailJob {
  readonly fileId: string;
  readonly familyId: string;
}

/** 媒体集成测试上下文。 */
export interface MediaTestContext {
  readonly pool: Pool;
  readonly uow: UnitOfWork;
  readonly store: MediaStore;
  readonly storeRoot: string;
  readonly codec: ImageCodec;
  readonly quota: QuotaService;
  readonly upload: UploadService;
  readonly access: FileAccessService;
  readonly thumbnail: ThumbnailService;
  readonly gc: MediaGcService;
  readonly family: FamilyFixture;
  readonly jobs: CapturedThumbnailJob[];
  /** 新建同家庭的其他用户作用域（editor）。 */
  createEditorScope(): Promise<FamilyFixture['scope']>;
  close(): Promise<void>;
}

/** 确定性任务端口：只捕获入队请求并返回伪 jobId。 */
function createCapturingJobPort(jobs: CapturedThumbnailJob[]): MediaJobPort {
  return {
    async enqueueThumbnail(_tx, input) {
      jobs.push({ fileId: input.fileId, familyId: input.familyId });
      return `job_${randomUUID()}`;
    },
  };
}

/**
 * 创建媒体集成测试上下文。
 *
 * @param options 可覆盖家庭配额（默认 20GB）。
 * @returns 上下文；调用方负责 `close()`。
 */
export async function createMediaTestContext(options: { quotaBytes?: number } = {}): Promise<MediaTestContext> {
  const pool = createTestPool();
  await resetPublicSchema(pool);
  await applyMigrations(pool, { embeddingEnabled: false });
  const uow = createUnitOfWork({ pool });
  const family = await createFamilyFixture(pool);
  const storeRoot = await mkdtemp(join(tmpdir(), 'guiwei-media-it-'));
  const store = createLocalMediaStore({ root: storeRoot });
  await store.ensureReady();
  const codec = createSharpImageCodec();
  const quota = createQuotaService({ quotaBytes: options.quotaBytes ?? 20 * 1024 * 1024 * 1024, store });
  const jobs: CapturedThumbnailJob[] = [];
  const upload = createUploadService({
    uow,
    store,
    codec,
    quota,
    jobs: createCapturingJobPort(jobs),
    uploadMaxBytes: 20 * 1024 * 1024,
  });
  const access = createFileAccessService({ uow, store });
  const thumbnail = createThumbnailService({ store, codec });
  const gc = createMediaGcService({ uow, store });
  return {
    pool,
    uow,
    store,
    storeRoot,
    codec,
    quota,
    upload,
    access,
    thumbnail,
    gc,
    family,
    jobs,
    async createEditorScope() {
      const userId = randomUUID();
      const memberId = randomUUID();
      await pool.query('INSERT INTO users (id, login_id, display_name) VALUES ($1, $2, $3)', [
        userId,
        `media-editor-${userId.slice(0, 8)}`,
        '媒体编辑',
      ]);
      await pool.query(
        'INSERT INTO family_members (id, family_id, user_id, role) VALUES ($1, $2, $3, $4)',
        [memberId, family.familyId, userId, 'editor'],
      );
      return { familyId: family.familyId, userId, memberId, role: 'editor' };
    },
    async close() {
      await store.cleanupUploadTemp(randomUUID()).catch(() => undefined);
      await rm(storeRoot, { recursive: true, force: true });
      const { closePool } = await import('../../src/db/pool.js');
      await closePool(pool);
    },
  };
}

/** 生成指定尺寸 PNG（真实 sharp 编码）。 */
export async function makePng(width = 320, height = 200): Promise<Buffer> {
  return sharp({ create: { width, height, channels: 3, background: { r: 200, g: 150, b: 90 } } })
    .png()
    .toBuffer();
}

/** 以字节流形式传入上传内容。 */
export async function* asChunks(data: Buffer): AsyncGenerator<Uint8Array> {
  for (let offset = 0; offset < data.length; offset += 4096) {
    yield data.subarray(offset, Math.min(offset + 4096, data.length));
  }
}

/** 创建上传会话并写入内容（不含 complete）。 */
export async function beginAndUpload(
  context: MediaTestContext,
  data: Buffer,
  scope: FamilyFixture['scope'] = context.family.scope,
  overrides: { mime?: 'image/png' | 'image/jpeg' | 'image/webp' | 'image/avif'; kind?: 'item_photo' } = {},
): Promise<{ uploadId: string; sha256: string }> {
  const { createHash } = await import('node:crypto');
  const created = await context.upload.createUpload(scope, {
    fileName: 'test.png',
    mime: overrides.mime ?? 'image/png',
    sizeBytes: data.length,
    kind: overrides.kind ?? 'item_photo',
  });
  await context.upload.writeContent(scope, created.uploadId, asChunks(data));
  return { uploadId: created.uploadId, sha256: createHash('sha256').update(data).digest('hex') };
}
