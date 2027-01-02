/**
 * 上传服务集成测试（真实 PostgreSQL + 本地 MediaStore + 真实 sharp）。
 *
 * 覆盖协议链：begin → content → complete/abort/status；同家庭秒传、跨家庭 409、哈希/大小/格式校验、
 * 配额与并发限制、创建者隔离、过期会话、审计与 `media.thumbnail` 同事务入队。
 */
import { createHash } from 'node:crypto';

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import sharp from 'sharp';

import { createFamilyFixture } from '../support/database-fixture.js';
import { createUploadService } from '../../src/modules/media/upload-service.js';
import { createQuotaService } from '../../src/modules/media/quota-service.js';
import {
  asChunks,
  beginAndUpload,
  createMediaTestContext,
  type MediaTestContext,
} from './support.js';

/** 全局上下文：迁移只执行一次，测试间清理媒体表。 */
let context: MediaTestContext;

/** 清理媒体相关表（保留身份夹具与迁移表）。 */
async function cleanMediaTables(): Promise<void> {
  // 不用 TRUNCATE files CASCADE：users.avatar_file_id 引用 files，级联会清空家庭身份链。
  await context.pool.query('DELETE FROM audit_logs');
  await context.pool.query('DELETE FROM upload_parts');
  await context.pool.query('DELETE FROM file_refs');
  await context.pool.query('DELETE FROM upload_sessions');
  await context.pool.query('DELETE FROM files');
  await context.pool.query('DELETE FROM jobs');
}

beforeAll(async () => {
  context = await createMediaTestContext();
});

beforeEach(async () => {
  await cleanMediaTables();
});

afterAll(async () => {
  await context.close();
});

/** 生成不同内容 PNG（避免测试间内容哈希串扰）。 */
async function uniquePng(seed: number): Promise<Buffer> {
  return sharp({
    create: {
      width: 64 + seed,
      height: 48 + seed,
      channels: 3,
      background: { r: (seed * 37) % 255, g: (seed * 71) % 255, b: (seed * 113) % 255 },
    },
  })
    .png()
    .toBuffer();
}

/** 计算内容 sha256。 */
function sha256(buffer: Buffer): string {
  return createHash('sha256').update(buffer).digest('hex');
}

describe('上传协议完整链路', () => {
  it('begin→content→complete 提交文件、写审计并入队缩略图任务', async () => {
    const data = await uniquePng(1);
    const { uploadId, sha256: digest } = await beginAndUpload(context, data);
    const result = await context.upload.complete(context.family.scope, uploadId, digest, 'req-complete-1');

    expect(result.fileId).toMatch(/^[0-9a-f-]{36}$/);
    expect(result.state).toBe('committed');
    expect(result.kind).toBe('item_photo');
    expect(result.derivatives.status).toBe('queued');
    expect(result.derivativeJobId).toMatch(/^job_/);

    const file = await context.pool.query(
      'SELECT family_id, mime, original_name, size_bytes, state, width, height, sha256 FROM files WHERE id = $1',
      [result.fileId],
    );
    expect(file.rows[0]).toMatchObject({
      family_id: context.family.familyId,
      mime: 'image/webp',
      original_name: 'test.webp',
      state: 'committed',
      width: 65,
      height: 49,
    });
    expect(Number(file.rows[0]?.size_bytes)).toBeGreaterThan(0);
    expect((file.rows[0]!.sha256 as Buffer).toString('hex')).not.toBe(digest);

    const session = await context.pool.query('SELECT status, received_bytes FROM upload_sessions WHERE id = $1', [
      uploadId,
    ]);
    expect(session.rows[0]).toMatchObject({ status: 'completed' });

    const audit = await context.pool.query(
      "SELECT action, entity_type FROM audit_logs WHERE action = 'media.upload.complete'",
    );
    expect(audit.rows).toHaveLength(1);
    expect(context.jobs).toEqual([{ fileId: result.fileId, familyId: context.family.familyId }]);
  });

  it('状态查询与重复 complete 幂等（不产生重复 files 行）', async () => {
    const data = await uniquePng(2);
    const { uploadId, sha256: digest } = await beginAndUpload(context, data);
    const status = await context.upload.getStatus(context.family.scope, uploadId);
    expect(status).toMatchObject({ uploadId, status: 'open', receivedBytes: data.length });

    const first = await context.upload.complete(context.family.scope, uploadId, digest, 'req-idem-1');
    const second = await context.upload.complete(context.family.scope, uploadId, digest, 'req-idem-2');
    expect(second.fileId).toBe(first.fileId);
    const count = await context.pool.query('SELECT count(*)::int AS count FROM files');
    expect(count.rows[0]?.count).toBe(1);
  });

  it('同家庭相同内容秒传：无需上传字节即复用既有 files 行', async () => {
    const data = await uniquePng(3);
    const { uploadId: firstId, sha256: digest } = await beginAndUpload(context, data);
    const first = await context.upload.complete(context.family.scope, firstId, digest, 'req-dedupe-1');

    const created = await context.upload.createUpload(context.family.scope, {
      fileName: 'again.png',
      mime: 'image/png',
      sizeBytes: data.length,
      kind: 'item_photo',
    });
    const second = await context.upload.complete(context.family.scope, created.uploadId, digest, 'req-dedupe-2');
    expect(second.fileId).toBe(first.fileId);
    const count = await context.pool.query('SELECT count(*)::int AS count FROM files');
    expect(count.rows[0]?.count).toBe(1);
  });

  it('跨家庭相同内容 → 409 CONFLICT 且不泄露 fileId', async () => {
    const data = await uniquePng(4);
    const { uploadId, sha256: digest } = await beginAndUpload(context, data);
    await context.upload.complete(context.family.scope, uploadId, digest, 'req-family-1');

    const otherFamily = await createFamilyFixture(context.pool);
    const created = await context.upload.createUpload(otherFamily.scope, {
      fileName: 'copy.png',
      mime: 'image/png',
      sizeBytes: data.length,
      kind: 'item_photo',
    });
    let error: unknown;
    try {
      await context.upload.complete(otherFamily.scope, created.uploadId, digest, 'req-family-2');
    } catch (caught: unknown) {
      error = caught;
    }
    expect(error).toMatchObject({ code: 'CONFLICT', statusCode: 409 });
    expect(JSON.stringify(error)).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}/);
  });

  it('哈希不一致 / 字节数与声明不一致 / 尚未写入内容 → 校验失败', async () => {
    const data = await uniquePng(5);
    const created = await context.upload.createUpload(context.family.scope, {
      fileName: 'hash.png',
      mime: 'image/png',
      sizeBytes: data.length,
      kind: 'item_photo',
    });
    await expect(
      context.upload.complete(context.family.scope, created.uploadId, 'f'.repeat(64), 'req-hash'),
    ).rejects.toMatchObject({ code: 'UPLOAD_STATE_INVALID' });

    await context.upload.writeContent(context.family.scope, created.uploadId, asChunks(data));
    await expect(
      context.upload.complete(context.family.scope, created.uploadId, 'f'.repeat(64), 'req-hash-2'),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });

    // 声明大小 +1：写入阶段拒绝并清理临时文件。
    const mismatched = await context.upload.createUpload(context.family.scope, {
      fileName: 'size.png',
      mime: 'image/png',
      sizeBytes: data.length + 1,
      kind: 'item_photo',
    });
    await expect(
      context.upload.writeContent(context.family.scope, mismatched.uploadId, asChunks(data)),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    expect(await context.store.statUploadTemp(mismatched.uploadId)).toBeNull();
  });

  it('HEIC 字节声明白名单 MIME → complete 415 UNSUPPORTED_FORMAT', async () => {
    const heic = Buffer.from([
      0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x68, 0x65, 0x69, 0x63, 0x00, 0x00, 0x00, 0x00,
      0x6d, 0x69, 0x66, 0x31, 0x68, 0x65, 0x69, 0x63,
    ]);
    const created = await context.upload.createUpload(context.family.scope, {
      fileName: 'photo.heic',
      mime: 'image/jpeg',
      sizeBytes: heic.length,
      kind: 'item_photo',
    });
    await context.upload.writeContent(context.family.scope, created.uploadId, asChunks(heic));
    await expect(
      context.upload.complete(context.family.scope, created.uploadId, sha256(heic), 'req-heic'),
    ).rejects.toMatchObject({ code: 'UNSUPPORTED_FORMAT', statusCode: 415 });
  });

  it('abort 后不可继续；重复 abort 幂等；状态为 aborted', async () => {
    const data = await uniquePng(6);
    const { uploadId } = await beginAndUpload(context, data);
    await context.upload.abort(context.family.scope, uploadId, 'req-abort-1');
    await context.upload.abort(context.family.scope, uploadId, 'req-abort-2');
    const status = await context.upload.getStatus(context.family.scope, uploadId);
    expect(status.status).toBe('aborted');
    await expect(
      context.upload.complete(context.family.scope, uploadId, sha256(data), 'req-abort-3'),
    ).rejects.toMatchObject({ code: 'UPLOAD_STATE_INVALID' });
  });

  it('上传会话过期：写入与完成均 409，状态展示 expired', async () => {
    const data = await uniquePng(7);
    const { uploadId } = await beginAndUpload(context, data);
    await context.pool.query("UPDATE upload_sessions SET expires_at = now() - interval '1 minute' WHERE id = $1", [
      uploadId,
    ]);
    const status = await context.upload.getStatus(context.family.scope, uploadId);
    expect(status.status).toBe('expired');
    await expect(
      context.upload.writeContent(context.family.scope, uploadId, asChunks(data)),
    ).rejects.toMatchObject({ code: 'UPLOAD_STATE_INVALID' });
  });
});

describe('权限、配额与并发限制', () => {
  it('非创建者（同家庭其他成员）读取状态/写入/完成均 404', async () => {
    const data = await uniquePng(8);
    const { uploadId } = await beginAndUpload(context, data);
    const editor = await context.createEditorScope();
    await expect(context.upload.getStatus(editor, uploadId)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(
      context.upload.writeContent(editor, uploadId, asChunks(data)),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(
      context.upload.complete(editor, uploadId, sha256(data), 'req-other'),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('家庭配额不足 → 429 QUOTA_EXCEEDED（创建阶段预检）', async () => {
    const data = await uniquePng(9);
    const quota = createQuotaService({ quotaBytes: 32, store: context.store });
    const upload = createUploadService({
      uow: context.uow,
      store: context.store,
      codec: context.codec,
      quota,
      jobs: { enqueueThumbnail: async () => 'job_test' },
      uploadMaxBytes: 20 * 1024 * 1024,
    });
    await expect(
      upload.createUpload(context.family.scope, {
        fileName: 'big.png',
        mime: 'image/png',
        sizeBytes: data.length,
        kind: 'item_photo',
      }),
    ).rejects.toMatchObject({ code: 'QUOTA_EXCEEDED', statusCode: 429 });
  });

  it('同家庭并发 open 会话上限 3 → 第 4 个 429', async () => {
    for (let index = 0; index < 3; index += 1) {
      await context.upload.createUpload(context.family.scope, {
        fileName: `open-${index}.png`,
        mime: 'image/png',
        sizeBytes: 1,
        kind: 'item_photo',
      });
    }
    await expect(
      context.upload.createUpload(context.family.scope, {
        fileName: 'open-4.png',
        mime: 'image/png',
        sizeBytes: 1,
        kind: 'item_photo',
      }),
    ).rejects.toMatchObject({ code: 'QUOTA_EXCEEDED' });
  });

  it('模型参考照片必须带 referenceContext=model_generation', async () => {
    await expect(
      context.upload.createUpload(context.family.scope, {
        fileName: 'ref.png',
        mime: 'image/png',
        sizeBytes: 16,
        kind: 'reference_source',
      }),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });
});


describe('服务端图片归档', () => {
  it('importImage：归档 item_photo 并排队缩略图；重复导入复用同家庭 fileId', async () => {
    const data = await uniquePng(12);
    const first = await context.upload.importImage(context.family.scope, {
      bytes: data,
      mime: 'image/png',
      fileName: 'product-image.png',
      source: 'catalog_barcode',
      requestId: 'req-import-1',
    });
    expect(first).toMatchObject({ fileId: expect.any(String), width: 76, height: 60 });

    const second = await context.upload.importImage(context.family.scope, {
      bytes: data,
      mime: 'image/png',
      fileName: 'product-image.png',
      source: 'catalog_barcode',
      requestId: 'req-import-2',
    });
    expect(second.fileId).toBe(first.fileId);

    const files = await context.pool.query(
      'SELECT family_id, kind, state, mime, width, height, source, meta FROM files WHERE id = $1',
      [first.fileId],
    );
    expect(files.rows).toHaveLength(1);
    expect(files.rows[0]).toMatchObject({
      family_id: context.family.familyId,
      kind: 'item_photo',
      state: 'committed',
      mime: 'image/png',
      width: 76,
      height: 60,
      source: 'catalog_barcode',
    });
    expect(files.rows[0]?.meta).toMatchObject({ barcodeSource: true });
    expect(context.jobs.filter((job) => job.fileId === first.fileId)).toHaveLength(1);
    const sessions = await context.pool.query('SELECT count(*)::int AS count FROM upload_sessions');
    expect(sessions.rows[0]?.count).toBe(2);
  });
});

describe('新上传 WebP 规范化', () => {
  /** 生成指定尺寸与编码的图片（用于合规 WebP/超长边 WebP 用例）。 */
  async function makeImage(
    width: number,
    height: number,
    format: 'jpeg' | 'png' | 'webp',
  ): Promise<Buffer> {
    const image = sharp({
      create: {
        width,
        height,
        channels: 3,
        background: { r: 90, g: 140, b: 200 },
      },
    });
    if (format === 'jpeg') return image.jpeg({ quality: 90 }).toBuffer();
    if (format === 'png') return image.png().toBuffer();
    return image.webp({ quality: 82 }).toBuffer();
  }

  it('已合规 WebP（长边 ≤2560）不二次压缩，原字节、sha 与尺寸保留', async () => {
    const data = await makeImage(320, 200, 'webp');
    const { uploadId, sha256 } = await beginAndUpload(context, data, context.family.scope, {
      mime: 'image/webp',
    });
    const completed = await context.upload.complete(context.family.scope, uploadId, sha256, 'req-webp-pass');
    const row = await context.pool.query(
      'SELECT mime, size_bytes, width, height, sha256, original_name, source FROM files WHERE id = $1',
      [completed.fileId],
    );
    expect(row.rows[0]).toMatchObject({
      mime: 'image/webp',
      width: 320,
      height: 200,
      original_name: 'test.webp',
      source: 'upload',
    });
    expect(Number(row.rows[0]?.size_bytes)).toBe(data.length);
    expect((row.rows[0]!.sha256 as Buffer).toString('hex')).toBe(sha256);
  });

  it('超长边 WebP 缩到长边 2560 并生成新文件内容', async () => {
    const data = await makeImage(3_000, 1_000, 'webp');
    const { uploadId, sha256 } = await beginAndUpload(context, data, context.family.scope, {
      mime: 'image/webp',
    });
    const completed = await context.upload.complete(context.family.scope, uploadId, sha256, 'req-webp-resize');
    const row = await context.pool.query(
      'SELECT mime, width, height, sha256 FROM files WHERE id = $1',
      [completed.fileId],
    );
    expect(row.rows[0]).toMatchObject({ mime: 'image/webp', width: 2560 });
    expect(Number(row.rows[0]?.height)).toBeGreaterThan(0);
    expect(Number(row.rows[0]?.height)).toBeLessThanOrEqual(2560);
    expect((row.rows[0]!.sha256 as Buffer).toString('hex')).not.toBe(sha256);
  });

  it('新模型参考图上传同样转为 WebP', async () => {
    const data = await makeImage(300, 200, 'jpeg');
    const created = await context.upload.createUpload(context.family.scope, {
      fileName: 'reference.jpg',
      mime: 'image/jpeg',
      sizeBytes: data.length,
      kind: 'reference_source',
      referenceContext: 'model_generation',
    });
    await context.upload.writeContent(context.family.scope, created.uploadId, asChunks(data));
    const completed = await context.upload.complete(
      context.family.scope,
      created.uploadId,
      sha256(data),
      'req-reference-webp',
    );
    const row = await context.pool.query('SELECT kind, mime, source FROM files WHERE id = $1', [
      completed.fileId,
    ]);
    expect(row.rows[0]).toMatchObject({
      kind: 'reference_source',
      mime: 'image/webp',
      source: 'upload',
    });
  });

  it('条码导入复用同家庭既有用户文件时追加条码来源标记，不改字节', async () => {
    const data = await makeImage(240, 160, 'webp');
    const { uploadId, sha256 } = await beginAndUpload(context, data, context.family.scope, {
      mime: 'image/webp',
    });
    const userFile = await context.upload.complete(
      context.family.scope,
      uploadId,
      sha256,
      'req-user-webp',
    );
    const imported = await context.upload.importImage(context.family.scope, {
      bytes: data,
      mime: 'image/webp',
      fileName: 'product-image.webp',
      source: 'catalog_barcode',
      requestId: 'req-barcode-reuse',
    });
    expect(imported.fileId).toBe(userFile.fileId);
    const row = await context.pool.query('SELECT mime, sha256, source, meta FROM files WHERE id = $1', [
      userFile.fileId,
    ]);
    expect(row.rows[0]).toMatchObject({ mime: 'image/webp', source: 'upload' });
    expect(row.rows[0]?.meta).toMatchObject({ barcodeSource: true });
    expect((row.rows[0]!.sha256 as Buffer).toString('hex')).toBe(sha256);
  });
});
