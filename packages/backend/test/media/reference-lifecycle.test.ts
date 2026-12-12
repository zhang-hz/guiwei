/**
 * 媒体引用生命周期测试：解引用后立即不可见、有引用仍可见、恢复不误删、GC 字节回收、
 * 并发 attach/release、reconcileReferences 兜底与非终态 Run 资产保护。
 */
import { randomUUID } from 'node:crypto';

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import {
  beginAndUpload,
  createMediaTestContext,
  makePng,
  type MediaTestContext,
} from './support.js';
import type { FileOwnerType } from '../../src/modules/media/types.js';

let context: MediaTestContext;

/** 家庭事务执行一次引用操作。 */
async function withTx<T>(work: (tx: Parameters<Parameters<MediaTestContext['uow']['run']>[2]>[0]) => Promise<T>): Promise<T> {
  return context.uow.run(context.family.scope, { requestId: 'media-ref-it' }, (tx) => work(tx));
}

/** 登记引用。 */
async function attach(fileId: string, ownerType: FileOwnerType, ownerId: string): Promise<void> {
  await withTx(async (tx) => context.access.attachRef(tx, fileId, ownerType, ownerId));
}

/** 解除引用并返回是否软删。 */
async function release(fileId: string, ownerType: FileOwnerType, ownerId: string): Promise<boolean> {
  return withTx(async (tx) => context.access.releaseRef(tx, fileId, ownerType, ownerId));
}

/** 上传并完成一个文件。 */
async function uploadFile(): Promise<string> {
  const data = await makePng(60 + Math.floor(Math.random() * 20), 40);
  const { uploadId, sha256 } = await beginAndUpload(context, data);
  const completed = await context.upload.complete(context.family.scope, uploadId, sha256, 'media-ref-complete');
  return completed.fileId;
}

/** 断言文件对家庭不可见。 */
async function expectHidden(fileId: string): Promise<void> {
  await expect(context.access.openContent(context.family.scope, fileId)).rejects.toMatchObject({
    code: 'NOT_FOUND',
  });
}

/** 断言文件可访问。 */
async function expectVisible(fileId: string): Promise<void> {
  const handle = await context.access.openContent(context.family.scope, fileId);
  expect(handle.file.state).toBe('committed');
}

beforeAll(async () => {
  context = await createMediaTestContext();
});

beforeEach(async () => {
  await context.pool.query('DELETE FROM audit_logs');
  await context.pool.query('DELETE FROM file_refs');
  await context.pool.query('DELETE FROM upload_sessions');
  await context.pool.query('DELETE FROM files');
  await context.pool.query('DELETE FROM runs');
  await context.pool.query('DELETE FROM jobs');
});

afterAll(async () => {
  await context.close();
});

describe('媒体引用生命周期', () => {
  it('唯一引用解除后立即 404（软删），字节仍在；重新引用可恢复', async () => {
    const fileId = await uploadFile();
    const itemId = randomUUID();
    await attach(fileId, 'item', itemId);
    await expectVisible(fileId);

    const softDeleted = await release(fileId, 'item', itemId);
    expect(softDeleted).toBe(true);
    await expectHidden(fileId);
    const row = await context.pool.query('SELECT state, deleted_at, storage_key FROM files WHERE id = $1', [fileId]);
    expect(row.rows[0]).toMatchObject({ state: 'deleted' });
    expect(row.rows[0]?.deleted_at).not.toBeNull();
    // 物理对象仍在（GC 宽限回收）。
    expect(await context.store.statObject(row.rows[0]?.storage_key as string)).not.toBeNull();

    // 恢复场景：重新登记引用时把软删文件恢复为 committed。
    await attach(fileId, 'item_photo', randomUUID());
    await expectVisible(fileId);
  });

  it('仍有其他 owner 引用时解除一个引用不软删（仍 200）', async () => {
    const fileId = await uploadFile();
    const itemId = randomUUID();
    const cabinetId = randomUUID();
    await attach(fileId, 'item', itemId);
    await attach(fileId, 'cabinet', cabinetId);
    expect(await release(fileId, 'item', itemId)).toBe(false);
    await expectVisible(fileId);
    expect(await release(fileId, 'cabinet', cabinetId)).toBe(true);
    await expectHidden(fileId);
  });

  it('并发 attach/release：最终无引用时不可见，有引用时可见', async () => {
    const fileId = await uploadFile();
    const first = randomUUID();
    const second = randomUUID();
    await Promise.all([attach(fileId, 'item', first), attach(fileId, 'item_photo', second)]);
    await expectVisible(fileId);
    const results = await Promise.all([
      release(fileId, 'item', first),
      release(fileId, 'item_photo', second),
    ]);
    expect(results.filter(Boolean)).toHaveLength(1);
    await expectHidden(fileId);
  });

  it('GC 回收无引用软删文件的字节（宽限期后）', async () => {
    const fileId = await uploadFile();
    const itemId = randomUUID();
    await attach(fileId, 'item', itemId);
    await release(fileId, 'item', itemId);
    const row = await context.pool.query('SELECT storage_key FROM files WHERE id = $1', [fileId]);
    const storageKey = row.rows[0]?.storage_key as string;
    await context.pool.query("UPDATE files SET deleted_at = now() - interval '8 days' WHERE id = $1", [fileId]);
    const report = await context.gc.run('media-ref-gc');
    expect(report.purgedFiles).toBe(1);
    expect(await context.store.statObject(storageKey)).toBeNull();
  });

  /** 执行一次引用对账（宽限期 0：所有 committed 无引用文件都进入候选）。 */
  async function reconcile(): Promise<{ deleted: number; protectedRunAssets: number }> {
    return context.uow.runSystem({ requestId: 'media-ref-reconcile' }, async (tx) =>
      context.access.reconcileReferences(tx as never, 0),
    );
  }

  /** 插入一条生产 Run（媒体对账按 Run 归属保护资产）。 */
  async function insertRun(
    status: 'queued' | 'running' | 'waiting_human' | 'done' | 'failed' | 'canceled',
    checkpoint: Record<string, unknown> | null = null,
  ): Promise<string> {
    const runId = randomUUID();
    await context.pool.query(
      `INSERT INTO runs (id, family_id, kind, profile, status, input, checkpoint)
       VALUES ($1, $2, 'production', 'model.author', $3, '{}'::jsonb, $4::jsonb)`,
      [runId, context.family.familyId, status, checkpoint === null ? null : JSON.stringify(checkpoint)],
    );
    return runId;
  }

  it('reconcileReferences 兜底：无引用 committed 文件超宽限期被软删', async () => {
    const fileId = await uploadFile();
    const result = await reconcile();
    expect(result).toEqual({ deleted: 1, protectedRunAssets: 0 });
    await expectHidden(fileId);
  });

  it('reconcileReferences 保护非终态 Run 的媒体资产（files.meta.runId）', async () => {
    const fileId = await uploadFile();
    const runId = await insertRun('waiting_human');
    await context.pool.query(
      "UPDATE files SET meta = jsonb_build_object('runId', $2::text) WHERE id = $1",
      [fileId, runId],
    );
    const result = await reconcile();
    expect(result).toEqual({ deleted: 0, protectedRunAssets: 1 });
    // 保护后内容仍可访问：待确认/待修改 Run 的五视图不能被 24h 对账误删。
    await expectVisible(fileId);
  });

  it('reconcileReferences 保护检查点五视图引用（即使 files.meta 没有 runId）', async () => {
    const fileId = await uploadFile();
    await context.pool.query("UPDATE files SET meta = '{}'::jsonb WHERE id = $1", [fileId]);
    await insertRun('waiting_human', {
      imageIdentity: { images: [{ view: 'hero', fileId }] },
    });
    const result = await reconcile();
    expect(result).toEqual({ deleted: 0, protectedRunAssets: 1 });
    await expectVisible(fileId);
  });

  it('Run 终态后不再保护：done 的 Run 资产按无引用软删', async () => {
    const fileId = await uploadFile();
    const runId = await insertRun('done');
    await context.pool.query(
      "UPDATE files SET meta = jsonb_build_object('runId', $2::text) WHERE id = $1",
      [fileId, runId],
    );
    const result = await reconcile();
    expect(result).toEqual({ deleted: 1, protectedRunAssets: 0 });
    await expectHidden(fileId);
  });
});
