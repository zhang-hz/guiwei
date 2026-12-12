/**
 * 缩略图派生与 GC 集成测试（真实 PostgreSQL + 本地 MediaStore + 真实 sharp）。
 *
 * 覆盖：`media.thumbnail` 的 1600w/400w 派生、家庭作用域写入、源文件 meta 回写、幂等重放；
 * GC 的过期会话、陈旧临时目录、无引用软删文件回收、引用保护与孤儿对象清理。
 */
import { randomUUID } from 'node:crypto';
import { utimes } from 'node:fs/promises';
import { join } from 'node:path';

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import {
  asChunks,
  beginAndUpload,
  createMediaTestContext,
  makePng,
  type MediaTestContext,
} from './support.js';
import type { SqlExecutor } from '../../src/db/query.js';
import type { FamilyScope } from '../../src/db/scope.js';
import type { ThumbnailWritePort } from '../../src/modules/media/thumbnail-service.js';

/** 全局上下文：迁移只执行一次，测试间清理媒体表。 */
let context: MediaTestContext;

/** 清理媒体相关表（不用 TRUNCATE CASCADE，避免经 users.avatar_file_id 清空身份链）。 */
async function cleanMediaTables(): Promise<void> {
  await context.pool.query('DELETE FROM audit_logs');
  await context.pool.query('DELETE FROM upload_parts');
  await context.pool.query('DELETE FROM file_refs');
  await context.pool.query('DELETE FROM upload_sessions');
  await context.pool.query('DELETE FROM files');
  await context.pool.query('DELETE FROM jobs');
}

/** 家庭作用域写入端口（模拟 `JobHandlerContext.withFamilyTransaction`）。 */
function familyWritePort(): ThumbnailWritePort {
  return {
    run<T>(work: (tx: SqlExecutor & { readonly scope: FamilyScope }) => Promise<T>): Promise<T> {
      return context.uow.run(context.family.scope, { requestId: 'media-thumbnail-it' }, async (tx) =>
        work(tx),
      );
    },
  };
}

/** 读取文件行。 */
async function readFile(fileId: string): Promise<Record<string, unknown>> {
  const result = await context.pool.query('SELECT * FROM files WHERE id = $1', [fileId]);
  return result.rows[0] as Record<string, unknown>;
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

describe('缩略图派生（media.thumbnail）', () => {
  it('生成 1600w 展示图与 400w 缩略图并回写源文件 meta；重复执行幂等', async () => {
    const data = await makePng(2_000, 1_200);
    const { uploadId, sha256 } = await beginAndUpload(context, data);
    const completed = await context.upload.complete(context.family.scope, uploadId, sha256, 'req-thumb-1');

    const port = familyWritePort();
    const result = await context.thumbnail.process(completed.fileId, port);
    expect(result.skipped).toBe(false);

    const display = await readFile(result.displayFileId);
    const thumb = await readFile(result.thumbFileId);
    expect(display).toMatchObject({
      family_id: context.family.familyId,
      kind: 'item_photo_display',
      mime: 'image/webp',
      width: 1_600,
      height: 960,
      state: 'committed',
      source: 'worker',
    });
    expect(thumb).toMatchObject({ kind: 'item_photo_thumb', width: 400, height: 240 });
    expect(Number(thumb.size_bytes)).toBeLessThan(Number(display.size_bytes));

    const source = await readFile(completed.fileId);
    const meta = source.meta as { derivatives?: { status?: string; displayFileId?: string; thumbFileId?: string } };
    expect(meta.derivatives).toMatchObject({
      status: 'ready',
      displayFileId: result.displayFileId,
      thumbFileId: result.thumbFileId,
    });

    const again = await context.thumbnail.process(completed.fileId, port);
    expect(again.skipped).toBe(true);
    const count = await context.pool.query("SELECT count(*)::int AS count FROM files WHERE kind <> 'item_photo'");
    expect(count.rows[0]?.count).toBe(2);
  });
});

describe('媒体 GC（media.gc）', () => {
  it('清理过期会话/陈旧临时目录/无引用软删文件，保留有引用文件并删除孤儿对象', async () => {
    // 1) 有引用且软删的文件：对象必须保留。
    const referenced = await beginAndUpload(context, await makePng(120, 80));
    const referencedFile = await context.upload.complete(
      context.family.scope,
      referenced.uploadId,
      referenced.sha256,
      'req-gc-ref',
    );
    await context.pool.query(
      "UPDATE files SET state = 'deleted', deleted_at = now() - interval '8 days' WHERE id = $1",
      [referencedFile.fileId],
    );
    await context.pool.query(
      `INSERT INTO file_refs (file_id, owner_type, owner_id) VALUES ($1, 'item', $2)`,
      [referencedFile.fileId, randomUUID()],
    );

    // 2) 无引用且软删超过宽限期：对象应被物理回收。
    const purgeable = await beginAndUpload(context, await makePng(130, 90));
    const purgeableFile = await context.upload.complete(
      context.family.scope,
      purgeable.uploadId,
      purgeable.sha256,
      'req-gc-purge',
    );
    await context.pool.query(
      "UPDATE files SET state = 'deleted', deleted_at = now() - interval '8 days' WHERE id = $1",
      [purgeableFile.fileId],
    );
    const purgeableStorageKey = (await readFile(purgeableFile.fileId)).storage_key as string;

    // 3) 过期上传会话。
    const expired = await context.upload.createUpload(context.family.scope, {
      fileName: 'expired.png',
      mime: 'image/png',
      sizeBytes: 32,
      kind: 'item_photo',
    });
    await context.pool.query(
      "UPDATE upload_sessions SET expires_at = now() - interval '2 minutes' WHERE id = $1",
      [expired.uploadId],
    );

    // 4) 陈旧临时上传目录（超过 24h 保留期）。
    const staleUploadId = randomUUID();
    await context.store.writeUploadTemp(staleUploadId, asChunks(Buffer.from('stale')), 1024);
    const staleDir = join(context.storeRoot, 'tmp', 'uploads', staleUploadId);
    const oldDate = new Date(Date.now() - 48 * 60 * 60 * 1_000);
    await utimes(staleDir, oldDate, oldDate);

    // 5) 孤儿对象（无 files 行引用，且超过 24h 宽限期）。
    const orphan = await context.store.putBuffer(Buffer.from('orphan-content'));
    const orphanPath = join(context.storeRoot, orphan.storageKey);
    await utimes(orphanPath, oldDate, oldDate);

    const report = await context.gc.run('req-gc-1');
    expect(report.expiredSessions).toBeGreaterThanOrEqual(1);
    expect(report.cleanedTempDirs).toBeGreaterThanOrEqual(1);
    expect(report.purgedFiles).toBe(1);
    expect(report.deletedOrphanObjects).toBe(1);

    expect(await context.store.statObject(purgeableStorageKey)).toBeNull();
    expect(await context.store.statObject((await readFile(referencedFile.fileId)).storage_key as string)).not.toBeNull();
    expect(await context.store.statObject(orphan.storageKey)).toBeNull();

    const expiredRow = await context.pool.query('SELECT status FROM upload_sessions WHERE id = $1', [
      expired.uploadId,
    ]);
    expect(expiredRow.rows[0]).toMatchObject({ status: 'expired' });
  });
});
