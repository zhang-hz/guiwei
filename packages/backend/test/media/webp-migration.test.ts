/**
 * 历史展示图片 WebP 迁移集成测试（真实 PostgreSQL + 本地 MediaStore + 真实 sharp）。
 *
 * 覆盖：dry-run 分类、展示引用（item_photos/file_refs/房间封面）迁移、旧文件保留与旧链接可读、
 * 数据库旧→新映射与审计、已合规 WebP 与条码/参考图/无引用排除、失败重试、跨家庭摘要冲突
 * 退避、迁移后引用对账不误删旧文件、逐文件派生图保护。
 */
import { randomUUID } from 'node:crypto';

import sharp from 'sharp';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { createFamilyFixture } from '../support/database-fixture.js';
import {
  createMediaTestContext,
  type MediaTestContext,
} from './support.js';
import { createMediaWebpMigrationService } from '../../src/modules/media/webp-migration-service.js';

/** 全局上下文。 */
let context: MediaTestContext;

/** 迁移任务捕获。 */
let migrationJobs: Array<{ fileId: string; familyId: string }>;

/** 待测服务。 */
let migration: ReturnType<typeof createMediaWebpMigrationService>;

beforeAll(async () => {
  context = await createMediaTestContext();
});

beforeEach(async () => {
  await context.pool.query('DELETE FROM audit_logs');
  await context.pool.query('DELETE FROM item_photos');
  await context.pool.query('DELETE FROM items');
  await context.pool.query('DELETE FROM rooms');
  await context.pool.query('DELETE FROM file_refs');
  await context.pool.query('DELETE FROM media_file_migrations');
  await context.pool.query('DELETE FROM upload_sessions');
  await context.pool.query('DELETE FROM files');
  await context.pool.query('DELETE FROM jobs');
  await context.pool.query('DELETE FROM runs');
  migrationJobs = [];
  migration = createMediaWebpMigrationService({
    uow: context.uow,
    store: context.store,
    codec: context.codec,
    jobs: {
      async enqueueThumbnail(_tx, input) {
        migrationJobs.push({ fileId: input.fileId, familyId: input.familyId });
        return `job_${input.fileId}`;
      },
    },
  });
});

afterAll(async () => {
  await context.close();
});

/** 生成带噪点的 JPEG/PNG（保证不同 WebP effort 产生不同字节）。 */
async function legacyImage(
  format: 'jpeg' | 'png' | 'webp',
  width = 320,
  height = 200,
): Promise<Buffer> {
  const raw = Buffer.alloc(width * height * 3);
  for (let index = 0; index < raw.length; index += 1) {
    raw[index] = (index * 37 + (index >> 3) * 11) % 256;
  }
  const image = sharp(raw, { raw: { width, height, channels: 3 } });
  if (format === 'jpeg') return image.jpeg({ quality: 90 }).toBuffer();
  if (format === 'png') return image.png().toBuffer();
  return image.webp({ quality: 90 }).toBuffer();
}

/** 直接插入一条历史文件行（模拟新上传规范化上线前的原图）。 */
async function insertLegacyFile(input: {
  readonly bytes: Buffer;
  readonly mime: string;
  readonly kind: string;
  readonly width: number;
  readonly height: number;
  readonly familyId?: string;
  readonly source?: string | null;
  readonly originalName?: string | null;
  readonly meta?: Record<string, unknown>;
}): Promise<{ id: string; storageKey: string; sha256Hex: string }> {
  const stored = await context.store.putBuffer(input.bytes);
  const id = randomUUID();
  await context.pool.query(
    `INSERT INTO files
       (id, family_id, storage_key, sha256, mime, original_name, size_bytes, kind, state,
        source, width, height, meta, committed_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'committed', $9, $10, $11, $12::jsonb, now())`,
    [
      id,
      input.familyId ?? context.family.familyId,
      stored.storageKey,
      Buffer.from(stored.sha256Hex, 'hex'),
      input.mime,
      input.originalName ?? null,
      input.bytes.length,
      input.kind,
      input.source ?? 'upload',
      input.width,
      input.height,
      JSON.stringify(input.meta ?? {}),
    ],
  );
  return { id, storageKey: stored.storageKey, sha256Hex: stored.sha256Hex };
}

/** 创建带封面的房间。 */
async function createRoomWithCover(fileId: string): Promise<string> {
  const roomId = randomUUID();
  await context.pool.query(
    `INSERT INTO rooms (id, family_id, name, cover_file_id) VALUES ($1, $2, '历史房间', $3)`,
    [roomId, context.family.familyId, fileId],
  );
  return roomId;
}

/** 创建带照片与 item file_ref 的物品。 */
async function createItemWithPhoto(fileId: string): Promise<{ itemId: string; photoId: string }> {
  const itemId = randomUUID();
  const photoId = randomUUID();
  await context.pool.query(
    `INSERT INTO items (id, family_id, name) VALUES ($1, $2, '历史物品')`,
    [itemId, context.family.familyId],
  );
  await context.pool.query(
    `INSERT INTO item_photos (id, family_id, item_id, file_id, sort_order) VALUES ($1, $2, $3, $4, 0)`,
    [photoId, context.family.familyId, itemId, fileId],
  );
  await context.pool.query(
    `INSERT INTO file_refs (file_id, owner_type, owner_id) VALUES ($1, 'item', $2)`,
    [fileId, itemId],
  );
  return { itemId, photoId };
}

/** 读取迁移记录。 */
async function migrationRecord(oldFileId: string): Promise<Record<string, unknown> | null> {
  const result = await context.pool.query('SELECT * FROM media_file_migrations WHERE old_file_id = $1', [
    oldFileId,
  ]);
  return (result.rows[0] as Record<string, unknown> | undefined) ?? null;
}

describe('MediaWebpMigrationService dry-run 与展示引用迁移', () => {
  it('房间封面：dry-run 计数、apply 生成新文件并迁移引用、旧文件保留且映射/审计可核验', async () => {
    const bytes = await legacyImage('jpeg', 400, 300);
    const oldFile = await insertLegacyFile({
      bytes,
      mime: 'image/jpeg',
      kind: 'room_cover',
      width: 400,
      height: 300,
      originalName: 'IMG_0001.jpeg',
    });
    const roomId = await createRoomWithCover(oldFile.id);

    const plan = await migration.plan('test-plan');
    expect(plan).toMatchObject({ total: 1, pending: 1, applied: 0, failed: 0 });
    expect(plan.byKind['room_cover']).toBe(1);
    // dry-run 只读：尚未写迁移记录。
    expect(await migrationRecord(oldFile.id)).toBeNull();

    const result = await migration.applyBatch({
      limit: 10,
      runStartedAt: new Date(),
      requestId: 'test-apply',
    });
    expect(result).toMatchObject({ processed: 1, applied: 1, failed: 0 });
    const record = await migrationRecord(oldFile.id);
    expect(record).toMatchObject({
      status: 'applied',
      old_mime: 'image/jpeg',
      old_file_id: oldFile.id,
    });
    const newFileId = record?.new_file_id as string;
    expect(newFileId).toBeTruthy();
    expect(newFileId).not.toBe(oldFile.id);

    const newFile = await context.pool.query(
      'SELECT family_id, mime, kind, source, width, height, state FROM files WHERE id = $1',
      [newFileId],
    );
    expect(newFile.rows[0]).toMatchObject({
      family_id: context.family.familyId,
      mime: 'image/webp',
      kind: 'room_cover',
      source: 'media_webp_migration',
      width: 400,
      height: 300,
      state: 'committed',
    });
    const room = await context.pool.query('SELECT cover_file_id, version FROM rooms WHERE id = $1', [roomId]);
    expect(room.rows[0]).toMatchObject({ cover_file_id: newFileId, version: 2 });

    // 旧文件未删除、旧/新 URL 都可读。
    const oldRow = await context.pool.query('SELECT state, deleted_at, storage_key FROM files WHERE id = $1', [
      oldFile.id,
    ]);
    expect(oldRow.rows[0]).toMatchObject({ state: 'committed', deleted_at: null });
    await expect(context.access.openContent(context.family.scope, oldFile.id)).resolves.toBeDefined();
    await expect(context.access.openContent(context.family.scope, newFileId)).resolves.toBeDefined();

    // 逐文件审计与新文件缩略图任务。
    const audit = await context.pool.query(
      "SELECT action, entity_id FROM audit_logs WHERE action = 'media.webp.migrate'",
    );
    expect(audit.rows).toEqual([{ action: 'media.webp.migrate', entity_id: oldFile.id }]);
    expect(migrationJobs).toEqual([{ fileId: newFileId, familyId: context.family.familyId }]);

    // 重跑幂等：不再处理、不新增文件。
    const again = await migration.applyBatch({
      limit: 10,
      runStartedAt: new Date(Date.now() + 1_000),
      requestId: 'test-apply-again',
    });
    expect(again).toMatchObject({ processed: 0, applied: 0, failed: 0 });
    const count = await context.pool.query('SELECT count(*)::int AS count FROM files');
    expect(count.rows[0]?.count).toBe(2);
    const finalPlan = await migration.plan('test-plan-2');
    // 新文件也是已提交的展示类 WebP，但已是合规 WebP，不再进入迁移候选。
    expect(finalPlan).toMatchObject({
      total: 2,
      applied: 1,
      pending: 0,
      failed: 0,
      excludedCompliant: 1,
    });
  });

  it('物品照片与 file_refs：引用迁到新文件；对账不会软删迁移旧文件与派生图', async () => {
    const bytes = await legacyImage('png', 300, 200);
    const oldFile = await insertLegacyFile({
      bytes,
      mime: 'image/png',
      kind: 'item_photo',
      width: 300,
      height: 200,
      originalName: 'photo.png',
    });
    const item = await createItemWithPhoto(oldFile.id);

    // 旧文件自己的派生图（display）与源文件 meta 指针；迁移不得删除。
    const derivativeBytes = await legacyImage('webp', 300, 200);
    const derivative = await insertLegacyFile({
      bytes: derivativeBytes,
      mime: 'image/webp',
      kind: 'item_photo_display',
      width: 300,
      height: 200,
      originalName: null,
      meta: { sourceFileId: oldFile.id, variant: 'display' },
    });
    await context.pool.query(
      `UPDATE files SET meta = jsonb_build_object('derivatives', jsonb_build_object('status','ready','displayFileId',$2::text,'thumbFileId',NULL)) WHERE id = $1`,
      [oldFile.id, derivative.id],
    );

    const result = await migration.applyBatch({
      limit: 10,
      runStartedAt: new Date(),
      requestId: 'test-item',
    });
    expect(result).toMatchObject({ applied: 1, failed: 0 });
    const record = await migrationRecord(oldFile.id);
    const newFileId = record?.new_file_id as string;
    expect(newFileId).toBeTruthy();

    const photo = await context.pool.query('SELECT file_id FROM item_photos WHERE id = $1', [item.photoId]);
    expect(photo.rows[0]).toMatchObject({ file_id: newFileId });
    const refs = await context.pool.query(
      "SELECT file_id FROM file_refs WHERE owner_type = 'item' AND owner_id = $1",
      [item.itemId],
    );
    expect(refs.rows).toEqual([{ file_id: newFileId }]);

    // 对账：旧文件由 applied 映射保护；新文件由 item_photos/file_refs 保护；旧派生图由源文件保护。
    const reconciled = await context.uow.runSystem({ requestId: 'test-reconcile' }, async (tx) =>
      context.access.reconcileReferences(tx as never, 0),
    );
    expect(reconciled.deleted).toBe(0);
    const rows = await context.pool.query('SELECT id, state FROM files WHERE id = ANY($1::uuid[])', [
      [oldFile.id, newFileId, derivative.id],
    ]);
    expect(rows.rows).toHaveLength(3);
    for (const row of rows.rows) {
      expect(row.state).toBe('committed');
    }
  });
});

describe('历史迁移排除与异常口径', () => {
  it('条码导入图（历史固定文件名或来源标记）不转换', async () => {
    const legacyBarcode = await insertLegacyFile({
      bytes: await legacyImage('jpeg', 200, 100),
      mime: 'image/jpeg',
      kind: 'item_photo',
      width: 200,
      height: 100,
      originalName: 'product-image.jpg',
    });
    const markedBarcode = await insertLegacyFile({
      bytes: await legacyImage('png', 180, 90),
      mime: 'image/png',
      kind: 'item_photo',
      width: 180,
      height: 90,
      originalName: 'photo.png',
      source: 'catalog_barcode',
      meta: { barcodeSource: true },
    });
    await createItemWithPhoto(legacyBarcode.id);
    await createItemWithPhoto(markedBarcode.id);

    const plan = await migration.plan('test-barcode');
    expect(plan).toMatchObject({ total: 2, pending: 0, excludedBarcode: 2 });
    const result = await migration.applyBatch({
      limit: 10,
      runStartedAt: new Date(),
      requestId: 'test-barcode-apply',
    });
    expect(result).toMatchObject({ processed: 0, applied: 0 });
    expect(await migrationRecord(legacyBarcode.id)).toBeNull();
    const rows = await context.pool.query(
      'SELECT id, mime FROM files WHERE id = ANY($1::uuid[]) ORDER BY id',
      [[legacyBarcode.id, markedBarcode.id]],
    );
    expect(rows.rows).toHaveLength(2);
    expect(rows.rows.map((row) => row.mime).sort()).toEqual(['image/jpeg', 'image/png']);
  });

  it('历史 reference_source 不进入候选；已合规 WebP 与无引用原图不转换', async () => {
    await insertLegacyFile({
      bytes: await legacyImage('jpeg', 100, 100),
      mime: 'image/jpeg',
      kind: 'reference_source',
      width: 100,
      height: 100,
    });
    const compliant = await insertLegacyFile({
      bytes: await legacyImage('webp', 320, 200),
      mime: 'image/webp',
      kind: 'item_photo',
      width: 320,
      height: 200,
    });
    await createItemWithPhoto(compliant.id);
    const unreferenced = await insertLegacyFile({
      bytes: await legacyImage('jpeg', 120, 90),
      mime: 'image/jpeg',
      kind: 'item_photo',
      width: 120,
      height: 90,
    });

    const plan = await migration.plan('test-exclusions');
    expect(plan).toMatchObject({
      total: 2,
      pending: 0,
      excludedCompliant: 1,
      excludedNoReference: 1,
    });
    const result = await migration.applyBatch({
      limit: 10,
      runStartedAt: new Date(),
      requestId: 'test-exclusions-apply',
    });
    expect(result).toMatchObject({ processed: 0, applied: 0 });
    expect(await migrationRecord(compliant.id)).toBeNull();
    expect(await migrationRecord(unreferenced.id)).toBeNull();
  });

  it('失败记录可重试：旧文件字节缺失时保留旧引用，恢复字节后同一映射表条目更新为 applied', async () => {
    const bytes = await legacyImage('jpeg', 260, 160);
    const oldFile = await insertLegacyFile({
      bytes,
      mime: 'image/jpeg',
      kind: 'room_cover',
      width: 260,
      height: 160,
    });
    const roomId = await createRoomWithCover(oldFile.id);
    await context.store.deleteObject(oldFile.storageKey);

    const first = await migration.applyBatch({
      limit: 10,
      runStartedAt: new Date(),
      requestId: 'test-fail',
    });
    expect(first).toMatchObject({ processed: 1, applied: 0, failed: 1 });
    const failed = await migrationRecord(oldFile.id);
    expect(failed).toMatchObject({ status: 'failed', reason: 'missing_storage_object', new_file_id: null });
    expect((await context.pool.query('SELECT cover_file_id FROM rooms WHERE id = $1', [roomId])).rows[0]).toMatchObject({
      cover_file_id: oldFile.id,
    });

    // 恢复旧文件字节（同一内容寻址键）后重试；失败记录可在下一轮重试。
    await context.store.putBuffer(bytes);
    const second = await migration.applyBatch({
      limit: 10,
      runStartedAt: new Date(Date.now() + 1_000),
      requestId: 'test-retry',
    });
    expect(second).toMatchObject({ processed: 1, applied: 1, failed: 0 });
    const applied = await migrationRecord(oldFile.id);
    expect(applied).toMatchObject({ status: 'applied', reason: null, attempts: 2 });
    const room = await context.pool.query('SELECT cover_file_id FROM rooms WHERE id = $1', [roomId]);
    expect(room.rows[0]?.cover_file_id).toBe(applied?.new_file_id);
  });

  it('跨家庭新 WebP 摘要冲突时换 effort 生成独立文件，绝不复用其他家庭文件行', async () => {
    const otherFamily = await createFamilyFixture(context.pool);
    const bytes = await legacyImage('jpeg', 420, 260);
    const oldFile = await insertLegacyFile({
      bytes,
      mime: 'image/jpeg',
      kind: 'room_cover',
      width: 420,
      height: 260,
    });
    const roomId = await createRoomWithCover(oldFile.id);

    // 默认 effort 的规范化结果先落在另一个家庭，模拟跨家庭同内容冲突。
    const defaultNormalized = await context.codec.normalizeUpload(bytes, 'image/jpeg');
    const otherStored = await context.store.putBuffer(defaultNormalized.data);
    const otherFileId = randomUUID();
    await context.pool.query(
      `INSERT INTO files
         (id, family_id, storage_key, sha256, mime, original_name, size_bytes, kind, state,
          source, width, height, meta, committed_at)
       VALUES ($1, $2, $3, $4, 'image/webp', 'other.webp', $5, 'item_photo', 'committed',
               'upload', $6, $7, '{}'::jsonb, now())`,
      [
        otherFileId,
        otherFamily.familyId,
        otherStored.storageKey,
        Buffer.from(defaultNormalized.sha256Hex, 'hex'),
        defaultNormalized.sizeBytes,
        defaultNormalized.width,
        defaultNormalized.height,
      ],
    );

    const result = await migration.applyBatch({
      limit: 10,
      runStartedAt: new Date(),
      requestId: 'test-conflict',
    });
    expect(result).toMatchObject({ processed: 1, applied: 1, failed: 0 });
    const record = await migrationRecord(oldFile.id);
    expect(record).toMatchObject({ status: 'applied' });
    const newFileId = record?.new_file_id as string;
    expect(newFileId).not.toBe(otherFileId);
    const newFile = await context.pool.query(
      'SELECT family_id, sha256 FROM files WHERE id = $1',
      [newFileId],
    );
    expect(newFile.rows[0]?.family_id).toBe(context.family.familyId);
    expect((newFile.rows[0]!.sha256 as Buffer).toString('hex')).not.toBe(defaultNormalized.sha256Hex);
    // 其他家庭文件仍只属于原家庭，未被迁移引用。
    const room = await context.pool.query('SELECT cover_file_id FROM rooms WHERE id = $1', [roomId]);
    expect(room.rows[0]?.cover_file_id).toBe(newFileId);
  });
});
