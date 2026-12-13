/**
 * 检索 Worker handler：`search.index.item`（单条重建）与 `search.reindex.family`（批量重建骨架）。
 *
 * 职责：家庭任务用 `withFamilyTransaction` 打开家庭作用域短事务，经 IndexService 从 items 投影
 * upsert/删除 `item_search_index`（itemVersion 幂等）；系统任务（reindex）用系统事务按传入 itemIds 批量；
 * 失败只影响当前任务，不阻塞业务写（items 写事务只入队）。
 *
 * 权威文档：`data-and-api.md` §7.9；backend.md §7.5；ADR-161。
 */
import {
  createIndexService,
  type ClaimedJob,
  type IndexService,
  JobExecutionError,
  type JobHandler,
  type JobHandlerContext,
  type JobHandlerResult,
  type ItemProjectionReader,
} from '@guiwei/backend';

/** 检索 handler 装配选项。 */
export interface SearchHandlerOptions {
  /** items 投影读取器（Worker 组合根注入）。 */
  readonly items: ItemProjectionReader;
}

/** 读取 `search.index.item` payload。 */
function readIndexPayload(job: ClaimedJob): { itemId: string; itemVersion: number } {
  const payload = job.payload;
  if (typeof payload !== 'object' || payload === null) {
    throw new JobExecutionError({ code: 'SEARCH_PAYLOAD_INVALID', message: '任务 payload 为空', retryable: false });
  }
  const record = payload as Record<string, unknown>;
  const itemId = record['itemId'];
  const itemVersion = record['itemVersion'];
  if (typeof itemId !== 'string' || itemId.length === 0) {
    throw new JobExecutionError({ code: 'SEARCH_PAYLOAD_INVALID', message: 'payload.itemId 非法', retryable: false });
  }
  if (typeof itemVersion !== 'number' || !Number.isInteger(itemVersion) || itemVersion < 1) {
    throw new JobExecutionError({ code: 'SEARCH_PAYLOAD_INVALID', message: 'payload.itemVersion 非法', retryable: false });
  }
  return { itemId, itemVersion };
}

/**
 * 创建 `search.index.item` handler。
 *
 * @param options 投影读取器。
 * @returns Worker 任务 handler。
 */
export function createSearchIndexHandler(options: SearchHandlerOptions): JobHandler {
  const indexService: IndexService = createIndexService({ items: options.items });
  return async (context: JobHandlerContext): Promise<JobHandlerResult> => {
    const { itemId, itemVersion } = readIndexPayload(context.job);
    const familyId = context.job.familyId;
    if (familyId === null) {
      throw new JobExecutionError({ code: 'SEARCH_PAYLOAD_INVALID', message: '索引任务缺少 familyId', retryable: false });
    }
    await context.progress({ stage: 'indexing', progress: 20, message: '更新检索索引' });
    const action = await context.withFamilyTransaction(familyId, async (tx) =>
      indexService.reindexItem(tx, familyId, itemId, itemVersion),
    );
    await context.progress({ stage: 'done', progress: 100, message: '索引更新完成' });
    return { result: { itemId, action } };
  };
}

/**
 * 创建 `search.reindex.family` 批量重建 handler（骨架：itemIds 由调度/CLI 提供）。
 *
 * @param options 投影读取器。
 * @returns Worker 任务 handler。
 */
export function createSearchReindexFamilyHandler(options: SearchHandlerOptions): JobHandler {
  const indexService: IndexService = createIndexService({ items: options.items });
  return async (context: JobHandlerContext): Promise<JobHandlerResult> => {
    const payload = context.job.payload as { itemIds?: unknown } | null;
    const itemIds = Array.isArray(payload?.itemIds)
      ? payload.itemIds.filter((value): value is string => typeof value === 'string')
      : [];
    const familyId = context.job.familyId;
    if (familyId === null) {
      throw new JobExecutionError({ code: 'SEARCH_PAYLOAD_INVALID', message: '重建任务缺少 familyId', retryable: false });
    }
    if (itemIds.length === 0) {
      return { result: { indexed: 0, note: '未提供 itemIds；完整枚举 API 就绪后由调度生成' } };
    }
    const counts = await context.withFamilyTransaction(familyId, async (tx) =>
      indexService.reindexBatch(tx, familyId, itemIds),
    );
    return { result: { ...counts } };
  };
}

/**
 * 创建全部检索 handler 注册项。
 *
 * @param options 投影读取器。
 * @returns Worker handler 注册项。
 */
export function createSearchHandlerEntries(
  options: SearchHandlerOptions,
): ReadonlyArray<readonly ['search.index.item' | 'search.reindex.family', JobHandler]> {
  return [
    ['search.index.item', createSearchIndexHandler(options)],
    ['search.reindex.family', createSearchReindexFamilyHandler(options)],
  ];
}
