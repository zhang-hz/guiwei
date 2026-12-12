import type {
  AppLogger,
  JobsService,
  UnitOfWork,
  WorkerSchedulerDefinition,
} from '@guiwei/backend';
import { listIndexedItemIdsByFamily, OPS_CLEANUP_TARGETS } from '@guiwei/backend';

/**
 * Worker 内置定时器注册表（backend.md §7.6）。
 *
 * 职责：按周期把系统任务幂等入队——`media.gc`（默认每小时）、`ops.cleanup`（默认每日）、
 * `search.reindex.family`（默认每日，按家庭分批）。定时器只做入队，不做业务处理；幂等键为
 * `type + 时间片`，同一天/同一小时重复触发（多实例、重启）由 `jobs` 幂等键吸收，不需要调度锁。
 *
 * 边界：
 * - 不直接写业务表，全部经 `JobsService.enqueue`；
 * - `search.reindex.family` 的家庭/条目枚举来自 `item_search_index`（搜索自有表）；从未进入索引的
 *   物品无法在此发现，完整枚举待 items 投影枚举端口——届时替换 `listIndexedFamilies` 注入即可；
 * - 环境变量 `WORKER_SCHEDULERS_ENABLED`/`*_INTERVAL_MS` 由组合根传入；测试可整体关闭或注入假枚举。
 *
 * 权威文档：`docs/architecture/implementation/backend.md` §7.5–§7.6；`docs/architecture/backend/jobs-and-events.md` §6。
 *
 * 维护归属：平台域后端（backend-platform）。
 */

/** 检索对账单任务条目上限（避免单任务 payload/事务过大；超出按切片入队）。 */
const REINDEX_CHUNK_SIZE = 500;

/** 定时器注入选项。 */
export interface BuiltinSchedulerOptions {
  /** 事务边界（系统任务入队同事务）。 */
  readonly uow: UnitOfWork;
  /** 任务服务（只用于入队）。 */
  readonly jobs: JobsService;
  /** 日志器。 */
  readonly logger?: AppLogger;
  /** 总开关；默认开启。 */
  readonly enabled?: boolean;
  /** `media.gc` 周期（毫秒），默认 1 小时。 */
  readonly mediaGcIntervalMs?: number;
  /** `ops.cleanup` 周期（毫秒），默认 1 天。 */
  readonly opsCleanupIntervalMs?: number;
  /** `search.reindex.family` 周期（毫秒），默认 1 天。 */
  readonly searchReindexIntervalMs?: number;
  /**
   * 索引对账枚举端口（测试注入）。
   *
   * @returns 家庭及其当前索引中的物品 id；缺省从 `item_search_index` 读取。
   */
  readonly listIndexedFamilies?: () => Promise<
    ReadonlyArray<{ readonly familyId: string; readonly itemIds: readonly string[] }>
  >;
}

/** 默认周期。 */
export const DEFAULT_MEDIA_GC_INTERVAL_MS = 60 * 60 * 1_000;
/** 默认清理周期。 */
export const DEFAULT_OPS_CLEANUP_INTERVAL_MS = 24 * 60 * 60 * 1_000;
/** 默认检索对账周期。 */
export const DEFAULT_SEARCH_REINDEX_INTERVAL_MS = 24 * 60 * 60 * 1_000;

/** 把数组按固定大小切片。 */
function chunk<T>(items: readonly T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let index = 0; index < items.length; index += size) {
    chunks.push(items.slice(index, index + size));
  }
  return chunks;
}

/**
 * 创建内置定时器定义。
 *
 * @param options 事务/任务服务、开关与周期。
 * @returns 已启用的定时器列表；开关关闭时为空数组。
 */
export function createBuiltinSchedulers(options: BuiltinSchedulerOptions): WorkerSchedulerDefinition[] {
  if (options.enabled === false) {
    return [];
  }
  const listIndexedFamilies =
    options.listIndexedFamilies ??
    (async () => {
      const indexed = await options.uow.runSystem(
        { requestId: 'scheduler:search.reindex.list' },
        async (tx) => listIndexedItemIdsByFamily(tx),
      );
      return indexed;
    });

  return [
    {
      id: 'media.gc',
      intervalMs: options.mediaGcIntervalMs ?? DEFAULT_MEDIA_GC_INTERVAL_MS,
      async enqueue(context): Promise<void> {
        await options.uow.runSystem({ requestId: `scheduler:${context.slotKey}` }, async (tx) => {
          await options.jobs.enqueue(tx, {
            type: 'media.gc',
            payload: { slice: context.slotKey },
            idempotencyKey: context.idempotencyKey,
            maxAttempts: 2,
          });
        });
      },
    },
    {
      id: 'ops.cleanup',
      intervalMs: options.opsCleanupIntervalMs ?? DEFAULT_OPS_CLEANUP_INTERVAL_MS,
      async enqueue(context): Promise<void> {
        await options.uow.runSystem({ requestId: `scheduler:${context.slotKey}` }, async (tx) => {
          await options.jobs.enqueue(tx, {
            type: 'ops.cleanup',
            payload: {
              // 清理目标必须覆盖 `OPS_CLEANUP_TARGETS` 全集（唯一事实源）：媒体/保留/认证/生命周期/
              // 回收站；新增目标只改共享常量，禁止定时器另维护子集（历史回归：5/9 导致静默失守）。
              targets: [...OPS_CLEANUP_TARGETS],
              slice: context.slotKey,
            },
            idempotencyKey: context.idempotencyKey,
            maxAttempts: 2,
          });
        });
      },
    },
    {
      id: 'search.reindex',
      intervalMs: options.searchReindexIntervalMs ?? DEFAULT_SEARCH_REINDEX_INTERVAL_MS,
      async enqueue(context): Promise<void> {
        const families = await listIndexedFamilies();
        for (const family of families) {
          const chunks = chunk([...family.itemIds], REINDEX_CHUNK_SIZE);
          for (const [chunkIndex, itemIds] of chunks.entries()) {
            await options.uow.runSystem({ requestId: `scheduler:${context.slotKey}:${family.familyId}` }, async (tx) => {
              await options.jobs.enqueue(tx, {
                type: 'search.reindex.family',
                payload: { itemIds, slice: context.slotKey },
                familyId: family.familyId,
                idempotencyKey: `${context.idempotencyKey}:${family.familyId}:${chunkIndex}`,
                maxAttempts: 2,
              });
            });
          }
        }
      },
    },
  ];
}

/**
 * 启动时立即触发一轮定时器（同一时间片幂等；重启/多实例由 `jobs` 幂等键吸收）。
 *
 * @param schedulers 定时器定义。
 * @param logger 日志器（失败只记录，不阻塞启动）。
 */
export async function primeBuiltinSchedulers(
  schedulers: readonly WorkerSchedulerDefinition[],
  logger?: AppLogger,
): Promise<void> {
  const now = Date.now();
  for (const scheduler of schedulers) {
    const slot = Math.floor(now / scheduler.intervalMs);
    const slotKey = `${scheduler.id}:${slot}`;
    try {
      await scheduler.enqueue({ slotKey, idempotencyKey: slotKey });
    } catch (error: unknown) {
      logger?.warn({ err: error, scheduler: scheduler.id }, '启动时定时器入队失败');
    }
  }
}
