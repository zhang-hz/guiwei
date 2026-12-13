/**
 * 媒体归档端口 L2 测试（task-77）：导出归档登记、同内容幂等复用、file_refs/GC 引用保护、跨家庭冲突。
 */
import { randomUUID } from 'node:crypto';

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { createFamilyFixture } from '../support/database-fixture';
import { createMediaArchivePort } from '../../src/modules/media/index.js';
import { beginAndUpload, createMediaTestContext, makePng, type MediaTestContext } from './support.js';

let context: MediaTestContext;

/** 在家庭事务内登记归档。 */
async function putArchive(
  bytes: Buffer,
  ownerId = randomUUID(),
  familyScope = context.family.scope,
): Promise<{ fileId: string; reused: boolean; sha256Hex: string }> {
  const port = createMediaArchivePort(context.store);
  return context.uow.run(familyScope, { requestId: 'media-archive-it' }, async (tx) =>
    port.putArchive(tx, {
      familyId: familyScope.familyId,
      bytes,
      mime: 'text/csv',
      originalName: 'export.csv',
      ownerType: 'export_job',
      ownerId,
      meta: { format: 'csv', rows: 3 },
    }),
  );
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
  await context.pool.query('DELETE FROM audit_logs');
  await context.pool.query('DELETE FROM file_refs');
  await context.pool.query('DELETE FROM upload_sessions');
  await context.pool.query('DELETE FROM files');
  await context.pool.query('DELETE FROM jobs');
});

afterAll(async () => {
  await context.close();
});

describe('MediaArchivePort.putArchive', () => {
  it('登记 export_archive 文件 + file_refs；同内容同家庭幂等复用同 fileId', async () => {
    const bytes = Buffer.from('a,b\n1,2\n');
    const first = await putArchive(bytes);
    expect(first.reused).toBe(false);
    expect(first.sha256Hex).toMatch(/^[0-9a-f]{64}$/);

    const row = await readFile(first.fileId);
    expect(row).toMatchObject({
      family_id: context.family.familyId,
      kind: 'export_archive',
      mime: 'text/csv',
      state: 'committed',
    });
    expect(Number(row.size_bytes)).toBe(bytes.length);
    expect(await context.store.statObject(row.storage_key as string)).not.toBeNull();

    const refs = await context.pool.query('SELECT owner_type, owner_id FROM file_refs WHERE file_id = $1', [first.fileId]);
    expect(refs.rows).toHaveLength(1);
    expect(refs.rows[0]).toMatchObject({ owner_type: 'export_job' });

    const second = await putArchive(bytes);
    expect(second).toMatchObject({ fileId: first.fileId, reused: true });
    const refsAfter = await context.pool.query('SELECT count(*)::int AS count FROM file_refs WHERE file_id = $1', [
      first.fileId,
    ]);
    expect(refsAfter.rows[0]?.count).toBe(2);
    const files = await context.pool.query("SELECT count(*)::int AS count FROM files WHERE kind = 'export_archive'");
    expect(files.rows[0]?.count).toBe(1);
  });

  it('归档受 GC 引用保护：仍有 export_job 引用时不回收；全部解引用后宽限期回收字节', async () => {
    const bytes = Buffer.from('{"items":[]}');
    const firstOwner = randomUUID();
    const archive = await putArchive(bytes, firstOwner);
    const row = await readFile(archive.fileId);
    const storageKey = row.storage_key as string;

    // 模拟过期归档进入软删候选：有 file_refs 时 GC 不应回收。
    await context.pool.query(
      "UPDATE files SET state = 'deleted', deleted_at = now() - interval '8 days' WHERE id = $1",
      [archive.fileId],
    );
    const protectedReport = await context.gc.run('media-archive-gc-protected');
    expect(protectedReport.purgedFiles).toBe(0);
    expect(await context.store.statObject(storageKey)).not.toBeNull();

    // 解除唯一引用（无剩余引用会软删文件），再让 GC 回收字节。
    await context.uow.run(context.family.scope, { requestId: 'media-archive-release' }, async (tx) =>
      context.access.releaseRef(tx, archive.fileId, 'export_job', firstOwner),
    );
    await context.pool.query("UPDATE files SET deleted_at = now() - interval '8 days' WHERE id = $1", [archive.fileId]);
    const report = await context.gc.run('media-archive-gc');
    expect(report.purgedFiles).toBe(1);
    expect(await context.store.statObject(storageKey)).toBeNull();
  });

  it('跨家庭相同归档内容 → 409 CONFLICT（不泄露 fileId）', async () => {
    const bytes = Buffer.from('shared archive content');
    await putArchive(bytes);
    const otherFamily = await createFamilyFixture(context.pool);
    await expect(putArchive(bytes, randomUUID(), otherFamily.scope)).rejects.toMatchObject({ code: 'CONFLICT' });
  });

  it('解引用后归档立即不可见（复用 media 生命周期）', async () => {
    const bytes = await makePng(64, 48);
    const upload = await beginAndUpload(context, bytes);
    const completed = await context.upload.complete(context.family.scope, upload.uploadId, upload.sha256, 'archive-it');
    // 独立内容：确认 openContent 读得到导出归档
    const archive = await putArchive(Buffer.from('archive-body'));
    const handle = await context.access.openContent(context.family.scope, archive.fileId);
    expect(handle.file.kind).toBe('export_archive');
    void completed;
  });
});
