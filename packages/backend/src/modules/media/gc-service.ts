/**
 * 媒体 GC 服务：过期上传清理、陈旧临时文件、孤儿对象与软删文件物理回收。
 *
 * 职责（data-and-api §6.8、media-and-models §5.4）：
 * 1. 过期 open 上传会话 → `expired`；
 * 2. 临时上传目录超过保留期 → 删除；
 * 3. 软删文件超过宽限期且无任何 `file_refs` 引用 → 物理删除对象并标记 purged；
 * 4. 内容寻址对象超过宽限期且无 `files` 行引用（孤儿，如完成事务失败/回滚）→ 删除。
 *
 * 权威文档：`docs/architecture/backend/media-and-models.md` §4「引用与 GC」、§5。ADR-148（派生资产可重建）。
 *
 * 约束：引用保护优先——只在引用数为 0 时删除；孤儿对象需超过宽限期；GC 是幂等系统任务，
 * 单次限量避免长事务；不删除仍有引用的原图/派生资产。
 *
 * 维护归属：平台域后端（backend-platform）。
 */
import type { SqlExecutor } from '../../db/query.js';
import type { UnitOfWork } from '../../db/uow.js';
import type { AppLogger } from '../../observability/logger.js';

import type { MediaStore } from './media-store.js';
import {
  expireOpenUploadSessions,
  listAllStorageKeys,
  listPurgeableFiles,
  markFilePurged,
} from './repository.js';

/** 软删文件物理回收宽限期（毫秒）：7 天（与保留策略一致）。 */
export const PURGE_GRACE_MS = 7 * 24 * 60 * 60 * 1_000;

/** 临时上传目录保留期（毫秒）：24 小时。 */
export const TEMP_RETENTION_MS = 24 * 60 * 60 * 1_000;

/** 孤儿对象宽限期（毫秒）：24 小时（避免误删正在归档的对象）。 */
export const ORPHAN_GRACE_MS = 24 * 60 * 60 * 1_000;

/** 单次 GC 物理清理上限（避免长事务/长任务）。 */
export const MAX_PURGE_PER_RUN = 200;

/** GC 报告。 */
export interface GcReport {
  /** 标记过期的上传会话数。 */
  readonly expiredSessions: number;
  /** 清理的陈旧临时上传目录数。 */
  readonly cleanedTempDirs: number;
  /** 物理回收的软删文件数。 */
  readonly purgedFiles: number;
  /** 删除的孤儿对象数。 */
  readonly deletedOrphanObjects: number;
}

/** GC 服务构造选项。 */
export interface MediaGcServiceOptions {
  /** 事务边界。 */
  readonly uow: UnitOfWork;
  /** 存储端口。 */
  readonly store: MediaStore;
  /** 日志器。 */
  readonly logger?: AppLogger;
  /** 时钟注入。 */
  readonly now?: () => Date;
}

/** 媒体 GC 服务。 */
export class MediaGcService {
  private readonly uow: UnitOfWork;
  private readonly store: MediaStore;
  private readonly logger: AppLogger | undefined;
  private readonly now: () => Date;

  /**
   * @param options 事务、存储与时钟。
   */
  public constructor(options: MediaGcServiceOptions) {
    this.uow = options.uow;
    this.store = options.store;
    this.logger = options.logger;
    this.now = options.now ?? (() => new Date());
  }

  /**
   * 执行一轮 GC。
   *
   * @param requestId 请求/任务关联标识（日志）。
   * @returns 本轮清理报告。
   */
  public async run(requestId: string): Promise<GcReport> {
    const now = this.now();
    const expiredSessions = await this.uow.runSystem(
      { requestId: `${requestId}:expire`, timeoutMs: 10_000 },
      async (tx) => expireOpenUploadSessions(tx, now),
    );

    const staleIds = await this.store.listStaleUploadIds(TEMP_RETENTION_MS);
    let cleanedTempDirs = 0;
    for (const uploadId of staleIds) {
      await this.store.cleanupUploadTemp(uploadId).catch((error: unknown) => {
        this.logger?.warn({ err: error, uploadId }, '清理临时上传目录失败');
      });
      cleanedTempDirs += 1;
    }

    const purgeResult = await this.purgeDeletedFiles(requestId, now);
    const deletedOrphanObjects = await this.purgeOrphanObjects(requestId, now);
    const report: GcReport = {
      expiredSessions,
      cleanedTempDirs,
      purgedFiles: purgeResult.purged,
      deletedOrphanObjects,
    };
    this.logger?.info({ requestId, ...report }, '媒体 GC 完成');
    return report;
  }

  /** 物理回收软删且无引用的文件。 */
  private async purgeDeletedFiles(requestId: string, now: Date): Promise<{ purged: number }> {
    const olderThan = new Date(now.getTime() - PURGE_GRACE_MS);
    const candidates = await this.uow.runSystem(
      { requestId: `${requestId}:purge-list`, timeoutMs: 10_000 },
      async (tx) => listPurgeableFiles(tx, olderThan, MAX_PURGE_PER_RUN),
    );
    let purged = 0;
    for (const file of candidates) {
      try {
        await this.store.deleteObject(file.storage_key);
      } catch (error: unknown) {
        this.logger?.warn({ err: error, fileId: file.id }, '删除软删文件对象失败');
        continue;
      }
      await this.uow.runSystem(
        { requestId: `${requestId}:purge-mark:${file.id}`, timeoutMs: 5_000 },
        async (tx: SqlExecutor) => markFilePurged(tx, file.id),
      );
      purged += 1;
    }
    return { purged };
  }

  /** 删除无 files 行引用的孤儿对象（超过宽限期）。 */
  private async purgeOrphanObjects(requestId: string, now: Date): Promise<number> {
    const referenced = await this.uow.runSystem(
      { requestId: `${requestId}:refs`, timeoutMs: 10_000 },
      async (tx) => listAllStorageKeys(tx),
    );
    const keys = await this.store.listObjectKeys();
    let deleted = 0;
    for (const storageKey of keys) {
      if (referenced.has(storageKey)) {
        continue;
      }
      const mtime = await this.store.objectMtime(storageKey);
      if (mtime === null || mtime.getTime() > now.getTime() - ORPHAN_GRACE_MS) {
        continue;
      }
      try {
        await this.store.deleteObject(storageKey);
        deleted += 1;
      } catch (error: unknown) {
        this.logger?.warn({ err: error, storageKey }, '删除孤儿对象失败');
      }
    }
    return deleted;
  }
}

/**
 * 创建媒体 GC 服务。
 *
 * @param options 事务、存储与时钟。
 * @returns GC 服务实例。
 */
export function createMediaGcService(options: MediaGcServiceOptions): MediaGcService {
  return new MediaGcService(options);
}
