/**
 * 管理与运维路由 L3 契约测试（data-and-api §7.16、§7.2）。
 *
 * 覆盖：未登录 401、viewer 403、管理台统计/物品/批量/任务列表/审计/存储 schema 与权限、
 * 家庭导出创建/状态（202/queued）、404/422 错误码、`typePrefix=clay.` 收口（Clay 硬切后任务词表）、
 * 运维中心状态聚合（缺失/有效/代理不可用降级）与一键操作队列（owner 202、排队中 409、审计、状态查询、失败重放）。
 *
 * 模型域夹具按新模型库表（`models` + `model_revisions` + 当前指针）构造；旧 Clay 目录/发布表已由
 * 迁移 0039 删除。
 */
import { randomUUID } from 'node:crypto';

import {
  AdminAuditResponse,
  AdminItemsResponse,
  AdminJobsResponse,
  AdminOpsAction,
  AdminOpsStatus,
  AdminStatsResponse,
  BulkItemsResponse,
  ExportJobResponse,
  Problem,
  StorageStatsResponse,
} from '@guiwei/shared';
import { afterEach, describe, expect, it } from 'vitest';

import { injectJson } from '../../../../tests/helpers/fastify-inject';
import { asInjectable } from '../support/inject-adapter';
import { createApiTestContext, type ApiTestContext } from '../support/api-test-fixture';
import { FakeOpsHost } from '../support/ops-host-fixture';

/** 已创建上下文。 */
const contexts: ApiTestContext[] = [];

afterEach(async () => {
  while (contexts.length > 0) {
    await contexts.pop()?.close();
  }
});

/** 创建上下文并入栈。 */
async function createContext(options: { readonly role?: 'admin' | 'viewer' } = {}): Promise<ApiTestContext> {
  const context = await createApiTestContext(options.role === undefined ? {} : { sessionRole: options.role });
  contexts.push(context);
  return context;
}

/** 创建物品（会员端点）。 */
async function createItem(context: ApiTestContext, name: string): Promise<string> {
  const response = await injectJson<Record<string, unknown>>(asInjectable(context.app), {
    method: 'POST',
    url: '/api/v1/items',
    payload: { name, placement: { inbox: true } },
    headers: { 'idempotency-key': `admin-l3-item-${randomUUID()}` },
  });
  expect(response.statusCode).toBe(201);
  return (response.body['item'] as { id: string }).id;
}

/** 插入系统占位模型（新模型库 models + model_revisions + 当前发布指针），用于管理台模型覆盖 KPI。 */
async function createSystemPlaceholderModel(context: ApiTestContext): Promise<void> {
  const modelId = randomUUID();
  const contentDigest = `sha256:${'d'.repeat(64)}`;
  const irDigest = `sha256:${'a'.repeat(64)}`;
  const assets = [
    { digest: irDigest, role: 'ir', ordinal: 0, sizeBytes: 2048, mime: 'application/json' },
    { digest: `sha256:${'b'.repeat(64)}`, role: 'preview_hero', ordinal: 0, sizeBytes: 1024, mime: 'image/webp' },
    { digest: `sha256:${'c'.repeat(64)}`, role: 'preview_front', ordinal: 0, sizeBytes: 1024, mime: 'image/webp' },
  ];
  // 当前指针通过复合外键指向本模型 revision：先写模型与 revision，再原子设置指针。
  await context.pool.query(
    `INSERT INTO models (id, scope, family_id, name, category)
     VALUES ($1, 'system', NULL, $2, 'placeholder')`,
    [modelId, '系统占位模型'],
  );
  await context.pool.query(
    `INSERT INTO model_revisions (
       model_id, content_digest, runtime_profile, ir_asset_digest, assets, version_vector, measurements,
       review_status, reviewed_at)
     VALUES ($1, $2, 'clay-runtime/4', $3, $4::jsonb, $5::jsonb, $6::jsonb, 'approved', now())`,
    [
      modelId,
      contentDigest,
      irDigest,
      JSON.stringify(assets),
      JSON.stringify({ ir: '2', kit: '1.4.0', compiler: '1.6.0' }),
      JSON.stringify({ sizeCm: [32, 20, 24] }),
    ],
  );
  await context.pool.query(
    `UPDATE models SET current_revision_digest = $2, published_at = now() WHERE id = $1`,
    [modelId, contentDigest],
  );
}

describe('管理台端点', () => {
  it('未登录 401；viewer 403；owner 统计/物品/存储 schema', async () => {
    const anonymous = await createApiTestContext({ session: null });
    contexts.push(anonymous);
    const unauthorized = await injectJson(asInjectable(anonymous.app), {
      method: 'GET',
      url: '/api/v1/admin/stats',
    });
    expect(unauthorized.statusCode).toBe(401);
    expect(Problem.parse(unauthorized.body).code).toBe('AUTH_REQUIRED');

    const viewer = await createContext({ role: 'viewer' });
    const forbidden = await injectJson(asInjectable(viewer.app), {
      method: 'GET',
      url: '/api/v1/admin/stats',
    });
    expect(forbidden.statusCode).toBe(403);

    const owner = await createContext();
    const stats = AdminStatsResponse.parse(
      (
        await injectJson<Record<string, unknown>>(asInjectable(owner.app), {
          method: 'GET',
          url: '/api/v1/admin/stats',
        })
      ).body,
    );
    expect(stats.counts.items).toBe(0);
    expect(stats.model.entries).toBe(0);
    expect(stats.updatedAt).not.toBe('');

    // F7：/admin/stats 为 EmptyRequest（契约对齐）；多余 query 参数 422。
    const statsWithQuery = await injectJson(asInjectable(owner.app), {
      method: 'GET',
      url: '/api/v1/admin/stats?unexpected=1',
    });
    expect(statsWithQuery.statusCode).toBe(422);
    expect(Problem.parse(statsWithQuery.body).code).toBe('VALIDATION_FAILED');

    const emptyItems = AdminItemsResponse.parse(
      (
        await injectJson<Record<string, unknown>>(asInjectable(owner.app), {
          method: 'GET',
          url: '/api/v1/admin/items',
        })
      ).body,
    );
    expect(emptyItems.total).toBe(0);
    expect(emptyItems.items).toEqual([]);

    await createItem(owner, '管理台物品一');
    await createItem(owner, '管理台物品二');
    const items = AdminItemsResponse.parse(
      (
        await injectJson<Record<string, unknown>>(asInjectable(owner.app), {
          method: 'GET',
          url: '/api/v1/admin/items?limit=10',
        })
      ).body,
    );
    expect(items.total).toBe(2);
    expect(items.items).toHaveLength(2);

    const storage = StorageStatsResponse.parse(
      (
        await injectJson<Record<string, unknown>>(asInjectable(owner.app), {
          method: 'GET',
          url: '/api/v1/admin/ops/storage',
        })
      ).body,
    );
    expect(storage.fileCount).toBe(0);
    expect(storage.mediaQuotaBytes).toBeGreaterThan(0);
    expect(storage.diskUsedRatio).toBeGreaterThanOrEqual(0);
  }, 120_000);

  it('批量操作逐行结果；非法 body 422', async () => {
    const context = await createContext();
    const first = await createItem(context, '批量一');
    const second = await createItem(context, '批量二');
    const bulk = BulkItemsResponse.parse(
      (
        await injectJson<Record<string, unknown>>(asInjectable(context.app), {
          method: 'POST',
          url: '/api/v1/admin/items/bulk',
          headers: { 'idempotency-key': `admin-l3-bulk-${randomUUID()}` },
          payload: { action: 'status', itemIds: [first, second, randomUUID()], payload: { status: 'lost' } },
        })
      ).body,
    );
    expect(bulk.total).toBe(3);
    expect(bulk.succeeded).toBe(2);
    expect(bulk.failed).toBe(1);

    const invalid = await injectJson(asInjectable(context.app), {
      method: 'POST',
      url: '/api/v1/admin/items/bulk',
      headers: { 'idempotency-key': `admin-l3-bulk-invalid-${randomUUID()}` },
      payload: { action: 'status', itemIds: [], payload: {} },
    });
    expect(invalid.statusCode).toBe(422);
    expect(Problem.parse(invalid.body).code).toBe('VALIDATION_FAILED');
  }, 120_000);

  it('库存下游回填：admin stats/filter low|expiring、home 计数与库存读模型一致', async () => {
    const context = await createContext();
    const lowStockItemId = await createItem(context, '低库存物品');
    const expiringItemId = await createItem(context, '临期物品');
    const expiredItemId = await createItem(context, '过期物品');
    const today = new Date();
    /** 相对今天的自然日（YYYY-MM-DD）。 */
    const dateOffset = (days: number): string => {
      const date = new Date(today.getTime() + days * 24 * 60 * 60 * 1_000);
      return date.toISOString().slice(0, 10);
    };
    /** 写入库存行。 */
    const insertInventory = async (itemId: string, remaining: number, lowThreshold: number): Promise<void> => {
      await context.pool.query(
        `INSERT INTO item_inventory (id, family_id, item_id, total, remaining, unit, low_threshold, version)
         VALUES ($1, $2, $3, $4, $5, '件', $6, 1)`,
        [randomUUID(), context.family.familyId, itemId, remaining, remaining, lowThreshold],
      );
    };
    /** 写入批次行。 */
    const insertLot = async (itemId: string, expiresAt: string, quantity: number): Promise<void> => {
      await context.pool.query(
        `INSERT INTO item_lots (id, family_id, item_id, batch_no, expires_at, quantity, version)
         VALUES ($1, $2, $3, 'LOT-L3', $4::date, $5, 1)`,
        [randomUUID(), context.family.familyId, itemId, expiresAt, quantity],
      );
    };
    await insertInventory(lowStockItemId, 2, 3);
    await insertInventory(expiringItemId, 1, 0);
    await insertLot(expiringItemId, dateOffset(5), 1);
    await insertInventory(expiredItemId, 1, 0);
    await insertLot(expiredItemId, dateOffset(-5), 1);

    const stats = AdminStatsResponse.parse(
      (
        await injectJson<Record<string, unknown>>(asInjectable(context.app), {
          method: 'GET',
          url: '/api/v1/admin/stats',
        })
      ).body,
    );
    expect(stats.counts.lowStock).toBeGreaterThanOrEqual(1);
    expect(stats.counts.expiring).toBeGreaterThanOrEqual(2);
    expect(stats.lowStock.map((row) => row.id)).toContain(lowStockItemId);
    expect(stats.expiring.map((row) => row.id)).toEqual(
      expect.arrayContaining([expiringItemId, expiredItemId]),
    );

    const low = AdminItemsResponse.parse(
      (
        await injectJson<Record<string, unknown>>(asInjectable(context.app), {
          method: 'GET',
          url: '/api/v1/admin/items?filter=low',
        })
      ).body,
    );
    expect(low.total).toBe(1);
    expect(low.items.map((row) => row.id)).toEqual([lowStockItemId]);

    const expiring = AdminItemsResponse.parse(
      (
        await injectJson<Record<string, unknown>>(asInjectable(context.app), {
          method: 'GET',
          url: '/api/v1/admin/items?filter=expiring',
        })
      ).body,
    );
    expect(expiring.total).toBe(2);
    expect(expiring.items.map((row) => row.id)).toEqual(
      expect.arrayContaining([expiringItemId, expiredItemId]),
    );

    const invalidCursor = await injectJson(asInjectable(context.app), {
      method: 'GET',
      url: '/api/v1/admin/items?filter=low&cursor=broken',
    });
    expect(invalidCursor.statusCode).toBe(400);
    expect(Problem.parse(invalidCursor.body).code).toBe('INVALID_CURSOR');

    const home = await injectJson<Record<string, unknown>>(asInjectable(context.app), {
      method: 'GET',
      url: '/api/v1/home/summary',
    });
    expect(home.statusCode).toBe(200);
    const homeCounts = (home.body['counts'] as Record<string, number> | undefined) ?? {};
    expect(homeCounts['lowStock']).toBeGreaterThanOrEqual(1);
    expect(homeCounts['expiring']).toBeGreaterThanOrEqual(2);
  }, 120_000);

  it('任务列表按 typePrefix 收口；审计 schema；非法游标 400', async () => {
    const context = await createContext();
    await context.uow.runSystem({ requestId: 'admin-l3-job' }, async (tx) => {
      await context.jobs.enqueue(tx, {
        type: 'clay.render',
        familyId: context.family.familyId,
        payload: { modelId: randomUUID(), revision: 1 },
      });
      await context.jobs.enqueue(tx, {
        type: 'media.thumbnail',
        familyId: context.family.familyId,
        payload: { fileId: randomUUID() },
      });
    });
    const jobs = AdminJobsResponse.parse(
      (
        await injectJson<Record<string, unknown>>(asInjectable(context.app), {
          method: 'GET',
          url: '/api/v1/admin/jobs?typePrefix=clay.',
        })
      ).body,
    );
    expect(jobs.items).toHaveLength(1);
    expect(jobs.items[0]?.type).toBe('clay.render');

    const allJobs = AdminJobsResponse.parse(
      (
        await injectJson<Record<string, unknown>>(asInjectable(context.app), {
          method: 'GET',
          url: '/api/v1/admin/jobs',
        })
      ).body,
    );
    expect(allJobs.items).toHaveLength(2);

    await context.pool.query(
      `INSERT INTO audit_logs (id, family_id, actor_user_id, action, entity_type, entity_id, result, summary, request_id)
       VALUES ($1, $2, $3, 'clay.publish', 'clay_publication', $4, 'success', '{}'::jsonb, 'admin-l3-audit')`,
      [randomUUID(), context.family.familyId, context.family.userId, randomUUID()],
    );
    const audit = AdminAuditResponse.parse(
      (
        await injectJson<Record<string, unknown>>(asInjectable(context.app), {
          method: 'GET',
          url: '/api/v1/admin/audit?limit=10',
        })
      ).body,
    );
    expect(audit.items.some((entry) => entry.action === 'clay.publish')).toBe(true);

    const invalidCursor = await injectJson(asInjectable(context.app), {
      method: 'GET',
      url: '/api/v1/admin/jobs?cursor=broken',
    });
    expect(invalidCursor.statusCode).toBe(400);
    expect(Problem.parse(invalidCursor.body).code).toBe('INVALID_CURSOR');
  }, 120_000);
});

describe('家庭导出端点（admin 路由承载）', () => {
  it('POST /family/export 202 queued；GET 状态；不存在 404；viewer 403', async () => {
    const context = await createContext();
    const created = ExportJobResponse.parse(
      (
        await injectJson<Record<string, unknown>>(asInjectable(context.app), {
          method: 'POST',
          url: '/api/v1/family/export',
          headers: { 'idempotency-key': `admin-l3-export-${randomUUID()}` },
          payload: { format: 'csv', includePhotos: false },
        })
      ).body,
    );
    expect(created.status).toBe('queued');
    expect(created.taskJobId).not.toBe('');
    expect(created.exportJobId).not.toBe('');
    expect(created.downloadUrl).toBeNull();

    const status = ExportJobResponse.parse(
      (
        await injectJson<Record<string, unknown>>(asInjectable(context.app), {
          method: 'GET',
          url: `/api/v1/family/export/${created.exportJobId}`,
        })
      ).body,
    );
    expect(status.exportJobId).toBe(created.exportJobId);
    expect(status.format).toBe('csv');

    const missing = await injectJson(asInjectable(context.app), {
      method: 'GET',
      url: `/api/v1/family/export/${randomUUID()}`,
    });
    expect(missing.statusCode).toBe(404);
    expect(Problem.parse(missing.body).code).toBe('NOT_FOUND');

    const viewer = await createContext({ role: 'viewer' });
    const forbidden = await injectJson(asInjectable(viewer.app), {
      method: 'POST',
      url: '/api/v1/family/export',
      headers: { 'idempotency-key': `admin-l3-export-viewer-${randomUUID()}` },
      payload: { format: 'csv', includePhotos: false },
    });
    expect(forbidden.statusCode).toBe(403);
  }, 120_000);

  it('GET /admin/stats 的模型指标与新模型库当前指针一致（含模型库计数追加字段）', async () => {
    const context = await createContext();
    await createSystemPlaceholderModel(context);
    const stats = AdminStatsResponse.parse(
      (
        await injectJson<Record<string, unknown>>(asInjectable(context.app), {
          method: 'GET',
          url: '/api/v1/admin/stats',
        })
      ).body,
    );
    expect(stats.model.entries).toBe(1);
    expect(stats.model.byStatus).toEqual({ published: 1 });
    expect(stats.model.placeholderRate).toBe(1);
    expect(stats.model.systemModels).toBe(1);
    expect(stats.model.modelsByScopeStatus).toEqual({ 'system:published': 1 });
    expect(stats.model.revisionsByStatus).toEqual({ approved: 1 });
  }, 90_000);
});

describe('运维中心端点（状态聚合 + 一键操作队列 + 失败重放）', () => {
  /** 创建使用内存运维控制端口的上下文。 */
  async function createOpsContext(
    options: {
      readonly status?: unknown;
      readonly role?: 'admin' | 'editor' | 'viewer';
      readonly session?: null;
    } = {},
  ): Promise<{ context: ApiTestContext; host: FakeOpsHost }> {
    const host = new FakeOpsHost();
    if (options.status !== undefined) host.setStatus(options.status);
    const context = await createApiTestContext({
      opsHost: host,
      ...(options.role === undefined ? {} : { sessionRole: options.role }),
      ...(options.session === undefined ? {} : { session: options.session }),
    });
    contexts.push(context);
    return { context, host };
  }

  /** 合法运维状态文件样例（含一条带主机路径的告警，用于清洗断言）。 */
  function opsStatusSample(): Record<string, unknown> {
    return {
      generatedAt: '2026-11-14T00:00:00Z',
      backup: {
        lastBackup: {
          at: '2026-11-13T19:30:00Z',
          status: 'ok',
          label: 'scheduled',
          remoteDir: 'oss://example-backup/example-prod/backups/20261113T193000Z-scheduled',
          dbSha256: 'a'.repeat(64),
          dbBytes: 24_117_248,
          mediaFiles: 46,
          mediaBytes: 73_400_320,
          ossObjects: 8,
          ossBytes: 97_000_000,
          verified: true,
        },
        lastVerify: {
          at: '2026-11-13T20:00:00Z',
          status: 'ok',
          objects: 8,
          actualObjects: 8,
          remoteDir: 'oss://example-backup/example-prod/backups/20261113T193000Z-scheduled',
        },
        lastDrill: {
          at: '2026-11-12T03:00:00Z',
          status: 'ok',
          rtoSeconds: 6,
          thawSeconds: 62,
          counts: { schema_migrations: 18, clay_models: 29 },
        },
        retention: { days: 120 },
        rpoHours: 24,
      },
      releases: {
        current: '20261114T073535Z',
        previous: '20261113T120000Z',
        cdnBase: 'https://cdn.abcde.example.invalid/',
        updatedAt: '2026-11-14T07:36:00Z',
        retention: { releases: 5, days: 14 },
        items: [
          {
            version: '20261114T073535Z',
            createdAt: '2026-11-14T07:36:00Z',
            indexSha256: 'b'.repeat(64),
            fileCount: 42,
            bytes: 1_048_576,
            cdnBase: 'https://cdn.abcde.example.invalid/',
            current: true,
          },
        ],
      },
      certificate: {
        domain: 'cdn.abcde.example.invalid',
        status: 'ok',
        notAfter: '2027-02-12T00:00:00Z',
        daysLeft: 90,
        lastCheckedAt: '2026-11-14T06:00:00Z',
      },
      system: {
        diskUsedPercent: 42.5,
        diskAvailableBytes: 32_212_254_720,
        timers: [{ unit: 'example-prod-backup.timer', nextRun: '2026-11-15T03:30:00Z', active: true }],
        ci: { lastSha: 'abc1234', lastResult: 'success', at: '2026-11-14T07:40:00Z', tag: 'prod-abc1234' },
      },
      actions: { pending: 0, recent: [] },
      warnings: ['磁盘 /srv/example-prod 使用率 42%'],
    };
  }

  it('未登录 401；viewer 403；admin 可读缺失状态（200 空态 + warnings，不泄露路径）', async () => {
    const anonymous = await createOpsContext({ session: null });
    const unauthorized = await injectJson(asInjectable(anonymous.context.app), {
      method: 'GET',
      url: '/api/v1/admin/ops/status',
    });
    expect(unauthorized.statusCode).toBe(401);

    const viewer = await createOpsContext({ role: 'viewer' });
    const forbidden = await injectJson(asInjectable(viewer.context.app), {
      method: 'GET',
      url: '/api/v1/admin/ops/status',
    });
    expect(forbidden.statusCode).toBe(403);
    expect(Problem.parse(forbidden.body).code).toBe('FORBIDDEN');

    const adminRole = await createOpsContext({ role: 'admin' });
    const response = await injectJson<Record<string, unknown>>(asInjectable(adminRole.context.app), {
      method: 'GET',
      url: '/api/v1/admin/ops/status',
    });
    expect(response.statusCode).toBe(200);
    const status = AdminOpsStatus.parse(response.body);
    expect(status.backup).toBeNull();
    expect(status.releases).toBeNull();
    expect(status.certificate).toBeNull();
    expect(status.system).toBeNull();
    expect(status.actions).toMatchObject({ pending: 0, recent: [] });
    expect(status.warnings.length).toBeGreaterThanOrEqual(1);
    expect(status.warnings.join('\n')).toContain('缺失');
    expect(response.rawBody).not.toContain('status.json');
    expect(response.rawBody).not.toContain('control.sock');
    expect(response.rawBody).not.toContain('guiwei-ops');
  }, 90_000);

  it('有效状态：契约映射、备份/发布/证书/系统字段与告警路径清洗', async () => {
    const { context } = await createOpsContext({ status: opsStatusSample() });
    const response = await injectJson<Record<string, unknown>>(asInjectable(context.app), {
      method: 'GET',
      url: '/api/v1/admin/ops/status',
    });
    expect(response.statusCode).toBe(200);
    const status = AdminOpsStatus.parse(response.body);
    expect(status.backup?.lastBackup).toMatchObject({
      status: 'ok',
      label: 'scheduled',
      verified: true,
      dbBytes: 24_117_248,
    });
    expect(status.backup?.lastBackup?.remoteDir).toMatch(/^oss:\/\//u);
    expect(status.backup?.lastVerify).toMatchObject({ objects: 8, actualObjects: 8 });
    expect(status.backup?.lastDrill).toMatchObject({ rtoSeconds: 6, thawSeconds: 62 });
    expect(status.backup?.retention).toEqual({ days: 120 });
    expect(status.releases?.current).toBe('20261114T073535Z');
    expect(status.releases?.items[0]?.current).toBe(true);
    expect(status.certificate).toMatchObject({ status: 'ok', daysLeft: 90 });
    expect(status.system?.ci).toMatchObject({ lastResult: 'success', tag: 'prod-abc1234' });
    const joined = status.warnings.join('\n');
    expect(joined).toContain('[已过滤]');
    expect(joined).not.toContain('/srv/example-prod');
    expect(response.rawBody).not.toContain('/srv/example-prod');
  }, 90_000);

  it('代理不可用：状态 200 降级 + warnings，提交/查询 503，不伪造成功', async () => {
    const { context, host } = await createOpsContext();
    host.setUnavailable(true);
    const statusResponse = await injectJson<Record<string, unknown>>(asInjectable(context.app), {
      method: 'GET',
      url: '/api/v1/admin/ops/status',
    });
    expect(statusResponse.statusCode).toBe(200);
    const status = AdminOpsStatus.parse(statusResponse.body);
    expect(status.backup).toBeNull();
    expect(status.actions).toBeNull();
    expect(status.warnings.join('\n')).toContain('控制代理不可用');
    expect(statusResponse.rawBody).not.toContain('control.sock');

    const create = await injectJson<Record<string, unknown>>(asInjectable(context.app), {
      method: 'POST',
      url: '/api/v1/admin/ops/actions',
      payload: { action: 'backup' },
    });
    expect(create.statusCode).toBe(503);
    expect(Problem.parse(create.body).code).toBe('NOT_READY');

    const lookup = await injectJson<Record<string, unknown>>(asInjectable(context.app), {
      method: 'GET',
      url: `/api/v1/admin/ops/actions/${randomUUID()}`,
    });
    expect(lookup.statusCode).toBe(503);
    expect(Problem.parse(lookup.body).code).toBe('NOT_READY');
  }, 90_000);

  it('POST /admin/ops/actions：owner 202 入队 + 审计；admin/editor 403；重复 409；危险动作 422', async () => {
    const owner = await createOpsContext();
    const created = await injectJson<Record<string, unknown>>(asInjectable(owner.context.app), {
      method: 'POST',
      url: '/api/v1/admin/ops/actions',
      payload: { action: 'backup' },
    });
    expect(created.statusCode).toBe(202);
    const action = AdminOpsAction.parse(created.body);
    expect(action).toMatchObject({ action: 'backup', status: 'queued', exitCode: null });
    const internal = `opreq_${action.requestId}`;
    const request = owner.host.requests.get(internal);
    expect(request).toMatchObject({
      requestId: internal,
      operation: 'backup.start',
      requestedBy: `usr_${owner.context.session?.userId}`,
      parameters: {},
    });
    expect(typeof request?.requestedAt).toBe('string');
    expect(Date.parse(request!.expiresAt) - Date.parse(request!.requestedAt)).toBe(600_000);

    const audit = await owner.context.pool.query<{ action: string; entity_type: string; entity_id: string }>(
      `SELECT action, entity_type, entity_id FROM audit_logs
        WHERE action = 'admin.ops.action' AND entity_id = $1`,
      [action.requestId],
    );
    expect(audit.rowCount).toBe(1);
    expect(audit.rows[0]).toMatchObject({ action: 'admin.ops.action', entity_type: 'ops' });

    const duplicate = await injectJson<Record<string, unknown>>(asInjectable(owner.context.app), {
      method: 'POST',
      url: '/api/v1/admin/ops/actions',
      payload: { action: 'backup' },
    });
    expect(duplicate.statusCode).toBe(409);
    expect(Problem.parse(duplicate.body).code).toBe('CONFLICT');

    for (const payload of [
      { action: 'restore' },
      { action: 'deploy' },
      { action: 'rollback' },
      { action: 'backup', command: 'rm -rf /' },
    ]) {
      const invalid = await injectJson<Record<string, unknown>>(asInjectable(owner.context.app), {
        method: 'POST',
        url: '/api/v1/admin/ops/actions',
        payload,
      });
      expect(invalid.statusCode).toBe(422);
    }

    const adminRole = await createOpsContext({ role: 'admin' });
    const forbiddenAdmin = await injectJson<Record<string, unknown>>(asInjectable(adminRole.context.app), {
      method: 'POST',
      url: '/api/v1/admin/ops/actions',
      payload: { action: 'verify' },
    });
    expect(forbiddenAdmin.statusCode).toBe(403);

    const editor = await createOpsContext({ role: 'editor' });
    const forbiddenEditor = await injectJson<Record<string, unknown>>(asInjectable(editor.context.app), {
      method: 'POST',
      url: '/api/v1/admin/ops/actions',
      payload: { action: 'verify' },
    });
    expect(forbiddenEditor.statusCode).toBe(403);
  }, 120_000);

  it('同 action 已在排队/运行中：POST 返回 409', async () => {
    const { context, host } = await createOpsContext();
    host.requests.set(`opreq_${randomUUID()}`, {
      requestId: `opreq_${randomUUID()}`,
      operation: 'backup.verify',
      requestedBy: `usr_${randomUUID()}`,
      requestedAt: '2026-11-14T00:00:00.000Z',
      parameters: {},
      expiresAt: '2026-11-14T00:10:00.000Z',
    });
    const response = await injectJson<Record<string, unknown>>(asInjectable(context.app), {
      method: 'POST',
      url: '/api/v1/admin/ops/actions',
      payload: { action: 'verify' },
    });
    expect(response.statusCode).toBe(409);
    expect(Problem.parse(response.body).code).toBe('CONFLICT');
  }, 90_000);

  it('GET /admin/ops/actions/{requestId}：排队中/结果/近期记录；非法 uuid 422、未知 404、viewer 403', async () => {
    const { context, host } = await createOpsContext();

    const invalid = await injectJson(asInjectable(context.app), {
      method: 'GET',
      url: '/api/v1/admin/ops/actions/not-a-uuid',
    });
    expect(invalid.statusCode).toBe(422);

    const missing = await injectJson(asInjectable(context.app), {
      method: 'GET',
      url: `/api/v1/admin/ops/actions/${randomUUID()}`,
    });
    expect(missing.statusCode).toBe(404);
    expect(Problem.parse(missing.body).code).toBe('NOT_FOUND');

    // 排队中：内部 opreq_<uuid> 请求存在 → 映射为公开动作并返回 queued。
    const queuedId = randomUUID();
    host.requests.set(`opreq_${queuedId}`, {
      requestId: `opreq_${queuedId}`,
      operation: 'certificate.renew',
      requestedBy: `usr_${randomUUID()}`,
      requestedAt: '2026-11-14T01:00:00.000Z',
      parameters: {},
      expiresAt: '2026-11-14T01:10:00.000Z',
    });
    const queued = await injectJson<Record<string, unknown>>(asInjectable(context.app), {
      method: 'GET',
      url: `/api/v1/admin/ops/actions/${queuedId}`,
    });
    expect(queued.statusCode).toBe(200);
    expect(AdminOpsAction.parse(queued.body)).toMatchObject({
      requestId: queuedId,
      action: 'cert-renew',
      status: 'queued',
    });

    // 已完成：结果对象由宿主 agent 写入。
    const finishedId = randomUUID();
    host.setResult(finishedId, {
      schemaVersion: 1,
      requestId: `opreq_${finishedId}`,
      operation: 'backup.start',
      action: 'backup',
      status: 'succeeded',
      requestedAt: '2026-11-14T01:00:00.000Z',
      startedAt: '2026-11-14T01:00:05.000Z',
      finishedAt: '2026-11-14T01:10:00.000Z',
      message: '备份完成（OSS 校验通过）',
      exitCode: 0,
    });
    const finished = await injectJson<Record<string, unknown>>(asInjectable(context.app), {
      method: 'GET',
      url: `/api/v1/admin/ops/actions/${finishedId}`,
    });
    expect(finished.statusCode).toBe(200);
    expect(AdminOpsAction.parse(finished.body)).toMatchObject({
      requestId: finishedId,
      status: 'succeeded',
      message: '备份完成（OSS 校验通过）',
      exitCode: 0,
    });

    // 近期记录回退：状态快照 actions.recent 中只保留终结态摘要。
    const recentId = randomUUID();
    host.setRecent(`opreq_${recentId}`, {
      requestId: `opreq_${recentId}`,
      operation: 'ops.gc',
      action: 'gc',
      status: 'succeeded',
      requestedAt: '2026-11-14T01:30:00.000Z',
      finishedAt: '2026-11-14T01:31:00.000Z',
      message: '清理完成',
    });
    const recent = await injectJson<Record<string, unknown>>(asInjectable(context.app), {
      method: 'GET',
      url: `/api/v1/admin/ops/actions/${recentId}`,
    });
    expect(recent.statusCode).toBe(200);
    expect(AdminOpsAction.parse(recent.body)).toMatchObject({
      requestId: recentId,
      action: 'gc',
      status: 'succeeded',
      exitCode: null,
    });

    const viewer = await createOpsContext({ role: 'viewer' });
    const forbidden = await injectJson(asInjectable(viewer.context.app), {
      method: 'GET',
      url: `/api/v1/admin/ops/actions/${finishedId}`,
    });
    expect(forbidden.statusCode).toBe(403);
  }, 120_000);

  it('重放失败请求：仅 failed 且动作一致；成功 409、动作不一致 422、不存在 404、非法 uuid 422', async () => {
    const { context, host } = await createOpsContext();
    const failedId = randomUUID();
    host.setResult(failedId, {
      requestId: `opreq_${failedId}`,
      operation: 'backup.start',
      action: 'backup',
      status: 'failed',
      requestedAt: '2026-11-14T00:00:00.000Z',
      startedAt: '2026-11-14T00:00:01.000Z',
      finishedAt: '2026-11-14T00:01:00.000Z',
      message: 'OSS 上传失败',
      exitCode: 1,
    });
    const replay = await injectJson<Record<string, unknown>>(asInjectable(context.app), {
      method: 'POST',
      url: '/api/v1/admin/ops/actions',
      payload: { action: 'backup', replayOf: failedId },
    });
    expect(replay.statusCode).toBe(202);
    const action = AdminOpsAction.parse(replay.body);
    expect(action).toMatchObject({ action: 'backup', status: 'queued' });
    expect(action.requestId).not.toBe(failedId);
    expect(host.requests.has(`opreq_${action.requestId}`)).toBe(true);
    const audit = await context.pool.query<{ summary: Record<string, unknown> }>(
      `SELECT summary FROM audit_logs WHERE action = 'admin.ops.action' AND entity_id = $1`,
      [action.requestId],
    );
    expect(audit.rows[0]?.summary).toMatchObject({ replayOf: failedId });

    const successId = randomUUID();
    host.setResult(successId, {
      requestId: `opreq_${successId}`,
      operation: 'backup.verify',
      action: 'verify',
      status: 'succeeded',
      requestedAt: '2026-11-14T00:00:00.000Z',
      finishedAt: '2026-11-14T00:00:10.000Z',
      message: 'ok',
      exitCode: 0,
    });
    const succeeded = await injectJson<Record<string, unknown>>(asInjectable(context.app), {
      method: 'POST',
      url: '/api/v1/admin/ops/actions',
      payload: { action: 'verify', replayOf: successId },
    });
    expect(succeeded.statusCode).toBe(409);

    const mismatch = await injectJson<Record<string, unknown>>(asInjectable(context.app), {
      method: 'POST',
      url: '/api/v1/admin/ops/actions',
      payload: { action: 'verify', replayOf: failedId },
    });
    expect(mismatch.statusCode).toBe(422);

    const unknown = await injectJson<Record<string, unknown>>(asInjectable(context.app), {
      method: 'POST',
      url: '/api/v1/admin/ops/actions',
      payload: { action: 'backup', replayOf: randomUUID() },
    });
    expect(unknown.statusCode).toBe(404);

    const invalid = await injectJson<Record<string, unknown>>(asInjectable(context.app), {
      method: 'POST',
      url: '/api/v1/admin/ops/actions',
      payload: { action: 'backup', replayOf: '../../etc/passwd' },
    });
    expect(invalid.statusCode).toBe(422);
  }, 120_000);
});
