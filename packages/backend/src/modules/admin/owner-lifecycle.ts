/**
 * 管理台 owner 文件引用生命周期清理（`ops.cleanup` 的 `admin-import` / `export-retention` 目标）。
 *
 * 职责：闭合 `file_refs` 中由管理台业务创建的 owner 生命周期——
 * - `import_upload`：导入上传会话 `open` 过期后置 `expired`；`completed` 长时间未消费、
 *   以及历史 `consumed` 但引用未释放的会话，释放 `file_refs(owner_type='import_upload')` 并按需软删文件；
 * - `export_job`：导出产物 `ready` 且超过 `expires_at`（含宽限）后释放
 *   `file_refs(owner_type='export_job')`、软删文件并把行置 `expired`；`processing` 长期无进展的行
 *   置 `failed`（可观测终态，不再永久停在处理中）；终态（expired/failed）且无引用的历史行保留
 *   30 天后删除，避免历史表无界增长。
 *
 * 边界：只处理本模块自有的 `admin_import_uploads`/`export_jobs` 表与 `file_refs` 释放；
 * 文件行/引用写只经 media 仓储函数（不复制媒体 GC 逻辑）；不删除仍被其他 owner 引用的文件、
 * 不物理删除对象（物理字节由 `media.gc` 宽限回收）；不调度任务（复用每日 `ops.cleanup` 编排）。
 *
 * 依赖方向：本模块 → media 仓储（引用释放/软删）、admin 仓储（审计）、UoW；被 Worker 组合根装配。
 *
 * 关键不变量：
 * - 只释放「本 owner 的引用」：解引用条件带 owner_type/owner_id，绝不清空其他业务引用；
 * - 分批执行（`LIMIT`），每批独立系统事务；重复执行幂等（条件查询 + 条件更新）；
 * - 到期判定带宽限期，避免与「刚完成、尚未消费」的正常请求竞争；删除不触碰审计与批次历史。
 *
 * 权威文档：`docs/architecture/backend/persistence.md` §8（导出产物 7 天、上传会话过期）；
 * `docs/progress/garbage-data-red-team-087.md` §4.2 G-05；backend.md §7.5（`ops.cleanup`）。
 *
 * 维护归属：管理与运维。
 */
import type { SqlExecutor } from '../../db/query.js';
import type { SystemTx, UnitOfWork } from '../../db/uow.js';
import {
  lockFileRow,
  releaseFileRef,
  softDeleteFileIfUnreferenced,
} from '../media/repository.js';

import { insertAdminAudit } from './admin-repository.js';

/** 导入上传 `open` 过期后的宽限（毫秒）：给「到期前一刻完成」的请求留出收尾窗口。 */
export const IMPORT_UPLOAD_EXPIRY_GRACE_MS = 60 * 60 * 1_000;

/** 导入上传 `completed` 未消费 / 历史 `consumed` 未释放引用的保留宽限（毫秒）：1 天。 */
export const IMPORT_UPLOAD_OWNER_GRACE_MS = 24 * 60 * 60 * 1_000;

/** 导出产物过期后的宽限（毫秒）：1 天（过期后仍允许一次重试下载，再释放文件）。 */
export const EXPORT_ARCHIVE_EXPIRY_GRACE_MS = 24 * 60 * 60 * 1_000;

/** 导出任务 `processing` 无进展判定阈值（毫秒）：1 天。 */
export const EXPORT_STALE_PROCESSING_MS = 24 * 60 * 60 * 1_000;

/** 导出任务历史行保留期（天）：终态（expired/failed）且无任何引用的行在到期后保留 30 天再删除。 */
export const EXPORT_JOB_RETENTION_DAYS = 30;

/** 导出任务历史行保留期（毫秒）。 */
export const EXPORT_JOB_RETENTION_MS = EXPORT_JOB_RETENTION_DAYS * 24 * 60 * 60 * 1_000;

/** 单批默认上限（与生命周期清理同量级，避免长事务）。 */
export const ADMIN_OWNER_LIFECYCLE_BATCH_LIMIT = 100;

/** 导入上传清理审计动作名。 */
export const IMPORT_UPLOAD_EXPIRE_AUDIT_ACTION = 'admin.import.upload.expire';

/** 导出产物清理审计动作名。 */
export const EXPORT_ARCHIVE_EXPIRE_AUDIT_ACTION = 'export.archive.expire';

/** 清理任务标识（审计 request_id 追溯）。 */
const ADMIN_IMPORT_REQUEST_ID = 'ops:admin-import:cleanup';
const EXPORT_RETENTION_REQUEST_ID = 'ops:export-retention:cleanup';

/** 导入上传清理单批结果。 */
export interface ImportUploadCleanupBatchResult {
  /** 本批置 `expired` 的会话数（open 过期 + completed 未消费）。 */
  readonly expired: number;
  /** 本批释放的 `import_upload` owner 引用数。 */
  readonly releasedRefs: number;
  /** 本批因引用归零而软删的文件数。 */
  readonly releasedFiles: number;
  /** 是否还有到期行（调用方据此继续循环）。 */
  readonly hasMore: boolean;
}

/** 导出产物清理单批结果。 */
export interface ExportArchiveCleanupBatchResult {
  /** 本批置 `expired` 的导出行数。 */
  readonly expired: number;
  /** 本批释放的 `export_job` owner 引用数。 */
  readonly releasedRefs: number;
  /** 本批因引用归零而软删的文件数。 */
  readonly releasedFiles: number;
  /** 本批置 `failed` 的长期 processing 行数。 */
  readonly staleFailed: number;
  /** 本批删除的过期导出任务历史行数（30 天保留期后、无引用的终态行）。 */
  readonly pruned: number;
  /** 是否还有到期行（调用方据此继续循环）。 */
  readonly hasMore: boolean;
}

/** 管理台 owner 生命周期清理器构造选项。 */
export interface AdminOwnerLifecycleCleanupOptions {
  /** 事务边界（每批一个系统短事务）。 */
  readonly uow: Pick<UnitOfWork, 'runSystem'>;
  /** 时钟注入（测试确定性）；缺省系统时钟。 */
  readonly clock?: () => Date;
  /** 单批上限（默认 {@link ADMIN_OWNER_LIFECYCLE_BATCH_LIMIT}）。 */
  readonly batchLimit?: number;
}

/** 导入上传到期候选行。 */
interface ImportUploadCandidateRow {
  readonly id: string;
  readonly file_id: string;
  readonly status: 'completed' | 'consumed';
}

/** 导出产物到期候选行。 */
interface ExportArchiveCandidateRow {
  readonly id: string;
  readonly file_id: string;
}

/** 释放 owner 引用并返回是否发生软删。 */
async function releaseOwnerRef(
  tx: SqlExecutor,
  fileId: string,
  ownerType: 'import_upload' | 'export_job',
  ownerId: string,
): Promise<boolean> {
  await lockFileRow(tx, fileId);
  await releaseFileRef(tx, fileId, ownerType, ownerId);
  return softDeleteFileIfUnreferenced(tx, fileId);
}

/** 管理台 owner 文件引用生命周期清理器（`admin-import` / `export-retention` 目标）。 */
export class AdminOwnerLifecycleCleanup {
  private readonly uow: Pick<UnitOfWork, 'runSystem'>;

  private readonly clock: () => Date;

  private readonly batchLimit: number;

  /**
   * @param options 事务边界/时钟/单批上限。
   */
  constructor(options: AdminOwnerLifecycleCleanupOptions) {
    this.uow = options.uow;
    this.clock = options.clock ?? (() => new Date());
    this.batchLimit = Math.max(1, options.batchLimit ?? ADMIN_OWNER_LIFECYCLE_BATCH_LIMIT);
  }

  /**
   * 清理一批导入上传 owner（过期 open 会话置 expired；完成未消费/历史未释放引用释放）。
   *
   * @param limit 单批上限（缺省构造时批量）。
   * @returns 本批计数与是否还有后续批次。
   */
  async expireImportUploads(
    limit: number = this.batchLimit,
  ): Promise<ImportUploadCleanupBatchResult> {
    const now = this.clock();
    const batchSize = Math.max(1, limit);
    return this.uow.runSystem({ requestId: ADMIN_IMPORT_REQUEST_ID }, async (tx) =>
      expireImportUploadBatchInTransaction(tx, now, batchSize),
    );
  }

  /**
   * 清理一批导出产物 owner（到期 ready 行释放文件并置 expired；长期 processing 置 failed）。
   *
   * @param limit 单批上限（缺省构造时批量）。
   * @returns 本批计数与是否还有后续批次。
   */
  async expireExportArchives(
    limit: number = this.batchLimit,
  ): Promise<ExportArchiveCleanupBatchResult> {
    const now = this.clock();
    const batchSize = Math.max(1, limit);
    return this.uow.runSystem({ requestId: EXPORT_RETENTION_REQUEST_ID }, async (tx) =>
      expireExportArchiveBatchInTransaction(tx, now, batchSize),
    );
  }
}

/**
 * 事务内执行一批导入上传清理（供清理器与集成测试复用）。
 *
 * @param tx 系统事务。
 * @param now 判定基准时刻。
 * @param limit 单批上限。
 * @returns 本批计数与是否还有后续批次。
 */
export async function expireImportUploadBatchInTransaction(
  tx: SystemTx,
  now: Date,
  limit: number,
): Promise<ImportUploadCleanupBatchResult> {
  const batchSize = Math.max(1, Math.trunc(limit));
  const openCutoff = new Date(now.getTime() - IMPORT_UPLOAD_EXPIRY_GRACE_MS);
  const ownerCutoff = new Date(now.getTime() - IMPORT_UPLOAD_OWNER_GRACE_MS);
  let expired = 0;
  let releasedRefs = 0;
  let releasedFiles = 0;

  // ① 未完成上传：open 且超过 TTL（+宽限）→ expired；无文件引用可释放。
  const openRows = await tx.query<{ id: string }>(
    `SELECT id FROM admin_import_uploads
      WHERE status = 'open' AND expires_at < $1
      ORDER BY expires_at ASC, id ASC
      LIMIT $2
      FOR UPDATE SKIP LOCKED`,
    [openCutoff, batchSize],
  );
  for (const row of openRows.rows) {
    const updated = await tx.query(
      `UPDATE admin_import_uploads SET status = 'expired'
        WHERE id = $1 AND status = 'open'`,
      [row.id],
    );
    if ((updated.rowCount ?? 0) === 0) continue;
    expired += 1;
    await insertAdminAudit(tx, {
      familyId: null,
      actorUserId: null,
      action: IMPORT_UPLOAD_EXPIRE_AUDIT_ACTION,
      entityType: 'import_upload',
      entityId: row.id,
      requestId: ADMIN_IMPORT_REQUEST_ID,
      summary: { reason: 'open_expired' },
    });
  }

  // ② 已完成/历史已消费但仍占 owner 引用的上传：释放引用并软删无引用文件；
  //    completed 未消费的同时置 expired（aborted/expired 无需再改）。
  const ownerRows = await tx.query<ImportUploadCandidateRow>(
    `SELECT u.id, u.file_id, u.status
       FROM admin_import_uploads u
      WHERE u.file_id IS NOT NULL
        AND (
          (u.status = 'completed' AND COALESCE(u.completed_at, u.expires_at) < $1)
          OR (
            u.status = 'consumed'
            AND COALESCE(u.consumed_at, u.expires_at) < $1
            AND EXISTS (
              SELECT 1 FROM file_refs r
               WHERE r.file_id = u.file_id
                 AND r.owner_type = 'import_upload'
                 AND r.owner_id = u.id
            )
          )
        )
      ORDER BY COALESCE(u.consumed_at, u.completed_at, u.expires_at) ASC, u.id ASC
      LIMIT $2
      FOR UPDATE OF u SKIP LOCKED`,
    [ownerCutoff, batchSize],
  );
  for (const row of ownerRows.rows) {
    const fileSoftDeleted = await releaseOwnerRef(tx, row.file_id, 'import_upload', row.id);
    releasedRefs += 1;
    if (fileSoftDeleted) releasedFiles += 1;
    if (row.status === 'completed') {
      const updated = await tx.query(
        `UPDATE admin_import_uploads SET status = 'expired'
          WHERE id = $1 AND status = 'completed'`,
        [row.id],
      );
      if ((updated.rowCount ?? 0) > 0) expired += 1;
    }
    await insertAdminAudit(tx, {
      familyId: null,
      actorUserId: null,
      action: IMPORT_UPLOAD_EXPIRE_AUDIT_ACTION,
      entityType: 'import_upload',
      entityId: row.id,
      requestId: ADMIN_IMPORT_REQUEST_ID,
      summary: { reason: 'owner_ref_released', fileSoftDeleted },
    });
  }

  return {
    expired,
    releasedRefs,
    releasedFiles,
    hasMore: openRows.rows.length >= batchSize || ownerRows.rows.length >= batchSize,
  };
}

/**
 * 事务内执行一批导出产物清理（供清理器与集成测试复用）。
 *
 * @param tx 系统事务。
 * @param now 判定基准时刻。
 * @param limit 单批上限。
 * @returns 本批计数与是否还有后续批次。
 */
export async function expireExportArchiveBatchInTransaction(
  tx: SystemTx,
  now: Date,
  limit: number,
): Promise<ExportArchiveCleanupBatchResult> {
  const batchSize = Math.max(1, Math.trunc(limit));
  const cutoff = new Date(now.getTime() - EXPORT_ARCHIVE_EXPIRY_GRACE_MS);
  const staleCutoff = new Date(now.getTime() - EXPORT_STALE_PROCESSING_MS);
  let expired = 0;
  let releasedRefs = 0;
  let releasedFiles = 0;

  const readyRows = await tx.query<ExportArchiveCandidateRow>(
    `SELECT id, file_id FROM export_jobs
      WHERE status = 'ready' AND file_id IS NOT NULL
        AND expires_at IS NOT NULL AND expires_at < $1
      ORDER BY expires_at ASC, id ASC
      LIMIT $2
      FOR UPDATE SKIP LOCKED`,
    [cutoff, batchSize],
  );
  for (const row of readyRows.rows) {
    const fileSoftDeleted = await releaseOwnerRef(tx, row.file_id, 'export_job', row.id);
    releasedRefs += 1;
    if (fileSoftDeleted) releasedFiles += 1;
    const updated = await tx.query(
      `UPDATE export_jobs SET status = 'expired'
        WHERE id = $1 AND status = 'ready'`,
      [row.id],
    );
    if ((updated.rowCount ?? 0) === 0) continue;
    expired += 1;
    await insertAdminAudit(tx, {
      familyId: null,
      actorUserId: null,
      action: EXPORT_ARCHIVE_EXPIRE_AUDIT_ACTION,
      entityType: 'export_job',
      entityId: row.id,
      requestId: EXPORT_RETENTION_REQUEST_ID,
      summary: { fileSoftDeleted },
    });
  }

  // 长期停在 processing 的行：置 failed 形成可观测终态（不释放文件；该状态通常尚无归档行）。
  const stale = await tx.query<{ id: string }>(
    `UPDATE export_jobs
        SET status = 'failed',
            progress = 100,
            error = $2::jsonb,
            finished_at = now()
      WHERE id IN (
        SELECT id FROM export_jobs
         WHERE status = 'processing' AND created_at < $1
         ORDER BY created_at ASC, id ASC
         LIMIT $3
      )
      RETURNING id`,
    [
      staleCutoff,
      JSON.stringify({ code: 'EXPORT_STALE', message: '导出任务长时间无进展，已终止' }),
      batchSize,
    ],
  );
  const staleFailed = stale.rows.length;

  // 历史行保留期（30 天）：终态且无任何 owner 引用的行到期删除，避免 export_jobs 无界增长；
  // 仍被 file_refs 引用的行保留（先由上面的到期释放目标解引用，下一轮再删）。
  const retentionCutoff = new Date(now.getTime() - EXPORT_JOB_RETENTION_MS);
  const prunedRows = await tx.query<{ id: string }>(
    `DELETE FROM export_jobs
      WHERE id IN (
        SELECT e.id FROM export_jobs e
         WHERE e.status IN ('expired', 'failed')
           AND COALESCE(e.expires_at, e.finished_at, e.created_at) < $1
           AND NOT EXISTS (
             SELECT 1 FROM file_refs r WHERE r.owner_type = 'export_job' AND r.owner_id = e.id
           )
         ORDER BY COALESCE(e.expires_at, e.finished_at, e.created_at) ASC, e.id ASC
         LIMIT $2
      )
      RETURNING id`,
    [retentionCutoff, batchSize],
  );
  const pruned = prunedRows.rows.length;

  return {
    expired,
    releasedRefs,
    releasedFiles,
    staleFailed,
    pruned,
    hasMore: readyRows.rows.length >= batchSize || pruned >= batchSize,
  };
}

/**
 * 创建管理台 owner 生命周期清理器。
 *
 * @param options 事务边界/时钟/批量。
 * @returns 清理器实例。
 */
export function createAdminOwnerLifecycleCleanup(
  options: AdminOwnerLifecycleCleanupOptions,
): AdminOwnerLifecycleCleanup {
  return new AdminOwnerLifecycleCleanup(options);
}
