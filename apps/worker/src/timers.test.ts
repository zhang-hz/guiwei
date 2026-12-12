/**
 * Worker 内置定时器单元测试：注册开关、周期、入队类型/payload/幂等键、家庭分批。
 */
import type { JobsService, UnitOfWork } from '@guiwei/backend';
import { OPS_CLEANUP_TARGETS } from '@guiwei/backend';
import { describe, expect, it } from 'vitest';

import type { WorkerSchedulerDefinition } from '@guiwei/backend';

import {
  createBuiltinSchedulers,
  DEFAULT_MEDIA_GC_INTERVAL_MS,
  DEFAULT_OPS_CLEANUP_INTERVAL_MS,
  DEFAULT_SEARCH_REINDEX_INTERVAL_MS,
  primeBuiltinSchedulers,
} from './timers.js';

interface RecordedEnqueue {
  readonly type: string;
  readonly payload: Readonly<Record<string, unknown>>;
  readonly idempotencyKey: string | undefined;
  readonly familyId: string | null | undefined;
}

/** 假依赖：记录入队，系统事务直接执行回调。 */
function fakeDeps(indexed: ReadonlyArray<{ readonly familyId: string; readonly itemIds: readonly string[] }> = []) {
  const calls: RecordedEnqueue[] = [];
  const jobs = {
    async enqueue(
      _tx: unknown,
      input: {
        type: string;
        payload: Readonly<Record<string, unknown>>;
        idempotencyKey?: string;
        familyId?: string | null;
      },
    ) {
      calls.push({
        type: input.type,
        payload: input.payload,
        idempotencyKey: input.idempotencyKey,
        familyId: input.familyId,
      });
      return {};
    },
  } as unknown as JobsService;
  const uow = {
    async runSystem(_options: unknown, work: (tx: unknown) => Promise<unknown>) {
      return work({});
    },
  } as unknown as UnitOfWork;
  return { calls, jobs, uow, listIndexedFamilies: async () => indexed };
}

/** 按 id 查找定时器。 */
function findScheduler(schedulers: WorkerSchedulerDefinition[], id: string): WorkerSchedulerDefinition {
  const scheduler = schedulers.find((entry) => entry.id === id);
  if (scheduler === undefined) throw new Error(`missing scheduler ${id}`);
  return scheduler;
}

describe('createBuiltinSchedulers', () => {
  it('开关关闭返回空；开启注册 media.gc/ops.cleanup/search.reindex 与默认周期', () => {
    const deps = fakeDeps();
    expect(createBuiltinSchedulers({ ...deps, enabled: false })).toEqual([]);
    const schedulers = createBuiltinSchedulers({ ...deps, enabled: true });
    expect(schedulers.map((entry) => entry.id)).toEqual(['media.gc', 'ops.cleanup', 'search.reindex']);
    expect(schedulers.map((entry) => entry.intervalMs)).toEqual([
      DEFAULT_MEDIA_GC_INTERVAL_MS,
      DEFAULT_OPS_CLEANUP_INTERVAL_MS,
      DEFAULT_SEARCH_REINDEX_INTERVAL_MS,
    ]);
  });

  it('media.gc/ops.cleanup 以时间片为幂等键入队系统任务', async () => {
    const deps = fakeDeps();
    const schedulers = createBuiltinSchedulers({ ...deps, enabled: true });
    await findScheduler(schedulers, 'media.gc').enqueue({
      slotKey: 'media.gc:100',
      idempotencyKey: 'media.gc:100',
    });
    await findScheduler(schedulers, 'ops.cleanup').enqueue({
      slotKey: 'ops.cleanup:200',
      idempotencyKey: 'ops.cleanup:200',
    });
    expect(deps.calls).toEqual([
      { type: 'media.gc', payload: { slice: 'media.gc:100' }, idempotencyKey: 'media.gc:100', familyId: undefined },
      {
        type: 'ops.cleanup',
        payload: {
          // G-01 回归：每日编排必须覆盖全部已实现目标（18/18），不能只调度子集。
          targets: [...OPS_CLEANUP_TARGETS],
          slice: 'ops.cleanup:200',
        },
        idempotencyKey: 'ops.cleanup:200',
        familyId: undefined,
      },
    ]);
  });

  it('ops.cleanup 编排目标 = 已实现目标全集（18/18，含 lifecycle/auth-pair/auth-throttle/items-trash/spaces-trash/owner/注销/保留期清理/model-library）', async () => {
    const deps = fakeDeps();
    const schedulers = createBuiltinSchedulers({ ...deps, enabled: true });
    await findScheduler(schedulers, 'ops.cleanup').enqueue({
      slotKey: 'ops.cleanup:1',
      idempotencyKey: 'ops.cleanup:1',
    });
    const cleanup = deps.calls.find((call) => call.type === 'ops.cleanup');
    expect(cleanup?.payload['targets']).toEqual([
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
    ]);
    expect(new Set(cleanup?.payload['targets'] as string[])).toEqual(new Set(OPS_CLEANUP_TARGETS));
  });

  it('search.reindex 按家庭入队并对 >500 条分批', async () => {
    const deps = fakeDeps([
      { familyId: 'family-a', itemIds: Array.from({ length: 1_201 }, (_, index) => `item-${index}`) },
      { familyId: 'family-b', itemIds: ['item-x'] },
    ]);
    const schedulers = createBuiltinSchedulers({ ...deps, enabled: true });
    await findScheduler(schedulers, 'search.reindex').enqueue({
      slotKey: 'search.reindex:300',
      idempotencyKey: 'search.reindex:300',
    });
    expect(deps.calls).toHaveLength(4);
    expect(deps.calls.map((call) => call.familyId)).toEqual(['family-a', 'family-a', 'family-a', 'family-b']);
    expect(deps.calls.map((call) => (call.payload['itemIds'] as readonly string[]).length)).toEqual([500, 500, 201, 1]);
    expect(deps.calls[0]?.idempotencyKey).toBe('search.reindex:300:family-a:0');
    expect(deps.calls[3]?.idempotencyKey).toBe('search.reindex:300:family-b:0');
    expect(deps.calls.every((call) => call.type === 'search.reindex.family')).toBe(true);
  });

  it('同一时间片重复触发由幂等键吸收（模拟 jobs 侧去重）', async () => {
    const deps = fakeDeps();
    const seen = new Map<string, RecordedEnqueue>();
    const jobs = {
      async enqueue(_tx: unknown, input: RecordedEnqueue) {
        const key = `${input.familyId ?? 'system'}:${input.idempotencyKey ?? ''}`;
        if (!seen.has(key)) seen.set(key, input);
        return {};
      },
    } as unknown as JobsService;
    const schedulers = createBuiltinSchedulers({ ...deps, jobs, enabled: true });
    const media = findScheduler(schedulers, 'media.gc');
    const context = { slotKey: 'media.gc:8', idempotencyKey: 'media.gc:8' };
    await media.enqueue(context);
    await media.enqueue(context);
    expect(seen.size).toBe(1);
  });

  it('primeBuiltinSchedulers 启动时每类各触发一次', async () => {
    const deps = fakeDeps([{ familyId: 'family-a', itemIds: ['item-1'] }]);
    const schedulers = createBuiltinSchedulers({ ...deps, enabled: true });
    await primeBuiltinSchedulers(schedulers);
    expect(deps.calls.map((call) => call.type).sort()).toEqual(['media.gc', 'ops.cleanup', 'search.reindex.family']);
  });
});
