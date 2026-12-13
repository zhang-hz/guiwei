/**
 * `ops.cleanup` handler 单元测试：媒体 GC/引用对账、保留清理、认证/生命周期清理、管理台 owner 引用
 * 清理、家庭注销到期执行、错误批处理与编排完整性。
 */
import type { JobHandlerContext, MediaServices } from '@guiwei/backend';
import { describe, expect, it } from 'vitest';

import {
  createOpsCleanupHandler,
  type FamilyDeletionCleanupPort,
  type ItemsTrashCleanupPort,
  type OpsAdminOwnerLifecyclePort,
  type OpsRunSettlementPort,
  type SpacesTrashCleanupPort,
} from './ops.js';

interface ProgressRecord {
  readonly stage: string;
  readonly message?: string;
}

/** 假事务执行器：按序列返回 DELETE 行数（默认 0），并记录 SQL/参数供审计断言。 */
function fakeTransaction(rowCounts: number[] = []): {
  readonly query: (sql: string, values?: readonly unknown[]) => Promise<{ rowCount: number }>;
  readonly queries: string[];
  readonly calls: Array<{ readonly sql: string; readonly values: readonly unknown[] }>;
} {
  let index = 0;
  const queries: string[] = [];
  const calls: Array<{ readonly sql: string; readonly values: readonly unknown[] }> = [];
  return {
    async query(sql: string, values?: readonly unknown[]) {
      queries.push(sql);
      calls.push({ sql, values: values ?? [] });
      const rowCount = rowCounts[index] ?? 0;
      index += 1;
      return { rowCount };
    },
    queries,
    calls,
  };
}

/** 假上下文：记录进度与系统事务次数。 */
function fakeContext(
  payload: unknown,
  rowCounts: number[] = [],
): {
  readonly context: JobHandlerContext;
  readonly progress: ProgressRecord[];
  readonly counts: { transactions: number };
  readonly queries: string[];
  readonly calls: Array<{ readonly sql: string; readonly values: readonly unknown[] }>;
} {
  const progress: ProgressRecord[] = [];
  const counts = { transactions: 0 };
  const transaction = fakeTransaction(rowCounts);
  const context = {
    job: {
      id: 'job-1',
      type: 'ops.cleanup',
      payload,
      familyId: null,
      attempts: 1,
      maxAttempts: 2,
      idempotencyKey: 'ops.cleanup:1',
    },
    signal: new AbortController().signal,
    async progress(input: ProgressRecord) {
      progress.push(input);
    },
    async withTransaction<T>(work: (tx: never) => Promise<T>): Promise<T> {
      counts.transactions += 1;
      return work(transaction as never);
    },
    async withFamilyTransaction() {
      throw new Error('ops.cleanup 为系统任务，不应使用家庭事务');
    },
    logger: { info() {}, warn() {}, error() {}, debug() {} } as never,
  } as unknown as JobHandlerContext;
  return { context, progress, counts, queries: transaction.queries, calls: transaction.calls };
}

interface FakeMediaServices {
  readonly services: MediaServices;
  readonly itemsTrash: ItemsTrashCleanupPort;
  readonly runSettlement: OpsRunSettlementPort;
  readonly adminOwnerLifecycle: OpsAdminOwnerLifecyclePort;
  readonly familyDeletion: FamilyDeletionCleanupPort;
  readonly spacesTrash: SpacesTrashCleanupPort;
  readonly counts: {
    gc: number;
    reconcile: number;
    purge: number;
    adminImport: number;
    exportRetention: number;
    familyDeletion: number;
    spacesTrash: number;
  };
  readonly deletedObjects: string[];
}

/** 假 Run 收敛端口：记录 TTL/残留清理调用次数。 */
function fakeRunSettlement(): {
  readonly port: OpsRunSettlementPort;
  readonly counts: { expire: number; residue: number };
} {
  const counts = { expire: 0, residue: 0 };
  return {
    counts,
    port: {
      async expireWaitingHuman() {
        counts.expire += 1;
        return { expired: 0, hasMore: false };
      },
      async settleTerminalResidue() {
        counts.residue += 1;
        return { converged: 0, hasMore: false };
      },
    },
  };
}

/** 假媒体服务与回收站清理端口（记录调用次数）。 */
function fakeServices(
  purgeResults: ReadonlyArray<{ purged: number; hasMore: boolean }> = [{ purged: 0, hasMore: false }],
  reconcileResult: { readonly deleted: number; readonly protectedRunAssets: number } = {
    deleted: 5,
    protectedRunAssets: 0,
  },
): FakeMediaServices {
  const counts = {
    gc: 0,
    reconcile: 0,
    purge: 0,
    adminImport: 0,
    exportRetention: 0,
    familyDeletion: 0,
    spacesTrash: 0,
  };
  const deletedObjects: string[] = [];
  let purgeIndex = 0;
  const services = {
    gc: {
      async run() {
        counts.gc += 1;
        return { expiredSessions: 1, cleanedTempDirs: 2, purgedFiles: 3, deletedOrphanObjects: 4 };
      },
    },
    access: {
      async reconcileReferences() {
        counts.reconcile += 1;
        return { ...reconcileResult };
      },
    },
    store: {
      async deleteObject(storageKey: string) {
        deletedObjects.push(storageKey);
      },
    },
  } as unknown as MediaServices;
  const itemsTrash: ItemsTrashCleanupPort = {
    async purgeBatch() {
      counts.purge += 1;
      const result = purgeResults[Math.min(purgeIndex, purgeResults.length - 1)] ?? {
        purged: 0,
        hasMore: false,
      };
      purgeIndex += 1;
      return result;
    },
  };
  const spacesTrash: SpacesTrashCleanupPort = {
    async purgeBatch() {
      counts.spacesTrash += 1;
      return { purgedCabinets: 1, purgedContainers: 1, skippedBlocked: 0, hasMore: false };
    },
  };
  const adminOwnerLifecycle: OpsAdminOwnerLifecyclePort = {
    async expireImportUploads() {
      counts.adminImport += 1;
      return { expired: 1, releasedRefs: 1, releasedFiles: 1, hasMore: false };
    },
    async expireExportArchives() {
      counts.exportRetention += 1;
      return {
        expired: 1,
        releasedRefs: 1,
        releasedFiles: 1,
        staleFailed: 0,
        pruned: 0,
        hasMore: false,
      };
    },
  };
  const familyDeletion: FamilyDeletionCleanupPort = {
    async deleteBatch() {
      counts.familyDeletion += 1;
      return {
        skipped: false,
        deletedFamilies: 1,
        deletedUsers: 1,
        mediaStorageKeys: ['objects/aa/bb/example.bin'],
        hasMore: false,
      };
    },
  };
  return {
    services,
    itemsTrash,
    runSettlement: fakeRunSettlement().port,
    adminOwnerLifecycle,
    familyDeletion,
    spacesTrash,
    counts,
    deletedObjects,
  };
}

describe('createOpsCleanupHandler', () => {
  it('默认目标执行媒体 GC/引用对账、三类保留清理与回收站清理，并上报进度/结果', async () => {
    const fake = fakeServices();
    const settlement = fakeRunSettlement();
    const handler = createOpsCleanupHandler({
      services: fake.services,
      itemsTrash: fake.itemsTrash,
      runSettlement: settlement.port,
      adminOwnerLifecycle: fake.adminOwnerLifecycle,
      familyDeletion: fake.familyDeletion,
      spacesTrash: fake.spacesTrash,
    });
    const harness = fakeContext({});
    const result = await handler(harness.context);
    expect(result).toMatchObject({
      result: {
        targets: [
          'media-expired',
          'media-references',
          'jobs-retention',
          'runs-retention',
          'idempotency-retention',
          'auth-throttle',
          'auth-pair',
          'lifecycle-expired',
          'admin-import',
          'export-retention',
          'items-trash',
          'spaces-trash',
          'family-deletion',
          'notifications-retention',
          'audit-retention',
          'history-retention',
          'render-retention',
          'model-library',
        ],
        reconciledFiles: 5,
        reconciledRunProtectedAssets: 0,
        media: { expiredSessions: 1, cleanedTempDirs: 2, purgedFiles: 3, deletedOrphanObjects: 4 },
        jobsRetention: { deleted: 0, batches: 1 },
        waitingHumanTtl: { deleted: 0, batches: 1 },
        runSettlement: { deleted: 0, batches: 1 },
        runsRetention: { deleted: 0, batches: 1 },
        idempotencyRetention: { deleted: 0, batches: 1 },
        authThrottle: { deleted: 0, batches: 1 },
        authPair: { deleted: 0, batches: 1 },
        lifecycleExpired: {
          auth_challenges: { deleted: 0, batches: 1 },
          sessions: { deleted: 0, batches: 1 },
          upload_sessions: { deleted: 0, batches: 1 },
          catalog_lookup_cache: { deleted: 0, batches: 1 },
          ai_cache: { deleted: 0, batches: 1 },
          invitations: { deleted: 0, batches: 1 },
          account_recovery_grants: { deleted: 0, batches: 1 },
        },
        adminImport: { expired: 1, releasedRefs: 1, releasedFiles: 1, batches: 1 },
        exportRetention: { expired: 1, releasedRefs: 1, releasedFiles: 1, staleFailed: 0, pruned: 0, batches: 1 },
        itemsTrash: { deleted: 0, batches: 1 },
        spacesTrash: { purgedCabinets: 1, purgedContainers: 1, skippedBlocked: 0, batches: 1 },
        familyDeletion: {
          skipped: false,
          deletedFamilies: 1,
          deletedUsers: 1,
          mediaObjects: 1,
          mediaObjectFailures: 0,
          batches: 1,
        },
        notificationsRetention: { deleted: 0, batches: 1 },
        auditRetention: { deleted: 0, batches: 1 },
        historyRetention: {
          item_moves: { deleted: 0, batches: 1 },
          stock_logs: { deleted: 0, batches: 1 },
          borrow_records: { deleted: 0, batches: 1 },
          ai_usage: { deleted: 0, batches: 1 },
          files: { deleted: 0, batches: 1 },
        },
        renderRetention: {
          clay_render_tasks: { deleted: 0, batches: 1 },
          clay_render_clients: { deleted: 0, batches: 1 },
        },
        modelLibraryRetention: {
          model_runs: { deleted: 0, batches: 1 },
          model_targets: { deleted: 0, batches: 1 },
          model_batches: { deleted: 0, batches: 1 },
        },
      },
    });
    expect(fake.counts.gc).toBe(1);
    expect(fake.counts.adminImport).toBe(1);
    expect(fake.counts.exportRetention).toBe(1);
    expect(fake.counts.familyDeletion).toBe(1);
    expect(fake.deletedObjects).toEqual(['objects/aa/bb/example.bin']);
    expect(fake.counts.reconcile).toBe(1);
    expect(fake.counts.purge).toBe(1);
    expect(harness.progress.map((entry) => entry.stage)).toEqual([
      'cleanup',
      'runs-waiting-ttl',
      'runs-settlement',
      'runs-retention',
      'jobs-retention',
      'idempotency-retention',
      'auth-throttle',
      'auth-pair',
      'lifecycle-expired:auth_challenges',
      'lifecycle-expired:sessions',
      'lifecycle-expired:upload_sessions',
      'lifecycle-expired:catalog_lookup_cache',
      'lifecycle-expired:ai_cache',
      'lifecycle-expired:invitations',
      'lifecycle-expired:account_recovery_grants',
      'admin-import',
      'export-retention',
      'items-trash',
      'spaces-trash',
      'family-deletion',
      'notifications-retention',
      'audit-retention',
      'history-retention:item_moves',
      'history-retention:stock_logs',
      'history-retention:borrow_records',
      'history-retention:ai_usage',
      'history-retention:files',
      'render-retention:clay_render_tasks',
      'render-retention:clay_render_clients',
      'model-library:model_runs',
      'model-library:model_targets',
      'model-library:model_batches',
      // 逐 target 写 job_events（编排完整性可观测；18 个目标各一条）。
      'cleanup',
      'cleanup',
      'cleanup',
      'cleanup',
      'cleanup',
      'cleanup',
      'cleanup',
      'cleanup',
      'cleanup',
      'cleanup',
      'cleanup',
      'cleanup',
      'cleanup',
      'cleanup',
      'cleanup',
      'cleanup',
      'cleanup',
      'cleanup',
      'done',
    ]);
    expect(settlement.counts).toEqual({ expire: 1, residue: 1 });
    expect(harness.counts.transactions).toBe(27);
    expect(harness.queries.some((sql) => sql.includes('auth_login_attempts'))).toBe(true);
    expect(harness.queries.some((sql) => sql.includes('auth_pair_requests'))).toBe(true);
    expect(harness.queries.some((sql) => sql.includes('INSERT INTO audit_logs'))).toBe(false);
  });

  it('回收站清理按批循环：满批继续直到 hasMore=false 或 maxBatches', async () => {
    const fake = fakeServices([
      { purged: 2, hasMore: true },
      { purged: 1, hasMore: false },
    ]);
    const handler = createOpsCleanupHandler({
      services: fake.services,
      itemsTrash: fake.itemsTrash,
      retention: { batchLimit: 2, maxBatches: 5 },
    });
    const result = await handler(fakeContext({ targets: ['items-trash'] }).context);
    expect(result).toMatchObject({ result: { itemsTrash: { deleted: 3, batches: 2 } } });
    expect(fake.counts.purge).toBe(2);
  });

  it('保留清理按批循环：未满批即停，满批继续直到空批或 maxBatches', async () => {
    const fake = fakeServices();
    const handler = createOpsCleanupHandler({
      services: fake.services,
      retention: { batchLimit: 2, maxBatches: 5 },
    });
    // 目标只跑 jobs-retention：第一批 2 行（满批）→ 第二批 0 行停。
    const result = await handler(fakeContext({ targets: ['jobs-retention'] }, [2, 0]).context);
    expect(result).toMatchObject({ result: { targets: ['jobs-retention'], jobsRetention: { deleted: 2, batches: 2 } } });
  });

  it('认证限流过期行按批清理，有删除时写一条脱敏审计', async () => {
    const fake = fakeServices();
    const handler = createOpsCleanupHandler({
      services: fake.services,
      retention: { batchLimit: 2, maxBatches: 5 },
    });
    const harness = fakeContext({ targets: ['auth-throttle'] }, [2, 0]);
    const result = await handler(harness.context);
    expect(result).toMatchObject({
      result: { targets: ['auth-throttle'], authThrottle: { deleted: 2, batches: 2 } },
    });
    expect(harness.counts.transactions).toBe(2);
    expect(harness.queries.some((sql) => sql.includes('auth_login_attempts'))).toBe(true);
    expect(harness.queries.some((sql) => sql.includes('INSERT INTO audit_logs'))).toBe(true);
    expect(harness.queries.join('\n')).not.toMatch(/password|token|recovery/iu);
  });

  it('有界数据过期行按表分批清理，有删除时写脱敏审计（仅表名/行数/批次）', async () => {
    const fake = fakeServices();
    const handler = createOpsCleanupHandler({
      services: fake.services,
      retention: { batchLimit: 2, maxBatches: 5 },
    });
    // auth_challenges 第一批删 1 行（< 批上限即停）；其余表 0 行。
    const harness = fakeContext({ targets: ['lifecycle-expired'] }, [1, 0]);
    const result = await handler(harness.context);
    expect(result).toMatchObject({
      result: {
        targets: ['lifecycle-expired'],
        lifecycleExpired: {
          auth_challenges: { deleted: 1, batches: 1 },
          sessions: { deleted: 0, batches: 1 },
          upload_sessions: { deleted: 0, batches: 1 },
          catalog_lookup_cache: { deleted: 0, batches: 1 },
          ai_cache: { deleted: 0, batches: 1 },
          invitations: { deleted: 0, batches: 1 },
          account_recovery_grants: { deleted: 0, batches: 1 },
        },
      },
    });
    expect(harness.counts.transactions).toBe(7);
    expect(harness.queries.some((sql) => sql.includes('DELETE FROM auth_challenges'))).toBe(true);
    expect(harness.queries.some((sql) => sql.includes('DELETE FROM sessions'))).toBe(true);
    expect(harness.queries.some((sql) => sql.includes('DELETE FROM ai_cache'))).toBe(true);
    expect(harness.queries.some((sql) => sql.includes('DELETE FROM invitations'))).toBe(true);
    expect(harness.queries.some((sql) => sql.includes('DELETE FROM account_recovery_grants'))).toBe(true);
    expect(harness.queries.some((sql) => sql.includes('INSERT INTO audit_logs'))).toBe(true);
    // 审计摘要只含表名/删除行数/批次，不含密码/令牌/恢复码等敏感字段值（表名 account_recovery_grants 除外）。
    expect(harness.queries.join('\n')).not.toMatch(/password|token_hash|recovery_code|secret/iu);
  });

  it('media-references 保护非终态 Run 资产：结果与进度带上保护数量', async () => {
    const fake = fakeServices(undefined, { deleted: 1, protectedRunAssets: 3 });
    const handler = createOpsCleanupHandler({ services: fake.services });
    const harness = fakeContext({ targets: ['media-references'] });
    const result = await handler(harness.context);
    expect(result).toMatchObject({
      result: { targets: ['media-references'], reconciledFiles: 1, reconciledRunProtectedAssets: 3 },
    });
    expect(harness.progress.some((entry) => entry.message?.includes('保留 3 个非终态 Run 资产'))).toBe(true);
  });

  it('只执行 payload 指定的目标（子集按常量顺序）', async () => {
    const fake = fakeServices();
    const handler = createOpsCleanupHandler({ services: fake.services });
    const result = await handler(fakeContext({ targets: ['media-references'] }).context);
    expect(fake.counts.gc).toBe(0);
    expect(fake.counts.reconcile).toBe(1);
    expect(result).toMatchObject({ result: { targets: ['media-references'], reconciledFiles: 5 } });
  });

  it('未知目标 fail-closed（不再静默 skippedTargets）', async () => {
    const fake = fakeServices();
    const handler = createOpsCleanupHandler({ services: fake.services });
    await expect(
      handler(fakeContext({ targets: ['media-references', 'retention.sessions'] }).context),
    ).rejects.toMatchObject({ code: 'OPS_CLEANUP_TARGET_INVALID', retryable: false });
  });

  it('runs-retention 缺 Run 收敛端口时失败（不静默跳过中间态收敛）', async () => {
    const fake = fakeServices();
    const handler = createOpsCleanupHandler({ services: fake.services });
    await expect(handler(fakeContext({ targets: ['runs-retention'] }).context)).rejects.toMatchObject({
      code: 'OPS_CLEANUP_PORT_MISSING',
      retryable: false,
    });
  });

  it('items-trash 缺回收站端口时失败（不静默跳过物理删除）', async () => {
    const fake = fakeServices();
    const handler = createOpsCleanupHandler({ services: fake.services });
    await expect(handler(fakeContext({ targets: ['items-trash'] }).context)).rejects.toMatchObject({
      code: 'OPS_CLEANUP_PORT_MISSING',
      retryable: false,
    });
  });

  it('admin-import 按批循环释放导入上传 owner（满批继续直到 hasMore=false）', async () => {
    const fake = fakeServices();
    let calls = 0;
    const handler = createOpsCleanupHandler({
      services: fake.services,
      retention: { batchLimit: 2, maxBatches: 5 },
      adminOwnerLifecycle: {
        async expireImportUploads() {
          calls += 1;
          return calls === 1
            ? { expired: 2, releasedRefs: 2, releasedFiles: 1, hasMore: true }
            : { expired: 0, releasedRefs: 0, releasedFiles: 0, hasMore: false };
        },
        async expireExportArchives() {
          throw new Error('admin-import 目标不应调用导出清理');
        },
      },
    });
    const harness = fakeContext({ targets: ['admin-import'] });
    const result = await handler(harness.context);
    expect(result).toMatchObject({
      result: {
        targets: ['admin-import'],
        adminImport: { expired: 2, releasedRefs: 2, releasedFiles: 1, batches: 2 },
      },
    });
    expect(calls).toBe(2);
    expect(harness.progress.map((entry) => entry.stage)).toContain('admin-import');
  });

  it('export-retention 按批循环并上报长期 processing 置 failed 数', async () => {
    const fake = fakeServices();
    const handler = createOpsCleanupHandler({
      services: fake.services,
      adminOwnerLifecycle: {
        async expireImportUploads() {
          throw new Error('export-retention 目标不应调用导入清理');
        },
        async expireExportArchives() {
          return {
            expired: 3,
            releasedRefs: 3,
            releasedFiles: 2,
            staleFailed: 1,
            pruned: 2,
            hasMore: false,
          };
        },
      },
    });
    const result = await handler(fakeContext({ targets: ['export-retention'] }).context);
    expect(result).toMatchObject({
      result: {
        targets: ['export-retention'],
        exportRetention: { expired: 3, releasedRefs: 3, releasedFiles: 2, staleFailed: 1, pruned: 2, batches: 1 },
      },
    });
  });

  it('family-deletion 在事务提交后删除媒体对象，失败计数但任务不中断（GC 孤儿兜底）', async () => {
    const fake = fakeServices();
    const deleted: string[] = [];
    const handler = createOpsCleanupHandler({
      services: {
        ...fake.services,
        store: {
          async deleteObject(storageKey: string) {
            if (storageKey.endsWith('missing.bin')) throw new Error('对象不存在');
            deleted.push(storageKey);
          },
        },
      } as unknown as MediaServices,
      familyDeletion: {
        async deleteBatch() {
          return {
            skipped: false,
            deletedFamilies: 1,
            deletedUsers: 2,
            mediaStorageKeys: ['objects/aa/bb/ok.bin', 'objects/cc/dd/missing.bin'],
            hasMore: false,
          };
        },
      },
    });
    const harness = fakeContext({ targets: ['family-deletion'] });
    const result = await handler(harness.context);
    expect(result).toMatchObject({
      result: {
        targets: ['family-deletion'],
        familyDeletion: {
          deletedFamilies: 1,
          deletedUsers: 2,
          mediaObjects: 1,
          mediaObjectFailures: 1,
          batches: 1,
        },
      },
    });
    expect(deleted).toEqual(['objects/aa/bb/ok.bin']);
  });

  it('spaces-trash 按批循环并上报被 RESTRICT 阻塞跳过数（绝不强删）', async () => {
    const fake = fakeServices();
    let calls = 0;
    const handler = createOpsCleanupHandler({
      services: fake.services,
      retention: { batchLimit: 2, maxBatches: 5 },
      spacesTrash: {
        async purgeBatch() {
          calls += 1;
          return calls === 1
            ? { purgedCabinets: 1, purgedContainers: 0, skippedBlocked: 1, hasMore: true }
            : { purgedCabinets: 0, purgedContainers: 1, skippedBlocked: 0, hasMore: false };
        },
      },
    });
    const harness = fakeContext({ targets: ['spaces-trash'] });
    const result = await handler(harness.context);
    expect(result).toMatchObject({
      result: {
        targets: ['spaces-trash'],
        spacesTrash: { purgedCabinets: 1, purgedContainers: 1, skippedBlocked: 1, batches: 2 },
      },
    });
    expect(calls).toBe(2);
  });

  it('family-deletion 开关/备份门未开启时显式 skipped（目标仍被编排，不静默失守）', async () => {
    const fake = fakeServices();
    let batches = 0;
    const handler = createOpsCleanupHandler({
      services: fake.services,
      familyDeletion: {
        async deleteBatch() {
          batches += 1;
          return {
            skipped: true,
            skipReason: 'disabled',
            deletedFamilies: 0,
            deletedUsers: 0,
            mediaStorageKeys: [],
            hasMore: false,
          };
        },
      },
    });
    const harness = fakeContext({ targets: ['family-deletion'] });
    const result = await handler(harness.context);
    expect(result).toMatchObject({
      result: {
        targets: ['family-deletion'],
        familyDeletion: {
          skipped: true,
          skipReason: 'disabled',
          deletedFamilies: 0,
          deletedUsers: 0,
          mediaObjects: 0,
          batches: 1,
        },
      },
    });
    expect(batches).toBe(1);
    expect(harness.progress.some((entry) => entry.message?.includes('备份门未开启'))).toBe(true);
  });

  it('admin-import / export-retention / family-deletion 缺端口时失败（不静默跳过）', async () => {
    const fake = fakeServices();
    const handler = createOpsCleanupHandler({ services: fake.services });
    for (const target of ['admin-import', 'export-retention', 'spaces-trash', 'family-deletion']) {
      await expect(handler(fakeContext({ targets: [target] }).context)).rejects.toMatchObject({
        code: 'OPS_CLEANUP_PORT_MISSING',
        retryable: false,
      });
    }
  });

  it('notifications-retention 按批清理并写 ops.notifications.cleanup 审计（含删除计数/批次）', async () => {
    const fake = fakeServices();
    const handler = createOpsCleanupHandler({
      services: fake.services,
      retention: { batchLimit: 2, maxBatches: 5 },
    });
    const harness = fakeContext({ targets: ['notifications-retention'] }, [2, 0]);
    const result = await handler(harness.context);
    expect(result).toMatchObject({
      result: { targets: ['notifications-retention'], notificationsRetention: { deleted: 2, batches: 2 } },
    });
    expect(harness.queries.some((sql) => sql.includes('DELETE FROM notifications'))).toBe(true);
    const auditCall = harness.calls.find((call) => call.sql.includes('INSERT INTO audit_logs'));
    expect(auditCall).toBeDefined();
    expect(auditCall!.values).toContain('ops.notifications.cleanup');
    expect(auditCall!.values).toContain('notifications');
    expect(harness.counts.transactions).toBe(2);
  });

  it('audit-retention 按批清理超期审计并写 ops.audit.cleanup 审计，删除计数可观测', async () => {
    const fake = fakeServices();
    const handler = createOpsCleanupHandler({
      services: fake.services,
      retention: { batchLimit: 2, maxBatches: 5 },
    });
    const harness = fakeContext({ targets: ['audit-retention'] }, [1, 0]);
    const result = await handler(harness.context);
    expect(result).toMatchObject({
      result: { targets: ['audit-retention'], auditRetention: { deleted: 1, batches: 1 } },
    });
    expect(harness.queries.filter((sql) => sql.includes('DELETE FROM audit_logs'))).toHaveLength(1);
    const auditCall = harness.calls.find((call) => call.sql.includes('INSERT INTO audit_logs'));
    expect(auditCall).toBeDefined();
    expect(auditCall!.values).toContain('ops.audit.cleanup');
    expect(auditCall!.values).toContain('audit_logs');
  });

  it('history-retention 逐表清理：移动/流水/借还/AI 用量/purged 文件行，按表写审计', async () => {
    const fake = fakeServices();
    const handler = createOpsCleanupHandler({ services: fake.services });
    // 第一张表（item_moves）删 3 行后不足默认批上限 500，其余表 0 行。
    const harness = fakeContext({ targets: ['history-retention'] }, [3]);
    const result = await handler(harness.context);
    expect(result).toMatchObject({
      result: {
        targets: ['history-retention'],
        historyRetention: {
          item_moves: { deleted: 3, batches: 1 },
          stock_logs: { deleted: 0, batches: 1 },
          borrow_records: { deleted: 0, batches: 1 },
          ai_usage: { deleted: 0, batches: 1 },
          files: { deleted: 0, batches: 1 },
        },
      },
    });
    for (const table of ['item_moves', 'stock_logs', 'borrow_records', 'ai_usage', 'files']) {
      expect(harness.queries.some((sql) => sql.includes(`DELETE FROM ${table}`))).toBe(true);
    }
    // 只有有删除的表写审计（item_moves）：摘要含表名与删除数。
    const auditCalls = harness.calls.filter((call) => call.sql.includes('INSERT INTO audit_logs'));
    expect(auditCalls).toHaveLength(1);
    expect(auditCalls[0]!.values).toContain('ops.history.cleanup');
    expect(auditCalls[0]!.values).toContain('item_moves');
  });

  it('model-library 清理终态运行/target/batch 且不写业务审计', async () => {
    const fake = fakeServices();
    const handler = createOpsCleanupHandler({ services: fake.services });
    const harness = fakeContext({ targets: ['model-library'] }, [2, 0, 1]);
    const result = await handler(harness.context);
    expect(result).toMatchObject({
      result: {
        targets: ['model-library'],
        modelLibraryRetention: {
          model_runs: { deleted: 2, batches: 1 },
          model_targets: { deleted: 0, batches: 1 },
          model_batches: { deleted: 1, batches: 1 },
        },
      },
    });
    expect(harness.queries.some((sql) => sql.includes('DELETE FROM model_runs'))).toBe(true);
    expect(harness.queries.some((sql) => sql.includes('DELETE FROM model_targets'))).toBe(true);
    expect(harness.queries.some((sql) => sql.includes('DELETE FROM model_batches'))).toBe(true);
    expect(harness.queries.some((sql) => sql.includes('SET registered_by_run_id = NULL'))).toBe(true);
    expect(harness.queries.some((sql) => sql.includes('SET batch_id = NULL'))).toBe(true);
    // 设计 §6.2：工作台清理不写业务审计（只写逐目标 job progress/job_events）。
    expect(harness.queries.some((sql) => sql.includes('INSERT INTO audit_logs'))).toBe(false);
  });

  it('render-retention 清理终态任务与离线客户端并写 ops.render.cleanup 审计', async () => {
    const fake = fakeServices();
    const handler = createOpsCleanupHandler({ services: fake.services });
    const harness = fakeContext({ targets: ['render-retention'] }, [2, 0]);
    const result = await handler(harness.context);
    expect(result).toMatchObject({
      result: {
        targets: ['render-retention'],
        renderRetention: {
          clay_render_tasks: { deleted: 2, batches: 1 },
          clay_render_clients: { deleted: 0, batches: 1 },
        },
      },
    });
    expect(harness.queries.some((sql) => sql.includes('DELETE FROM clay_render_tasks'))).toBe(true);
    expect(harness.queries.some((sql) => sql.includes('DELETE FROM clay_render_clients'))).toBe(true);
    const auditCall = harness.calls.find((call) => call.sql.includes('INSERT INTO audit_logs'));
    expect(auditCall).toBeDefined();
    expect(auditCall!.values).toContain('ops.render.cleanup');
  });
});
