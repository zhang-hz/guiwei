/**
 * 管理台 owner 文件引用生命周期清理集成测试（L2，真实数据库）。
 *
 * 覆盖 G-05：导入上传 `open` 过期置 expired、`completed` 未消费/历史 `consumed` 未释放的
 * `file_refs(owner_type='import_upload')` 释放并按需软删文件；导出产物 `ready` 过期释放
 * `file_refs(owner_type='export_job')` 并置 expired、长期 `processing` 置 failed；
 * 分批/重复执行幂等，未到期行不受影响。
 *
 * 由 `ops test --profile db` 收集（集成波全量执行）；本文件不连接开发/公网数据库。
 */
import { randomUUID } from 'node:crypto';

import type { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import type { SystemTx } from '../../src/db/uow.js';
import { createUnitOfWork } from '../../src/db/uow.js';
import {
  expireExportArchiveBatchInTransaction,
  expireImportUploadBatchInTransaction,
} from '../../src/modules/admin/owner-lifecycle.js';
import type { FamilyFixture } from '../support/database-fixture.js';
import {
  closeTestPool,
  createFamilyFixture,
  prepareMigratedDatabase,
} from '../support/database-fixture.js';

let pool: Pool;

/** 相对现在的小时偏移时刻。 */
function hoursFromNow(hours: number): Date {
  return new Date(Date.now() + hours * 60 * 60 * 1_000);
}

/** 在系统事务内执行回调。 */
async function runSystem<T>(work: (tx: SystemTx) => Promise<T>): Promise<T> {
  return createUnitOfWork({ pool }).runSystem({ requestId: 'owner-lifecycle-test' }, work);
}

/** 插入 committed 文件行。 */
async function insertFile(familyId: string): Promise<{ fileId: string; storageKey: string }> {
  const fileId = randomUUID();
  const storageKey = `objects/aa/bb/${randomUUID().replaceAll('-', '')}.bin`;
  await pool.query(
    `INSERT INTO files
       (id, family_id, storage_key, sha256, mime, original_name, size_bytes, kind, state, source, committed_at)
     VALUES ($1, $2, $3, $4, 'text/csv', '导入.csv', 128, 'import_csv', 'committed', 'api', now())`,
    [fileId, familyId, storageKey, Buffer.from(randomUUID().replaceAll('-', ''), 'hex')],
  );
  return { fileId, storageKey };
}

/** 插入导入上传会话。 */
async function insertImportUpload(input: {
  readonly familyId: string;
  readonly fileId: string;
  readonly status: 'open' | 'completed' | 'consumed' | 'aborted' | 'expired';
  readonly expiresAt: Date;
  readonly completedAt?: Date;
  readonly consumedAt?: Date;
}): Promise<string> {
  const uploadId = randomUUID();
  const completed = input.status !== 'open' && input.status !== 'aborted';
  await pool.query(
    `INSERT INTO admin_import_uploads
       (id, family_id, original_name, declared_size_bytes, size_bytes, sha256, file_id,
        status, expires_at, completed_at, consumed_at)
     VALUES ($1, $2, '导入.csv', 128, 128, $3, $4, $5, $6, $7, $8)`,
    [
      uploadId,
      input.familyId,
      completed ? Buffer.from('a'.repeat(64), 'hex') : null,
      completed ? input.fileId : null,
      input.status,
      input.expiresAt,
      input.completedAt ?? null,
      input.consumedAt ?? null,
    ],
  );
  return uploadId;
}

/** 登记 import_upload owner 引用。 */
async function insertImportRef(fileId: string, uploadId: string): Promise<void> {
  await pool.query(
    `INSERT INTO file_refs (file_id, owner_type, owner_id, owner_revision)
     VALUES ($1, 'import_upload', $2, NULL)`,
    [fileId, uploadId],
  );
}

/** 插入导出任务。 */
async function insertExportJob(input: {
  readonly familyId: string;
  readonly fileId: string | null;
  readonly status: 'queued' | 'processing' | 'ready' | 'failed' | 'expired';
  readonly createdAt: Date;
  readonly expiresAt: Date | null;
}): Promise<string> {
  const exportId = randomUUID();
  await pool.query(
    `INSERT INTO export_jobs
       (id, family_id, format, filters, status, progress, file_id, row_count, created_at, finished_at, expires_at)
     VALUES ($1, $2, 'csv', '{}'::jsonb, $3, 100, $4, 3, $5, $6, $7)`,
    [
      exportId,
      input.familyId,
      input.status,
      input.fileId,
      input.createdAt,
      input.status === 'ready' ? input.createdAt : null,
      input.expiresAt,
    ],
  );
  return exportId;
}

/** 登记 export_job owner 引用。 */
async function insertExportRef(fileId: string, exportId: string): Promise<void> {
  await pool.query(
    `INSERT INTO file_refs (file_id, owner_type, owner_id, owner_revision)
     VALUES ($1, 'export_job', $2, NULL)`,
    [fileId, exportId],
  );
}

/** 读取文件状态。 */
async function fileState(fileId: string): Promise<{ state: string; deleted_at: Date | null }> {
  const result = await pool.query<{ state: string; deleted_at: Date | null }>(
    'SELECT state, deleted_at FROM files WHERE id = $1',
    [fileId],
  );
  const row = result.rows[0];
  if (row === undefined) throw new Error(`文件不存在：${fileId}`);
  return row;
}

/** 统计 owner 引用数。 */
async function refCount(ownerType: 'import_upload' | 'export_job', ownerId: string): Promise<number> {
  const result = await pool.query<{ count: string }>(
    'SELECT count(*)::text AS count FROM file_refs WHERE owner_type = $1 AND owner_id = $2',
    [ownerType, ownerId],
  );
  return Number(result.rows[0]?.count ?? '0');
}

/** 读取上传会话状态。 */
async function uploadStatus(uploadId: string): Promise<string> {
  const result = await pool.query<{ status: string }>(
    'SELECT status FROM admin_import_uploads WHERE id = $1',
    [uploadId],
  );
  return result.rows[0]?.status ?? 'missing';
}

/** 读取导出任务状态。 */
async function exportStatus(exportId: string): Promise<string> {
  const result = await pool.query<{ status: string }>('SELECT status FROM export_jobs WHERE id = $1', [
    exportId,
  ]);
  return result.rows[0]?.status ?? 'missing';
}

let family: FamilyFixture;

beforeAll(async () => {
  pool = await prepareMigratedDatabase();
});

afterAll(async () => {
  await closeTestPool(pool);
});

beforeEach(async () => {
  family = await createFamilyFixture(pool);
});

describe('导入上传 owner 生命周期（admin-import）', () => {
  it('open 过期会话置 expired；未过期 open 保留', async () => {
    const expired = await insertImportUpload({
      familyId: family.familyId,
      fileId: randomUUID(),
      status: 'open',
      expiresAt: hoursFromNow(-3),
    });
    const fresh = await insertImportUpload({
      familyId: family.familyId,
      fileId: randomUUID(),
      status: 'open',
      expiresAt: hoursFromNow(1),
    });
    const result = await runSystem((tx) => expireImportUploadBatchInTransaction(tx, new Date(), 10));
    expect(result.expired).toBe(1);
    expect(await uploadStatus(expired)).toBe('expired');
    expect(await uploadStatus(fresh)).toBe('open');
  });

  it('completed 未消费超宽限：释放引用、软删文件并置 expired', async () => {
    const file = await insertFile(family.familyId);
    const uploadId = await insertImportUpload({
      familyId: family.familyId,
      fileId: file.fileId,
      status: 'completed',
      expiresAt: hoursFromNow(-30),
      completedAt: hoursFromNow(-28),
    });
    await insertImportRef(file.fileId, uploadId);

    const result = await runSystem((tx) => expireImportUploadBatchInTransaction(tx, new Date(), 10));
    expect(result).toMatchObject({ expired: 1, releasedRefs: 1, releasedFiles: 1, hasMore: false });
    expect(await uploadStatus(uploadId)).toBe('expired');
    expect(await refCount('import_upload', uploadId)).toBe(0);
    expect((await fileState(file.fileId)).state).toBe('deleted');
  });

  it('历史 consumed 未释放引用：释放引用并可重复执行（幂等）', async () => {
    const file = await insertFile(family.familyId);
    const uploadId = await insertImportUpload({
      familyId: family.familyId,
      fileId: file.fileId,
      status: 'consumed',
      expiresAt: hoursFromNow(-50),
      completedAt: hoursFromNow(-48),
      consumedAt: hoursFromNow(-47),
    });
    await insertImportRef(file.fileId, uploadId);

    const first = await runSystem((tx) => expireImportUploadBatchInTransaction(tx, new Date(), 10));
    expect(first).toMatchObject({ expired: 0, releasedRefs: 1, releasedFiles: 1 });
    expect(await uploadStatus(uploadId)).toBe('consumed');
    expect((await fileState(file.fileId)).state).toBe('deleted');

    const second = await runSystem((tx) => expireImportUploadBatchInTransaction(tx, new Date(), 10));
    expect(second).toMatchObject({ expired: 0, releasedRefs: 0, releasedFiles: 0, hasMore: false });
  });

  it('未超过宽限的 completed 会话保留（给正常预览/应用留窗口）', async () => {
    const file = await insertFile(family.familyId);
    const uploadId = await insertImportUpload({
      familyId: family.familyId,
      fileId: file.fileId,
      status: 'completed',
      expiresAt: hoursFromNow(-1),
      completedAt: hoursFromNow(-1),
    });
    await insertImportRef(file.fileId, uploadId);
    const result = await runSystem((tx) => expireImportUploadBatchInTransaction(tx, new Date(), 10));
    expect(result.releasedRefs).toBe(0);
    expect(await uploadStatus(uploadId)).toBe('completed');
    expect((await fileState(file.fileId)).state).toBe('committed');
  });

  it('分批：单批上限命中时 hasMore=true，循环后可清空', async () => {
    for (let index = 0; index < 3; index += 1) {
      await insertImportUpload({
        familyId: family.familyId,
        fileId: randomUUID(),
        status: 'open',
        expiresAt: hoursFromNow(-3),
      });
    }
    const first = await runSystem((tx) => expireImportUploadBatchInTransaction(tx, new Date(), 2));
    expect(first).toMatchObject({ expired: 2, hasMore: true });
    const second = await runSystem((tx) => expireImportUploadBatchInTransaction(tx, new Date(), 2));
    expect(second).toMatchObject({ expired: 1, hasMore: false });
  });
});

describe('导出产物 owner 生命周期（export-retention）', () => {
  it('ready 过期超宽限：释放引用、软删文件并置 expired；未过期/未到宽限保留', async () => {
    const expiredFile = await insertFile(family.familyId);
    const expiredExport = await insertExportJob({
      familyId: family.familyId,
      fileId: expiredFile.fileId,
      status: 'ready',
      createdAt: hoursFromNow(-24 * 9),
      expiresAt: hoursFromNow(-24 * 2),
    });
    await insertExportRef(expiredFile.fileId, expiredExport);

    const freshFile = await insertFile(family.familyId);
    const freshExport = await insertExportJob({
      familyId: family.familyId,
      fileId: freshFile.fileId,
      status: 'ready',
      createdAt: hoursFromNow(-24 * 2),
      expiresAt: hoursFromNow(24 * 5),
    });
    await insertExportRef(freshFile.fileId, freshExport);

    const result = await runSystem((tx) => expireExportArchiveBatchInTransaction(tx, new Date(), 10));
    expect(result).toMatchObject({ expired: 1, releasedRefs: 1, releasedFiles: 1, hasMore: false });
    expect(await exportStatus(expiredExport)).toBe('expired');
    expect(await refCount('export_job', expiredExport)).toBe(0);
    expect((await fileState(expiredFile.fileId)).state).toBe('deleted');
    // 未到期导出保留引用与文件（下载窗口不受影响）。
    expect(await exportStatus(freshExport)).toBe('ready');
    expect(await refCount('export_job', freshExport)).toBe(1);
    expect((await fileState(freshFile.fileId)).state).toBe('committed');
  });

  it('长期 processing 置 failed（可观测终态）；新 processing 保留', async () => {
    const stale = await insertExportJob({
      familyId: family.familyId,
      fileId: null,
      status: 'processing',
      createdAt: hoursFromNow(-48),
      expiresAt: null,
    });
    const fresh = await insertExportJob({
      familyId: family.familyId,
      fileId: null,
      status: 'processing',
      createdAt: hoursFromNow(-1),
      expiresAt: null,
    });
    const result = await runSystem((tx) => expireExportArchiveBatchInTransaction(tx, new Date(), 10));
    expect(result.staleFailed).toBe(1);
    expect(await exportStatus(stale)).toBe('failed');
    expect(await exportStatus(fresh)).toBe('processing');
  });

  it('导出历史行 30 天保留：终态无引用行到期删除，未到期/仍有引用保留', async () => {
    const oldFile = await insertFile(family.familyId);
    const oldExpired = await insertExportJob({
      familyId: family.familyId,
      fileId: oldFile.fileId,
      status: 'ready',
      createdAt: hoursFromNow(-24 * 45),
      expiresAt: hoursFromNow(-24 * 40),
    });
    // ready 过期超宽限：本轮释放引用并置 expired，同时因到期超过 30 天保留期被删除。
    await insertExportRef(oldFile.fileId, oldExpired);
    const oldFailed = await insertExportJob({
      familyId: family.familyId,
      fileId: null,
      status: 'failed',
      createdAt: hoursFromNow(-24 * 45),
      expiresAt: null,
    });
    const recentExpired = await insertExportJob({
      familyId: family.familyId,
      fileId: null,
      status: 'failed',
      createdAt: hoursFromNow(-24 * 5),
      expiresAt: null,
    });

    const result = await runSystem((tx) => expireExportArchiveBatchInTransaction(tx, new Date(), 10));
    expect(result).toMatchObject({ expired: 1, releasedRefs: 1, releasedFiles: 1, pruned: 2 });
    expect(await exportStatus(oldExpired)).toBe('missing');
    expect(await exportStatus(oldFailed)).toBe('missing');
    expect(await exportStatus(recentExpired)).toBe('failed');
  });

  it('重复执行幂等：已释放后不再命中', async () => {
    const file = await insertFile(family.familyId);
    const exportId = await insertExportJob({
      familyId: family.familyId,
      fileId: file.fileId,
      status: 'ready',
      createdAt: hoursFromNow(-24 * 9),
      expiresAt: hoursFromNow(-24 * 2),
    });
    await insertExportRef(file.fileId, exportId);
    await runSystem((tx) => expireExportArchiveBatchInTransaction(tx, new Date(), 10));
    const second = await runSystem((tx) => expireExportArchiveBatchInTransaction(tx, new Date(), 10));
    expect(second).toMatchObject({ expired: 0, releasedRefs: 0, releasedFiles: 0, hasMore: false });
  });
});
