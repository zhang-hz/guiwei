/**
 * 管理与运维模块集成测试（真实 PostgreSQL + 本地媒体存储，无网络）。
 *
 * 覆盖：
 * - 管理台统计（计数/分类/房间/模型目录 + Clay 模型 KPI/存储）与审计筛选；
 * - 任务管理：列表筛选（`clay.` 前缀）、详情、dead→queued 重试、非 dead 409、取消、跨家庭 404；
 * - 物品管理：列表 total/筛选、批量操作逐行结果与部分失败；
 * - CSV 导入：preview 字段级错误、apply 内容哈希校验与逐行创建；
 * - 导出：家庭 CSV/JSON ZIP 生成、export_jobs 状态、export_archive 文件登记与引用、审计。
 *
 * 模型域：夹具直接写新模型库表 `models`/`model_revisions`（目录是当前态查询，无目录条目/发布台账表）。
 */
import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { closePool } from '../../src/db/pool';
import { createUnitOfWork, type UnitOfWork } from '../../src/db/uow';
import { applyMigrations } from '../../src/migrations/runner';
import { createFamilyFixture, type FamilyFixture } from '../support/database-fixture';
import { createTestPool, resetPublicSchema } from '../support/test-database';
import { JobsService } from '../../src/jobs/service';
import { createMediaServices, type MediaServices } from '../../src/modules/media/services';
import { ItemService } from '../../src/modules/items/service';
import { createAdminServices, type AdminServices } from '../../src/modules/admin/services';
import { sha256HexOf } from '../../src/modules/admin/archive';
import { insertAdminAudit } from '../../src/modules/admin/admin-repository';

/** 测试上下文。 */
interface AdminTestContext {
  readonly pool: Pool;
  readonly uow: UnitOfWork;
  readonly family: FamilyFixture;
  readonly otherFamily: FamilyFixture;
  readonly jobs: JobsService;
  readonly items: ItemService;
  readonly media: MediaServices;
  readonly admin: AdminServices;
  readonly importFile: { bytes: Map<string, Buffer> };
  close(): Promise<void>;
}

let context: AdminTestContext;
let storeRoot: string;

/** 家庭作用域执行器（事务）。 */
async function inFamily<T>(family: FamilyFixture, work: (tx: never) => Promise<T>): Promise<T> {
  return context.uow.run(family.scope, { requestId: 'admin-it' }, work as never);
}

/** 创建物品（inbox 放置）。 */
async function createItem(family: FamilyFixture, name: string): Promise<{ id: string; version: number }> {
  const created = await context.items.create(
    family.scope,
    { name, placement: { inbox: true } } as never,
    { requestId: `admin-it-item-${randomUUID()}` },
  );
  const item = (created as { item: { id: string; version: number } }).item;
  return item;
}

/** 把队列中的任务推进到 dead（模拟重试耗尽）。 */
async function createDeadJob(
  family: FamilyFixture,
  type: 'clay.render' | 'media.thumbnail',
): Promise<string> {
  await context.uow.runSystem({ requestId: 'admin-it-job' }, async (tx) =>
    context.jobs.enqueue(tx, {
      type,
      familyId: family.familyId,
      payload: { entryId: randomUUID() },
      maxAttempts: 1,
    }),
  );
  const claimed = await context.jobs.claim();
  if (claimed === null) throw new Error('任务领取失败');
  await context.jobs.fail(claimed.id, {
    code: 'TEST_DEAD',
    message: '测试死信',
    stage: 'test',
    retryable: false,
  });
  return claimed.id;
}

/** 模型库夹具输入（管理台 KPI 用；默认系统 + 已发布 + approved revision）。 */
interface ModelFixtureOptions {
  readonly scope?: 'system' | 'family';
  readonly category?: string;
  readonly reviewStatus?: 'pending' | 'approved' | 'rejected';
  readonly published?: boolean;
}

/** 构造合法 `sha256:` 摘要（对种子取哈希，保证 64 位小写十六进制）。 */
function modelDigest(seed: string): string {
  return `sha256:${createHash('sha256').update(seed).digest('hex')}`;
}

/** 插入新模型库模型 + revision（管理台模型覆盖 KPI 夹具；不含资产文件，统计不读媒体）。 */
async function createModelFixture(
  options: ModelFixtureOptions = {},
): Promise<{ modelId: string; contentDigest: string }> {
  const scope = options.scope ?? 'system';
  const category = options.category ?? 'storage';
  const reviewStatus = options.reviewStatus ?? 'approved';
  const familyId = scope === 'family' ? context.family.familyId : null;
  const modelId = randomUUID();
  const contentDigest = modelDigest(`${modelId.slice(0, 8)}d`);
  const irDigest = modelDigest(`${modelId.slice(0, 8)}i`);
  await context.pool.query(
    `INSERT INTO models (id, scope, family_id, name, category, version, created_by)
     VALUES ($1, $2, $3, $4, $5, 1, $6)`,
    [modelId, scope, familyId, `测试模型-${category}`, category, context.family.userId],
  );
  await context.pool.query(
    `INSERT INTO model_revisions (
       model_id, content_digest, runtime_profile, source_digest, source_ref, ir_asset_digest,
       assets, version_vector, measurements, evaluation, review_status, reviewed_at, reviewed_by)
     VALUES ($1, $2, 'clay-runtime/4', NULL, NULL, $3,
             $4::jsonb, '{"ir":"2"}'::jsonb, '{}'::jsonb, '{}'::jsonb, $5, $6, $7)`,
    [
      modelId,
      contentDigest,
      irDigest,
      JSON.stringify([{ digest: irDigest, role: 'ir', ordinal: 0, sizeBytes: 2048, mime: 'application/json' }]),
      reviewStatus,
      reviewStatus === 'pending' ? null : new Date(),
      reviewStatus === 'pending' ? null : context.family.userId,
    ],
  );
  if (options.published !== false) {
    await context.pool.query(
      `UPDATE models
          SET current_revision_digest = $2, published_at = now(), published_by = $3
        WHERE id = $1`,
      [modelId, contentDigest, context.family.userId],
    );
  }
  return { modelId, contentDigest };
}

/** 收集流为 Buffer。 */
async function readStream(stream: NodeJS.ReadableStream): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as unknown as Uint8Array));
  }
  return Buffer.concat(chunks);
}

beforeAll(async () => {
  const connectionString = process.env['GUIWEI_TEST_DATABASE_URL'] ?? process.env['DATABASE_URL_TEST'];
  const pool = createTestPool(connectionString);
  await resetPublicSchema(pool);
  await applyMigrations(pool, { embeddingEnabled: false });
  const uow = createUnitOfWork({ pool });
  const family = await createFamilyFixture(pool);
  const otherFamily = await createFamilyFixture(pool);
  storeRoot = await mkdtemp(join(tmpdir(), 'guiwei-admin-'));
  const jobs = new JobsService({ pool, uow });
  const media = createMediaServices({
    uow,
    config: { root: storeRoot, uploadMaxBytes: 20 * 1024 * 1024, quotaBytes: 20 * 1024 * 1024 * 1024 },
    jobs,
    // 导出下载必须始终走私有路由：即使部署启用 CDN，也不能生成公开能力 URL。
    cdnBaseUrl: 'https://cdn.example.test',
  });
  const items = new ItemService({
    uow,
    placement: {
      async resolve() {
        return { cabinetId: null, cellId: null, containerId: null, cellKey: null };
      },
    },
  });
  const bytes = new Map<string, Buffer>();
  const admin = createAdminServices({
    uow,
    pool,
    jobs,
    items,
    quota: media.quota,
    store: media.store,
    media: media.media,
    access: media.access,
    importFile: {
      async readCsv(_scope, fileId) {
        return {
          bytes: bytes.get(fileId) ?? Buffer.from('名称,数量,单位\n', 'utf8'),
          mime: 'text/csv',
        };
      },
    },
  });
  context = {
    pool,
    uow,
    family,
    otherFamily,
    jobs,
    items,
    media,
    admin,
    importFile: { bytes },
    async close() {
      await rm(storeRoot, { recursive: true, force: true });
      await closePool(pool);
    },
  };
});

beforeEach(async () => {
  for (const statement of [
    'DELETE FROM file_refs',
    'DELETE FROM files',
    'DELETE FROM export_jobs',
    'DELETE FROM audit_logs',
    'DELETE FROM job_events',
    'DELETE FROM runs',
    'DELETE FROM jobs',
    'DELETE FROM items',
    'DELETE FROM cabinets',
    'DELETE FROM rooms',
    'DELETE FROM models',
  ]) {
    await context.pool.query(statement);
  }
  context.importFile.bytes.clear();
});

afterAll(async () => {
  await context.close();
});

describe('管理台统计与审计', () => {
  it('统计：空家庭全零；建房/柜/物品/目录后回填聚合与存储', async () => {
    const empty = await context.admin.admin.stats(context.family.scope);
    expect(empty.counts).toMatchObject({ rooms: 0, cabinets: 0, items: 0, inboxItems: 0 });
    expect(empty.byCategory).toEqual([]);
    expect(empty.byRoom).toEqual([]);
    expect(empty.model.entries).toBe(0);

    const roomId = randomUUID();
    await context.pool.query('INSERT INTO rooms (id, family_id, name) VALUES ($1, $2, $3)', [
      roomId,
      context.family.familyId,
      '客厅',
    ]);
    await context.pool.query(
      `INSERT INTO cabinets (id, family_id, room_id, name, template, structure)
       VALUES ($1, $2, $3, $4, 'custom', '{"sections":[]}'::jsonb)`,
      [randomUUID(), context.family.familyId, roomId, '电视柜'],
    );
    await createItem(context.family, '遥控器');
    await context.items.create(
      context.family.scope,
      { name: '收纳盒', placement: { inbox: true }, categoryId: null } as never,
      { requestId: 'admin-it-item-cat' },
    );
    // 系统占位模型（新模型库：模型 + approved revision + 当前指针），用于模型覆盖指标
    await createModelFixture({ category: 'placeholder' });

    const stats = await context.admin.admin.stats(context.family.scope);
    expect(stats.counts).toMatchObject({ rooms: 1, cabinets: 1, items: 2, inboxItems: 2 });
    expect(stats.byRoom[0]).toMatchObject({ roomId, roomName: '客厅', itemCount: 0, cabinetCount: 1 });
    expect(stats.byCategory.some((row) => row.category === '未分类' && row.count === 2)).toBe(true);
    expect(stats.model.entries).toBe(1);
    expect(stats.model.placeholderRate).toBe(1);
    expect(stats.model.byStatus).toEqual({ published: 1 });
    expect(stats.model.systemModels).toBe(1);
    expect(stats.model.modelsByScopeStatus).toEqual({ 'system:published': 1 });
    expect(stats.model.revisionsByStatus).toEqual({ approved: 1 });
    expect(stats.storage.fileCount).toBe(0);
  }, 60_000);

  it('统计：模型库 KPI 按 scope/派生发布状态与 revision 审核状态分组，系统模型数=已发布系统模型', async () => {
    // 本家庭已发布模型
    await createModelFixture({ scope: 'family' });
    // 系统占位模型（已发布）
    await createModelFixture({ category: 'placeholder' });
    // 系统草稿（当前指针为空，revision 被拒绝）
    await createModelFixture({ reviewStatus: 'rejected', published: false });

    const stats = await context.admin.admin.stats(context.family.scope);
    // 条目：家庭已发布 + 系统已发布 + 系统草稿（均计入可见模型总数）
    expect(stats.model.entries).toBe(3);
    expect(stats.model.byStatus).toEqual({ published: 2, draft: 1 });
    // 系统 2 个模型中 1 个 placeholder → 0.5
    expect(stats.model.placeholderRate).toBe(0.5);
    expect(stats.model.modelsByScopeStatus).toEqual({
      'family:published': 1,
      'system:published': 1,
      'system:draft': 1,
    });
    expect(stats.model.revisionsByStatus).toEqual({ approved: 2, rejected: 1 });
    // 系统模型数只算 scope=system 且当前指针非空（草稿不计）
    expect(stats.model.systemModels).toBe(1);
  }, 60_000);

  it('审计：动作筛选、游标分页与结果字段', async () => {
    const executor = { query: context.pool.query.bind(context.pool) };
    for (const index of [1, 2, 3]) {
      await insertAdminAudit(executor, {
        familyId: context.family.familyId,
        actorUserId: context.family.userId,
        action: index === 2 ? 'ops.jobs_retry' : 'clay.publish',
        entityType: 'job',
        entityId: randomUUID(),
        requestId: `audit-${index}`,
        summary: { index },
      });
    }
    // 固定为同一毫秒内的不同微秒，确保 keyset 游标不能依赖 JS Date 的毫秒精度。
    await context.pool.query(
      `UPDATE audit_logs
          SET created_at = CASE request_id
            WHEN 'audit-1' THEN '2026-03-02T03:04:05.123001Z'::timestamptz
            WHEN 'audit-2' THEN '2026-03-02T03:04:05.123002Z'::timestamptz
            WHEN 'audit-3' THEN '2026-03-02T03:04:05.123003Z'::timestamptz
          END
        WHERE family_id = $1 AND request_id IN ('audit-1', 'audit-2', 'audit-3')`,
      [context.family.familyId],
    );
    const page = await context.admin.admin.audit(context.family.familyId, { limit: 2 });
    expect(page.items).toHaveLength(2);
    expect(page.items.map((item) => item.requestId)).toEqual(['audit-3', 'audit-2']);
    expect(page.hasMore).toBe(true);
    const second = await context.admin.admin.audit(context.family.familyId, {
      limit: 2,
      cursor: page.nextCursor ?? undefined,
    });
    expect(second.items).toHaveLength(1);
    expect(second.items.map((item) => item.requestId)).toEqual(['audit-1']);
    expect(second.hasMore).toBe(false);
    const filtered = await context.admin.admin.audit(context.family.familyId, {
      limit: 10,
      action: 'ops.jobs_retry',
    });
    expect(filtered.items).toHaveLength(1);
    expect(filtered.items[0]?.actorName).not.toBeNull();

    await expect(
      context.admin.admin.audit(context.family.familyId, { limit: 2, cursor: 'broken' }),
    ).rejects.toMatchObject({ code: 'INVALID_CURSOR', statusCode: 400 });
  }, 60_000);
});

describe('任务管理', () => {
  it('列表/详情/重试/取消与跨家庭隔离', async () => {
    const jobId = await createDeadJob(context.family, 'clay.render');
    const list = await context.admin.jobsAdmin.list(context.family.familyId, {
      status: 'dead',
      typePrefix: 'clay.',
      limit: 10,
    });
    expect(list.items.map((job) => job.id)).toContain(jobId);
    expect(list.items[0]?.status).toBe('dead');

    const detail = await context.admin.jobsAdmin.get(context.family.familyId, jobId);
    expect(detail.error?.code).toBe('TEST_DEAD');

    await expect(
      context.admin.jobsAdmin.get(context.otherFamily.familyId, jobId),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });

    const retried = await context.admin.jobsAdmin.retry({
      familyId: context.family.familyId,
      jobId,
      actorUserId: context.family.userId,
      requestId: 'admin-it-retry',
    });
    expect(retried.status).toBe('queued');
    expect(retried.attempts).toBe(0);
    await expect(
      context.admin.jobsAdmin.retry({
        familyId: context.family.familyId,
        jobId,
        actorUserId: context.family.userId,
        requestId: 'admin-it-retry-2',
      }),
    ).rejects.toMatchObject({ code: 'CONFLICT', statusCode: 409 });

    const canceled = await context.admin.jobsAdmin.cancel(context.family.familyId, jobId);
    expect(canceled.status).toBe('canceled');

    // 运行中任务登记取消请求后，管理台看板 cancelRequestedAt 与 /jobs/:id 一致（F1）。
    const runningJob = await context.uow.runSystem({ requestId: 'admin-it-running' }, async (tx) =>
      context.jobs.enqueue(tx, {
        type: 'media.thumbnail',
        familyId: context.family.familyId,
        payload: { fileId: randomUUID() },
      }),
    );
    const claimed = await context.jobs.claim();
    expect(claimed?.id).toBe(runningJob.id);
    const cancelRequested = await context.jobs.cancel(runningJob.id, context.family.familyId);
    expect(cancelRequested.job.cancelRequestedAt).not.toBeNull();
    const adminRunning = await context.admin.jobsAdmin.get(context.family.familyId, runningJob.id);
    expect(adminRunning.cancelRequestedAt).toBe(cancelRequested.job.cancelRequestedAt);

    const auditRows = await context.pool.query(
      "SELECT action FROM audit_logs WHERE action = 'ops.jobs_retry'",
    );
    expect(auditRows.rows).toHaveLength(1);
  }, 60_000);

  it('任务列表：同毫秒多行 keyset 分页不重不漏', async () => {
    const createdIds: string[] = [];
    for (const index of [1, 2, 3]) {
      const job = await context.uow.runSystem({ requestId: `admin-it-same-ms-${index}` }, (tx) =>
        context.jobs.enqueue(tx, {
          type: 'media.thumbnail',
          familyId: context.family.familyId,
          payload: { fileId: randomUUID() },
        }),
      );
      createdIds.push(job.id);
    }
    const timestamps = [
      '2026-03-02T03:04:05.456001Z',
      '2026-03-02T03:04:05.456002Z',
      '2026-03-02T03:04:05.456003Z',
    ];
    for (const [index, id] of createdIds.entries()) {
      await context.pool.query('UPDATE jobs SET created_at = $1::timestamptz WHERE id = $2', [
        timestamps[index],
        id,
      ]);
    }

    const first = await context.admin.jobsAdmin.list(context.family.familyId, {
      typePrefix: 'media.',
      limit: 2,
    });
    expect(first.items.map((job) => job.id)).toEqual([createdIds[2], createdIds[1]]);
    expect(first.hasMore).toBe(true);
    const second = await context.admin.jobsAdmin.list(context.family.familyId, {
      typePrefix: 'media.',
      limit: 2,
      cursor: first.nextCursor ?? undefined,
    });
    expect(second.items.map((job) => job.id)).toEqual([createdIds[0]]);
    expect(second.hasMore).toBe(false);
  }, 60_000);
});

describe('物品管理', () => {
  it('列表 total/筛选；批量状态/删除/恢复逐行结果与部分失败', async () => {
    const first = await createItem(context.family, '批量一');
    const second = await createItem(context.family, '批量二');
    const page = await context.admin.items.list(context.family.scope, { limit: 1 });
    expect(page.items).toHaveLength(1);
    expect(page.total).toBe(2);
    expect(page.hasMore).toBe(true);

    const bulk = await context.admin.items.bulk(
      context.family.scope,
      {
        action: 'status',
        itemIds: [first.id, second.id, randomUUID()],
        payload: { status: 'lost' },
      } as never,
      'admin-it-bulk',
    );
    expect(bulk.total).toBe(3);
    expect(bulk.succeeded).toBe(2);
    expect(bulk.failed).toBe(1);
    const failed = bulk.items.find((row) => !row.ok);
    expect(failed?.code).toBe('NOT_FOUND');

    const deleted = await context.admin.items.bulk(
      context.family.scope,
      { action: 'delete', itemIds: [first.id], payload: {} } as never,
      'admin-it-bulk-delete',
    );
    expect(deleted.succeeded).toBe(1);
    const trash = await context.admin.items.list(context.family.scope, { trash: true, limit: 10 });
    expect(trash.total).toBe(1);
    const restored = await context.admin.items.bulk(
      context.family.scope,
      { action: 'restore', itemIds: [first.id], payload: {} } as never,
      'admin-it-bulk-restore',
    );
    expect(restored.succeeded).toBe(1);
    const normal = await context.admin.items.list(context.family.scope, { limit: 10 });
    expect(normal.total).toBe(2);
  }, 90_000);

  it('CSV 导入：preview 字段级错误、apply 内容哈希校验与逐行创建', async () => {
    const fileId = randomUUID();
    const csv = Buffer.from(
      '名称,数量,单位,描述\n导入盒,3,个,来自 CSV\n,1,件,缺名称\n另一个,20000,件,数量越界\n',
      'utf8',
    );
    context.importFile.bytes.set(fileId, csv);
    // 真实链路中 apply 的 fileId 来自导入上传会话的已提交文件；0027 的
    // `item_import_batches.file_id` 外键要求它确实存在于 files，故夹具先登记该文件行
    // （字节流由注入的 importFile 端口提供，测试不落媒体存储）。
    await context.pool.query(
      `INSERT INTO files (id, family_id, storage_key, sha256, mime, original_name, size_bytes, kind, state, committed_at)
       VALUES ($1, $2, $3, $4, 'text/csv', 'import.csv', $5, 'import_csv', 'committed', now())`,
      [
        fileId,
        context.family.familyId,
        `admin-import/${fileId}.csv`,
        Buffer.from(sha256HexOf(csv), 'hex'),
        csv.length,
      ],
    );
    const preview = await context.admin.items.previewImport(context.family.scope, fileId);
    expect(preview.rowCount).toBe(3);
    expect(preview.diff['validRows']).toBe(1);
    const fields = preview.errors.map((error) => error.field);
    expect(fields).toContain('name');
    expect(fields).toContain('quantity');

    const mismatched = await context.admin.items
      .applyImport(
        context.family.scope,
        { fileId, contentHash: 'deadbeef' },
        'admin-it-import-wrong',
      )
      .catch((error: unknown) => error);
    expect(mismatched).toMatchObject({ code: 'VALIDATION_FAILED', statusCode: 422 });

    const applied = await context.admin.items.applyImport(
      context.family.scope,
      { fileId, contentHash: sha256HexOf(csv) },
      'admin-it-import',
    );
    expect(applied.total).toBe(3);
    expect(applied.succeeded).toBe(1);
    expect(applied.failed).toBe(2);
    expect(applied.items.find((row) => row.ok)?.itemId).not.toBe('');
    const items = await context.items.list(context.family.scope, { sort: 'updatedAt' }, undefined, 10);
    expect((items['items'] as unknown[]).length).toBe(1);
  }, 90_000);
});

describe('导出任务', () => {
  it('家庭 CSV 导出：任务状态 ready、export_archive 文件登记 + 引用 + 审计', async () => {
    await createItem(context.family, '导出物品');
    const created = await inFamily(context.family, (tx) =>
      context.admin.exports.createFamilyExport(
        tx as never,
        { format: 'csv', includePhotos: true },
        { userId: context.family.userId, requestId: 'admin-it-export' },
      ),
    );
    expect(created.status).toBe('queued');
    expect(created.taskJobId).not.toBe('');
    expect(created.exportJobId).not.toBe('');

    await context.admin.exports.process(
      {
        jobId: created.taskJobId,
        familyId: context.family.familyId,
        progress: async () => undefined,
        withFamilyTransaction: (familyId, work) => {
          if (familyId !== context.family.familyId) throw new Error('测试夹具只支持单一家庭');
          return context.uow.run(context.family.scope, { requestId: 'admin-it-export-run' }, work as never);
        },
      },
      { exportJobId: created.exportJobId, source: 'family', format: 'csv' },
    );

    const status = await context.admin.exports.getStatus(context.family.familyId, created.exportJobId);
    expect(status.status).toBe('ready');
    expect(status.rowCount).toBe(1);
    expect(status.downloadUrl).toMatch(/^\/api\/v1\/media\//);
    expect(status.downloadUrl).not.toContain('cdn.example.test');
    expect(status.expiresAt).not.toBeNull();

    const file = await context.pool.query<{ id: string; kind: string; storage_key: string; mime: string }>(
      'SELECT id, kind, storage_key, mime FROM files WHERE kind = $1',
      ['export_archive'],
    );
    expect(file.rows).toHaveLength(1);
    expect(file.rows[0]?.mime).toContain('text/csv');
    const refs = await context.pool.query('SELECT 1 FROM file_refs WHERE owner_type = $1', ['export_job']);
    expect(refs.rows).toHaveLength(1);
    const bytes = await readStream(context.media.store.getStream(file.rows[0]?.storage_key as string));
    expect(bytes.toString('utf8')).toContain('名称,数量,单位');

    const audit = await context.pool.query(
      "SELECT action FROM audit_logs WHERE action IN ('family.export','export.family.complete')",
    );
    expect(audit.rows).toHaveLength(2);

    const storage = await context.admin.admin.storage(context.family.familyId);
    expect(storage.exportBytes).toBeGreaterThan(0);
  }, 90_000);

  it('JSON ZIP 导出：产物为合法 ZIP 且包含 data.json（deterministic）', async () => {
    const created = await inFamily(context.family, (tx) =>
      context.admin.exports.createFamilyExport(
        tx as never,
        { format: 'json_zip', includePhotos: false },
        { userId: context.family.userId, requestId: 'admin-it-export-json' },
      ),
    );
    await context.admin.exports.process(
      {
        jobId: created.taskJobId,
        familyId: context.family.familyId,
        progress: async () => undefined,
        withFamilyTransaction: (_familyId, work) =>
          context.uow.run(context.family.scope, { requestId: 'admin-it-export-json-run' }, work as never),
      },
      { exportJobId: created.exportJobId, source: 'family', format: 'json_zip' },
    );
    const file = await context.pool.query<{ storage_key: string }>(
      "SELECT storage_key FROM files WHERE kind = 'export_archive'",
    );
    const bytes = await readStream(context.media.store.getStream(file.rows[0]?.storage_key as string));
    expect(bytes.subarray(0, 2).toString('utf8')).toBe('PK');
    expect(bytes.includes(Buffer.from('data.json', 'utf8'))).toBe(true);
    const status = await context.admin.exports.getStatus(context.family.familyId, created.exportJobId);
    expect(status.status).toBe('ready');
    expect(status.format).toBe('json_zip');
  }, 90_000);
});
