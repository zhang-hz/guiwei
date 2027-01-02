/**
 * 历史展示图片 WebP 迁移的数据访问：候选分类、映射记录、引用迁移与逐文件审计。
 *
 * 职责：为 {@link MediaWebpMigrationService} 提供参数化 SQL；所有事务由调用方传入执行器决定。
 *
 * 边界：
 * - 不读取存储字节、不调用 sharp、不决定是否重试（由 service 负责）；
 * - 只迁移展示类业务引用（物品照片、房间/柜体/用户封面、展示类 `file_refs`）；
 *   模型表引用与 `reference_source` 历史证据按设计保留在旧文件；
 * - 不删除旧文件、不修改旧文件 meta/派生关系。
 *
 * 依赖方向：依赖媒体仓储行映射与共享 SQL 谓词；被迁移服务使用。
 *
 * 关键不变量：
 * - `media_file_migrations.old_file_id` 唯一，一条旧文件至多一条映射；重试更新同一行；
 * - 引用迁移与迁移记录、审计在同一事务内完成；迁移后仍存在展示引用时由 service 回滚；
 * - `applied` 记录不可被失败/跳过覆盖。
 */
import { randomUUID } from 'node:crypto';

import type { FileKind } from '@guiwei/shared';

import type { SqlExecutor } from '../../db/query.js';

import {
  FILE_BARCODE_EVIDENCE_SQL,
  FILE_DISPLAY_REFERENCE_SQL,
} from './reference-guard.js';
import { mapFileRow } from './repository.js';
import type { FileRow } from './types.js';

/** 迁移记录状态。 */
export type MediaWebpMigrationStatus = 'applied' | 'failed' | 'skipped';

/** 历史迁移候选（文件行 + 候选分类所需的布尔量）。 */
export interface MediaWebpMigrationCandidate {
  /** 旧文件行。 */
  readonly file: FileRow;
  /** 是否存在展示类业务引用（迁移的唯一必要条件）。 */
  readonly hasDisplayReference: boolean;
  /** 是否存在任意 `file_refs`（用于区分「无引用」与「仅模型引用」）。 */
  readonly hasAnyFileRef: boolean;
  /** 是否命中条码来源证据。 */
  readonly barcodeEvidence: boolean;
  /** 既有迁移记录状态；没有为 null。 */
  readonly migrationStatus: MediaWebpMigrationStatus | null;
  /** 既有迁移记录更新时间；用于同一轮不重复重试。 */
  readonly migrationUpdatedAt: Date | null;
}

/** 候选行原始形态（`files.*` + 计算列）。 */
interface CandidateRowRaw {
  id: string;
  family_id: string | null;
  storage_key: string;
  sha256: Buffer;
  mime: string;
  original_name: string | null;
  size_bytes: string | number;
  kind: FileKind;
  state: 'pending' | 'committed' | 'deleted';
  source: string | null;
  width: number | null;
  height: number | null;
  meta: unknown;
  created_at: Date;
  committed_at: Date | null;
  deleted_at: Date | null;
  has_display_ref: boolean;
  has_any_file_ref: boolean;
  barcode_evidence: boolean;
  migration_status: MediaWebpMigrationStatus | null;
  migration_updated_at: Date | null;
}

/** 候选查询过滤。 */
export interface ListMigrationCandidatesOptions {
  /**
   * 是否只返回本轮可处理的候选（转换或重试失败）。
   *
   * @remarks false 用于 dry-run 全量分类；true 用于 apply 分批。
   */
  readonly eligibleOnly: boolean;
  /** 本轮开始时间（毫秒时间戳语义的 Date）；失败记录仅在其 `updated_at` 早于该时刻时重试。 */
  readonly runStartedAt?: Date;
  /** 单批上限（eligibleOnly=true 时必填）。 */
  readonly limit?: number;
}

/** 把原始行映射为候选。 */
function mapCandidate(raw: CandidateRowRaw): MediaWebpMigrationCandidate {
  return {
    file: mapFileRow(raw as Parameters<typeof mapFileRow>[0]),
    hasDisplayReference: raw.has_display_ref,
    hasAnyFileRef: raw.has_any_file_ref,
    barcodeEvidence: raw.barcode_evidence,
    migrationStatus: raw.migration_status,
    migrationUpdatedAt: raw.migration_updated_at,
  };
}

/**
 * 列出展示类已提交文件及其迁移状态。
 *
 * @param executor 事务执行器。
 * @param options 分类/分批参数。
 * @returns 候选列表；按创建时间与 id 稳定排序。
 * @remarks 仅 `item_photo`/`avatar`/`cabinet_photo`/`room_cover`；已删除、已软删与非展示用途不出现。
 */
export async function listMigrationCandidates(
  executor: SqlExecutor,
  options: ListMigrationCandidatesOptions,
): Promise<readonly MediaWebpMigrationCandidate[]> {
  const params: unknown[] = [];
  const filters = [
    `f.state = 'committed'`,
    `f.deleted_at IS NULL`,
    `f.kind IN ('item_photo', 'avatar', 'cabinet_photo', 'room_cover')`,
  ];
  let limitSql = '';
  if (options.eligibleOnly) {
    if (options.runStartedAt === undefined || options.limit === undefined) {
      throw new Error('eligibleOnly 候选查询需要 runStartedAt 与 limit');
    }
    params.push(options.runStartedAt);
    const runStartedParam = params.length;
    params.push(options.limit);
    const limitParam = params.length;
    filters.push(`(
      (m.old_file_id IS NULL
        AND f.family_id IS NOT NULL
        AND f.mime IN ('image/jpeg', 'image/png', 'image/webp', 'image/avif')
        AND NOT ${FILE_BARCODE_EVIDENCE_SQL}
        AND NOT (f.mime = 'image/webp' AND f.width IS NOT NULL AND f.height IS NOT NULL
                 AND f.width <= 2560 AND f.height <= 2560)
        AND ${FILE_DISPLAY_REFERENCE_SQL})
      OR (m.status = 'failed' AND m.updated_at < $${runStartedParam})
    )`);
    limitSql = `LIMIT $${limitParam}`;
  }
  const result = await executor.query<CandidateRowRaw>(
    `SELECT f.*,
            ${FILE_DISPLAY_REFERENCE_SQL} AS has_display_ref,
            EXISTS (SELECT 1 FROM file_refs ref WHERE ref.file_id = f.id) AS has_any_file_ref,
            ${FILE_BARCODE_EVIDENCE_SQL} AS barcode_evidence,
            m.status AS migration_status,
            m.updated_at AS migration_updated_at
       FROM files f
       LEFT JOIN media_file_migrations m ON m.old_file_id = f.id
      WHERE ${filters.join('\n        AND ')}
      ORDER BY f.created_at ASC, f.id ASC
      ${limitSql}`,
    params,
  );
  return result.rows.map(mapCandidate);
}

/** 迁移记录查询结果。 */
export interface MigrationRecord {
  /** 状态。 */
  readonly status: MediaWebpMigrationStatus;
  /** 跳过/失败原因（稳定码）。 */
  readonly reason: string | null;
  /** 映射的新文件 id（仅 applied）。 */
  readonly newFileId: string | null;
  /** 最近更新时间。 */
  readonly updatedAt: Date;
  /** 最近一次错误详情。 */
  readonly lastError: string | null;
}

/** 读取一条迁移记录（不加锁；调用方应先锁旧文件行）。 */
export async function selectMigrationRecord(
  executor: SqlExecutor,
  oldFileId: string,
): Promise<MigrationRecord | null> {
  const result = await executor.query<{
    status: MediaWebpMigrationStatus;
    reason: string | null;
    new_file_id: string | null;
    updated_at: Date;
    last_error: string | null;
  }>(
    `SELECT status, reason, new_file_id, updated_at, last_error
       FROM media_file_migrations WHERE old_file_id = $1`,
    [oldFileId],
  );
  const row = result.rows[0];
  return row === undefined
    ? null
    : {
        status: row.status,
        reason: row.reason,
        newFileId: row.new_file_id,
        updatedAt: row.updated_at,
        lastError: row.last_error,
      };
}

/** 锁定旧文件行并返回最新行（防并发引用迁移/软删）。 */
export async function lockMigrationFile(
  executor: SqlExecutor,
  oldFileId: string,
): Promise<FileRow | null> {
  const result = await executor.query<CandidateRowRaw>(
    `SELECT * FROM files WHERE id = $1 FOR UPDATE`,
    [oldFileId],
  );
  const row = result.rows[0];
  return row === undefined ? null : mapFileRow(row as Parameters<typeof mapFileRow>[0]);
}

/** 按摘要读取全部文件行（含软删/其他家庭），用于跨家庭冲突判定。 */
export async function selectFilesBySha(
  executor: SqlExecutor,
  sha256Hex: string,
): Promise<readonly FileRow[]> {
  const result = await executor.query<CandidateRowRaw>(
    `SELECT * FROM files WHERE sha256 = $1
      ORDER BY (state = 'committed' AND deleted_at IS NULL) DESC, created_at ASC`,
    [Buffer.from(sha256Hex, 'hex')],
  );
  return result.rows.map((row) => mapFileRow(row as Parameters<typeof mapFileRow>[0]));
}

/** 插入/更新为 applied。 */
export async function upsertMigrationApplied(
  executor: SqlExecutor,
  input: {
    readonly oldFile: FileRow;
    readonly newFileId: string;
    readonly newSha256Hex: string;
    readonly newSizeBytes: number;
    readonly newWidth: number;
    readonly newHeight: number;
    readonly newStorageKey: string;
  },
): Promise<void> {
  await executor.query(
    `INSERT INTO media_file_migrations
       (old_file_id, family_id, kind, status, reason, new_file_id, old_sha256, old_mime,
        old_size_bytes, old_width, old_height, new_sha256, new_mime, new_size_bytes,
        new_width, new_height, new_storage_key, attempts, last_error, applied_at, updated_at)
     VALUES ($1, $2, $3, 'applied', NULL, $4, $5, $6, $7, $8, $9, $10, 'image/webp', $11,
             $12, $13, $14, 1, NULL, now(), now())
     ON CONFLICT (old_file_id) DO UPDATE SET
       status = 'applied',
       reason = NULL,
       new_file_id = EXCLUDED.new_file_id,
       new_sha256 = EXCLUDED.new_sha256,
       new_mime = 'image/webp',
       new_size_bytes = EXCLUDED.new_size_bytes,
       new_width = EXCLUDED.new_width,
       new_height = EXCLUDED.new_height,
       new_storage_key = EXCLUDED.new_storage_key,
       attempts = media_file_migrations.attempts + 1,
       last_error = NULL,
       applied_at = now(),
       updated_at = now()`,
    [
      input.oldFile.id,
      input.oldFile.family_id,
      input.oldFile.kind,
      input.newFileId,
      input.oldFile.sha256,
      input.oldFile.mime,
      input.oldFile.size_bytes,
      input.oldFile.width,
      input.oldFile.height,
      Buffer.from(input.newSha256Hex, 'hex'),
      input.newSizeBytes,
      input.newWidth,
      input.newHeight,
      input.newStorageKey,
    ],
  );
}

/** 插入/更新为 failed（不覆盖 applied）。 */
export async function upsertMigrationFailed(
  executor: SqlExecutor,
  input: {
    readonly oldFile: FileRow;
    readonly reason: string;
    readonly lastError: string | null;
  },
): Promise<void> {
  await executor.query(
    `INSERT INTO media_file_migrations
       (old_file_id, family_id, kind, status, reason, old_sha256, old_mime, old_size_bytes,
        old_width, old_height, attempts, last_error, updated_at)
     VALUES ($1, $2, $3, 'failed', $4, $5, $6, $7, $8, $9, 1, $10, now())
     ON CONFLICT (old_file_id) DO UPDATE SET
       status = 'failed',
       reason = EXCLUDED.reason,
       attempts = media_file_migrations.attempts + 1,
       last_error = EXCLUDED.last_error,
       updated_at = now()
     WHERE media_file_migrations.status <> 'applied'`,
    [
      input.oldFile.id,
      input.oldFile.family_id,
      input.oldFile.kind,
      input.reason,
      input.oldFile.sha256,
      input.oldFile.mime,
      input.oldFile.size_bytes,
      input.oldFile.width,
      input.oldFile.height,
      input.lastError,
    ],
  );
}

/** 插入/更新为 skipped（不覆盖 applied）。 */
export async function upsertMigrationSkipped(
  executor: SqlExecutor,
  input: { readonly oldFile: FileRow; readonly reason: string },
): Promise<void> {
  await executor.query(
    `INSERT INTO media_file_migrations
       (old_file_id, family_id, kind, status, reason, old_sha256, old_mime, old_size_bytes,
        old_width, old_height, attempts, updated_at)
     VALUES ($1, $2, $3, 'skipped', $4, $5, $6, $7, $8, $9, 1, now())
     ON CONFLICT (old_file_id) DO UPDATE SET
       status = 'skipped',
       reason = EXCLUDED.reason,
       updated_at = now()
     WHERE media_file_migrations.status <> 'applied'`,
    [
      input.oldFile.id,
      input.oldFile.family_id,
      input.oldFile.kind,
      input.reason,
      input.oldFile.sha256,
      input.oldFile.mime,
      input.oldFile.size_bytes,
      input.oldFile.width,
      input.oldFile.height,
    ],
  );
}

/** 检查同一物品是否同时引用旧文件与新文件（`item_photos` 唯一约束冲突）。 */
export async function findItemPhotoMigrationConflict(
  executor: SqlExecutor,
  oldFileId: string,
  newFileId: string,
): Promise<boolean> {
  const result = await executor.query(
    `SELECT 1
       FROM item_photos old_photo
       JOIN item_photos new_photo ON new_photo.item_id = old_photo.item_id
      WHERE old_photo.file_id = $1 AND new_photo.file_id = $2
      LIMIT 1`,
    [oldFileId, newFileId],
  );
  return (result.rowCount ?? 0) > 0;
}

/** 展示引用迁移计数。 */
export interface MigratedReferenceCounts {
  readonly itemPhotos: number;
  readonly roomCovers: number;
  readonly cabinetCovers: number;
  readonly avatars: number;
  readonly fileRefs: number;
}

/**
 * 把展示类业务引用从旧文件迁到新文件。
 *
 * @param executor 事务执行器（旧文件行已锁定）。
 * @param oldFileId 旧文件 id。
 * @param newFileId 新文件 id。
 * @returns 各类引用迁移行数。
 * @remarks `item_photos` 唯一冲突必须在调用前显式检查；`file_refs` 采用「先插入新、后删除旧」
 * 以容忍同一 owner 已引用新文件；模型/导入/导出类 `file_refs` 保留在旧文件。
 */
export async function migrateDisplayReferences(
  executor: SqlExecutor,
  oldFileId: string,
  newFileId: string,
): Promise<MigratedReferenceCounts> {
  const itemPhotos = await executor.query(
    'UPDATE item_photos SET file_id = $2 WHERE file_id = $1',
    [oldFileId, newFileId],
  );
  const roomCovers = await executor.query(
    `UPDATE rooms SET cover_file_id = $2, version = version + 1, updated_at = now()
      WHERE cover_file_id = $1`,
    [oldFileId, newFileId],
  );
  const cabinetCovers = await executor.query(
    `UPDATE cabinets SET cover_file_id = $2, version = version + 1, updated_at = now()
      WHERE cover_file_id = $1`,
    [oldFileId, newFileId],
  );
  const avatars = await executor.query(
    `UPDATE users SET avatar_file_id = $2, updated_at = now() WHERE avatar_file_id = $1`,
    [oldFileId, newFileId],
  );
  const fileRefs = await executor.query(
    `INSERT INTO file_refs (file_id, owner_type, owner_id, owner_revision)
     SELECT $2, r.owner_type, r.owner_id, r.owner_revision
       FROM file_refs r
      WHERE r.file_id = $1
        AND r.owner_type IN ('item', 'item_photo', 'cabinet', 'room', 'user_avatar')
     ON CONFLICT (file_id, owner_type, owner_id, owner_revision) DO NOTHING`,
    [oldFileId, newFileId],
  );
  await executor.query(
    `DELETE FROM file_refs r
      WHERE r.file_id = $1
        AND r.owner_type IN ('item', 'item_photo', 'cabinet', 'room', 'user_avatar')`,
    [oldFileId],
  );
  return {
    itemPhotos: itemPhotos.rowCount ?? 0,
    roomCovers: roomCovers.rowCount ?? 0,
    cabinetCovers: cabinetCovers.rowCount ?? 0,
    avatars: avatars.rowCount ?? 0,
    fileRefs: fileRefs.rowCount ?? 0,
  };
}

/** 判定旧文件是否仍存在展示类引用（迁移后应恒为 false）。 */
export async function hasDisplayReference(
  executor: SqlExecutor,
  fileId: string,
): Promise<boolean> {
  const result = await executor.query<{ present: boolean }>(
    `SELECT ${FILE_DISPLAY_REFERENCE_SQL} AS present FROM files f WHERE f.id = $1`,
    [fileId],
  );
  return result.rows[0]?.present === true;
}

/**
 * 写入逐文件迁移审计（actions=`media.webp.migrate`）。
 *
 * @param executor 事务执行器。
 * @param input 旧/新文件与引用计数。
 */
export async function insertMigrationAudit(
  executor: SqlExecutor,
  input: {
    readonly familyId: string;
    readonly oldFile: FileRow;
    readonly newFileId: string;
    readonly newWidth: number;
    readonly newHeight: number;
    readonly newSizeBytes: number;
    readonly references: MigratedReferenceCounts;
    readonly requestId: string;
  },
): Promise<void> {
  await executor.query(
    `INSERT INTO audit_logs
       (id, family_id, actor_user_id, action, entity_type, entity_id, result, summary, request_id)
     VALUES ($1, $2, NULL, 'media.webp.migrate', 'file', $3, 'success', $4::jsonb, $5)`,
    [
      randomUUID(),
      input.familyId,
      input.oldFile.id,
      JSON.stringify({
        oldFileId: input.oldFile.id,
        newFileId: input.newFileId,
        kind: input.oldFile.kind,
        oldMime: input.oldFile.mime,
        oldSizeBytes: input.oldFile.size_bytes,
        oldWidth: input.oldFile.width,
        oldHeight: input.oldFile.height,
        newMime: 'image/webp',
        newSizeBytes: input.newSizeBytes,
        newWidth: input.newWidth,
        newHeight: input.newHeight,
        references: input.references,
      }),
      input.requestId,
    ],
  );
}
