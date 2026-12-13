/**
 * 管理台与运维域契约测试（data-and-api §7.16）。
 *
 * 覆盖：统计/物品表格/批量/导出/任务/审计/存储/导入字段对照与边界。
 * 权威：`docs/architecture/implementation/data-and-api.md` §7.16；ADR-143/151。
 */
import { describe, expect, it } from 'vitest';

import {
  AdminAuditEntry,
  AdminAuditResponse,
  AdminExportQuery,
  AdminItemsQuery,
  AdminItemsResponse,
  AdminJobsQuery,
  AdminJobsResponse,
  AdminOpsAction,
  AdminOpsActionParams,
  AdminOpsActionRequest,
  AdminOpsStatus,
  AdminStatsResponse,
  BulkItemAction,
  BulkItemsRequest,
  BulkItemsResponse,
  ImportApplyRequest,
  ImportPreviewRequest,
  ImportPreviewResponse,
  StorageStatsResponse,
} from './admin.js';
import { itemSample } from './__fixtures__/dto-samples.js';
import { jobSample } from './__fixtures__/platform-samples.js';
import { expectRejects, expectShapeKeys, parseSample } from './__fixtures__/contract-helpers.js';

/** 合法统计响应样例。 */
const statsSample = {
  counts: {
    rooms: 3,
    cabinets: 5,
    items: 90,
    inboxItems: 2,
    inboxContainers: 1,
    lowStock: 4,
    expiring: 6,
  },
  byCategory: [{ category: 'paper', count: 20 }],
  byRoom: [{ roomId: 'room-1', roomName: '客厅', itemCount: 30, cabinetCount: 2 }],
  lowStock: [],
  expiring: [],
  model: { entries: 24, byStatus: { published: 20, draft: 4 }, placeholderRate: 0.1, coverage: null },
  storage: { mediaBytes: 1024, fileCount: 3, diskUsedRatio: 0.2 },
  updatedAt: '2026-11-08T09:00:00Z',
};

describe('管理台域字段对照', () => {
  it('请求/响应字段与文档一致', () => {
    expectShapeKeys(AdminStatsResponse, [
      'counts',
      'byCategory',
      'byRoom',
      'lowStock',
      'expiring',
      'model',
      'storage',
      'updatedAt',
    ]);
    expectShapeKeys(AdminItemsQuery, [
      'cursor',
      'limit',
      'status',
      'roomId',
      'cabinetId',
      'containerId',
      'cellKey',
      'category',
      'categoryId',
      'tag',
      'tagId',
      'favorite',
      'borrowed',
      'low',
      'expiring',
      'inbox',
      'trash',
      'q',
      'sort',
      'lowOnly',
      'filter',
    ]);
    expectShapeKeys(BulkItemsRequest, ['action', 'itemIds', 'payload']);
    expectShapeKeys(BulkItemsResponse, ['requestId', 'total', 'succeeded', 'failed', 'items']);
    expectShapeKeys(AdminExportQuery, ['format', 'filters']);
    expectShapeKeys(AdminJobsQuery, ['cursor', 'limit', 'status', 'type', 'typePrefix']);
    expectShapeKeys(AdminAuditResponse, ['items', 'nextCursor', 'hasMore', 'total']);
    expectShapeKeys(StorageStatsResponse, [
      'mediaBytes',
      'fileCount',
      'exportBytes',
      'diskUsedRatio',
      'mediaQuotaBytes',
    ]);
    expectShapeKeys(ImportPreviewResponse, [
      'rowCount',
      'errors',
      'diff',
      'contentHash',
      'validRows',
      'invalidRows',
      'columns',
      'mapping',
      'sampleRows',
      'warnings',
    ]);
    expectShapeKeys(ImportPreviewRequest, ['fileId']);
    expectShapeKeys(ImportApplyRequest, ['fileId', 'contentHash']);
    expectShapeKeys(AdminOpsStatus, ['generatedAt', 'backup', 'releases', 'certificate', 'system', 'actions', 'warnings']);
    expectShapeKeys(AdminOpsAction, [
      'requestId',
      'action',
      'status',
      'requestedAt',
      'startedAt',
      'finishedAt',
      'message',
      'exitCode',
    ]);
    expectShapeKeys(AdminOpsActionRequest, ['action', 'replayOf']);
    expectShapeKeys(AdminOpsActionParams, ['requestId']);
  });
});

describe('管理台域样例与边界', () => {
  it('统计/表格/任务/审计响应可解析', () => {
    parseSample(AdminStatsResponse, statsSample);
    parseSample(AdminItemsResponse, { items: [itemSample], nextCursor: null, hasMore: false, total: 90 });
    parseSample(AdminJobsResponse, { items: [jobSample], nextCursor: null, hasMore: false, total: 1 });
    parseSample(AdminAuditEntry, {
      id: 'audit-1',
      action: 'family.settings.update',
      actorName: '顾明',
      entityType: 'family',
      entityId: 'fam-1',
      result: 'success',
      failureCode: null,
      summary: { changed: ['notifications.lowStock'] },
      requestId: 'req-1',
      createdAt: '2026-11-08T09:00:00Z',
    });
    parseSample(AdminAuditResponse, {
      items: [],
      nextCursor: null,
      hasMore: false,
      total: 0,
    });
  });

  it('批量操作类型与载荷组合', () => {
    parseSample(BulkItemAction, 'move');
    parseSample(BulkItemsRequest, {
      action: 'move',
      itemIds: ['item-1'],
      payload: { to: { inbox: true } },
    });
    parseSample(BulkItemsRequest, {
      action: 'status',
      itemIds: ['item-1'],
      payload: { status: 'lost' },
    });
    expectRejects(BulkItemsRequest, [
      { action: 'purge', itemIds: ['item-1'], payload: {} },
      { action: 'move', itemIds: [], payload: {} },
    ]);
    parseSample(BulkItemsResponse, {
      requestId: 'req-1',
      total: 1,
      succeeded: 1,
      failed: 0,
      items: [{ index: 0, itemId: 'item-1', ok: true, code: null, message: null, version: 2 }],
    });
  });

  it('查询缺省值与 typePrefix 约束', () => {
    expect(AdminExportQuery.parse({})).toEqual({ format: 'csv', filters: {} });
    expect(AdminItemsQuery.parse({}).sort).toBe('updatedAt');
    expect(AdminItemsQuery.parse({ trash: '1' }).trash).toBe(true);
    expect(AdminJobsQuery.parse({}).limit).toBe(20);
    expectRejects(AdminJobsQuery, [{ typePrefix: 'model' }]);
    parseSample(AdminJobsQuery, { typePrefix: 'model.' });
    expectRejects(AdminItemsQuery, [{ sort: 'barcode' }]);
  });

  it('存储与导入响应样例', () => {
    parseSample(StorageStatsResponse, {
      mediaBytes: 1024,
      fileCount: 3,
      exportBytes: 0,
      diskUsedRatio: 0.2,
      mediaQuotaBytes: 20 * 1024 * 1024 * 1024,
    });
    parseSample(ImportPreviewResponse, {
      rowCount: 2,
      errors: [{ row: 2, field: 'name', message: '名称不能为空' }],
      diff: { validRows: 1, invalidRows: 1, columns: ['name'], mappingVersion: 1, placement: 'inbox' },
      contentHash: 'a'.repeat(64),
      validRows: 1,
      invalidRows: 1,
      columns: ['name'],
      mapping: [{ source: 'name', target: 'name', note: null }],
      sampleRows: [{ name: '收纳袋' }],
      warnings: [{ row: 1, field: 'brand', message: '未识别列，已忽略' }],
    });
  });
});

describe('运维中心（admin 只读 + owner 一键操作）', () => {
  /** 完整运维中心状态样例（不包含主机路径/密钥字段）。 */
  const opsStatusSample = {
    generatedAt: '2026-11-14T00:00:00Z',
    backup: {
      lastBackup: {
        at: '2026-11-13T19:30:00Z',
        status: 'ok' as const,
        label: 'scheduled',
        remoteDir: 'oss://example-backup/example-prod/backups/20261113T193000Z-scheduled',
        dbSha256: 'a'.repeat(64),
        dbBytes: 24117248,
        mediaFiles: 46,
        mediaBytes: 73400320,
        ossObjects: 8,
        ossBytes: 97000000,
        verified: true,
      },
      lastVerify: {
        at: '2026-11-13T20:00:00Z',
        status: 'ok' as const,
        objects: 8,
        actualObjects: 8,
        remoteDir: 'oss://example-backup/example-prod/backups/20261113T193000Z-scheduled',
      },
      lastDrill: {
        at: '2026-11-12T03:00:00Z',
        status: 'ok' as const,
        rtoSeconds: 6,
        thawSeconds: 62,
        counts: { schema_migrations: 18, clay_models: 29, users: 1 },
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
          bytes: 1048576,
          cdnBase: 'https://cdn.abcde.example.invalid/',
          current: true,
        },
      ],
    },
    certificate: {
      domain: 'cdn.abcde.example.invalid',
      status: 'ok' as const,
      notAfter: '2027-02-12T00:00:00Z',
      daysLeft: 90,
      lastCheckedAt: '2026-11-14T06:00:00Z',
    },
    system: {
      diskUsedPercent: 42.5,
      diskAvailableBytes: 32212254720,
      timers: [
        { unit: 'example-prod-backup.timer', nextRun: '2026-11-15T03:30:00Z', active: true },
      ],
      ci: { lastSha: 'abc1234', lastResult: 'success' as const, at: '2026-11-14T07:40:00Z', tag: 'prod-abc1234' },
    },
    actions: {
      pending: 1,
      recent: [
        {
          requestId: '018f0b3c-1111-4c2d-9a3e-1234567890ab',
          action: 'backup' as const,
          status: 'succeeded' as const,
          requestedAt: '2026-11-13T19:30:00Z',
          finishedAt: '2026-11-13T19:40:00Z',
          message: '备份完成',
        },
      ],
    },
    warnings: [],
  };

  it('完整状态样例可解析', () => {
    parseSample(AdminOpsStatus, opsStatusSample);
    const empty = {
      generatedAt: '2026-11-14T00:00:00Z',
      backup: null,
      releases: null,
      certificate: null,
      system: null,
      actions: null,
      warnings: ['运维状态文件缺失：无法确认备份/发布/证书状态'],
    };
    parseSample(AdminOpsStatus, empty);
  });

  it('CDN 证书未启用状态可解析，未知枚举仍被拒绝', () => {
    const notEnabled = {
      ...opsStatusSample,
      certificate: {
        ...opsStatusSample.certificate,
        status: 'not-enabled',
        notAfter: null,
        daysLeft: null,
        message: 'dev 未启用 CDN；入口证书由宿主 Caddy 承载',
        mode: 'internal-ca',
      },
    };
    parseSample(AdminOpsStatus, notEnabled);
    expectRejects(AdminOpsStatus, [
      {
        ...notEnabled,
        certificate: { ...notEnabled.certificate, status: 'disabled' },
      },
    ]);
  });

  it('状态缺失/非法字段被拒绝（时间、哈希、UUID、枚举、上限）', () => {
    const empty = {
      generatedAt: '2026-11-14T00:00:00Z',
      backup: null,
      releases: null,
      certificate: null,
      system: null,
      actions: null,
      warnings: [],
    };
    expectRejects(AdminOpsStatus, [
      { ...empty, generatedAt: 'not-a-date' },
      { ...empty, warnings: Array.from({ length: 21 }, () => '告警') },
      { ...empty, warnings: ['x'.repeat(201)] },
      {
        ...empty,
        backup: {
          ...opsStatusSample.backup,
          lastBackup: { ...opsStatusSample.backup.lastBackup, dbSha256: 'not-hex' },
        },
      },
      {
        ...empty,
        system: { ...opsStatusSample.system, diskUsedPercent: 101 },
      },
      {
        ...empty,
        actions: {
          pending: 0,
          recent: [{ ...opsStatusSample.actions.recent[0], requestId: 'not-a-uuid' }],
        },
      },
    ]);
  });

  it('一键操作请求/状态样例与非法输入', () => {
    parseSample(AdminOpsActionRequest, { action: 'backup' });
    parseSample(AdminOpsActionRequest, {
      action: 'backup',
      replayOf: '018f0b3c-2222-4c2d-9a3e-1234567890ab',
    });
    parseSample(AdminOpsAction, {
      requestId: '018f0b3c-1111-4c2d-9a3e-1234567890ab',
      action: 'cert-renew',
      status: 'running',
      requestedAt: '2026-11-14T00:00:00Z',
      startedAt: '2026-11-14T00:00:05Z',
      finishedAt: null,
      message: null,
      exitCode: null,
    });
    parseSample(AdminOpsActionParams, { requestId: '018f0b3c-1111-4c2d-9a3e-1234567890ab' });
    expectRejects(AdminOpsActionRequest, [
      { action: 'restore' },
      { action: 'backup', extra: true },
      { action: 'backup', replayOf: '../../etc/passwd' },
      { action: 'backup', replayOf: 'not-a-uuid' },
      {},
    ]);
    expectRejects(AdminOpsActionParams, [
      { requestId: '../../etc/passwd' },
      { requestId: '018f0b3c-1111-4c2d-9a3e-1234567890ab/../x' },
    ]);
    expectRejects(AdminOpsAction, [
      {
        requestId: '018f0b3c-1111-4c2d-9a3e-1234567890ab',
        action: 'backup',
        status: 'done',
        requestedAt: '2026-11-14T00:00:00Z',
        startedAt: null,
        finishedAt: null,
        message: null,
        exitCode: null,
      },
    ]);
  });
});