/**
 * 历史展示图片 WebP 迁移服务（一次性维护入口的核心实现）。
 *
 * 职责：
 * - `plan`：只读分类展示类已提交原图（物品照片、房间/柜体封面、头像），区分已迁移、失败、
 *   已合规 WebP、条码来源、无当前展示引用与需转换候选；
 * - `applyBatch`：分批把候选旧图转换为 WebP 新文件，迁移全部展示业务引用，写入
 *   `media_file_migrations` 旧→新映射与逐文件审计；旧文件不删、旧链接继续可读；
 * - 跨家庭内容冲突：同一新摘要已被其他家庭占用时改用不同 WebP effort 产生等价新内容；
 *   同家庭已有可公开访问的展示文件则复用；
 * - 失败/部分完成可识别：失败写入 failed 记录，下一轮 apply 重试。
 *
 * 边界：
 * - 不删除旧文件、不覆盖旧字节、不修改旧文件的派生指针；
 * - 不转换历史 `reference_source`、条码商品图（`catalog_barcode` / 固定导入文件名）与非展示用途；
 * - 不迁移模型表直接引用（`clay_models`/revision 数组）与 `reference_source` 历史证据；
 * - 不自行进入维护态、不检查备份门禁（由外部维护入口负责）。
 *
 * 依赖方向：依赖 UnitOfWork、MediaStore、ImageCodec、MediaJobPort 与媒体/迁移仓储；
 * 不依赖 API/Worker 外壳。
 *
 * 关键不变量：
 * - 引用迁移、迁移记录与审计在同一系统事务内提交；任一步失败整体回滚；
 * - 旧文件以 `applied` 映射记录永久保留，媒体 GC/对账据此跳过；
 * - 新文件若复用同家庭既有展示文件，必须已 committed 且可公开读取；跨家庭任何状态的文件
 *   都不得复用；
 * - 同一轮 apply 内失败记录不会立刻重试（`updated_at < runStartedAt`），但下一轮会重试。
 */
import { toWebpFileName } from '@guiwei/shared';

import type { UnitOfWork } from '../../db/uow.js';
import type { AppLogger } from '../../observability/logger.js';

import { isMediaError } from './errors.js';
import type { ImageCodec, NormalizedUploadImage } from './image-codec.js';
import type { MediaStore } from './media-store.js';
import { insertCommittedFile } from './repository.js';
import type { FileRow } from './types.js';
import { readObjectBuffer } from './upload-buffer.js';
import { isCompliantWebpFile } from './upload-completion.js';
import type { MediaJobPort } from './upload-service.js';
import {
  findItemPhotoMigrationConflict,
  hasDisplayReference,
  insertMigrationAudit,
  listMigrationCandidates,
  lockMigrationFile,
  migrateDisplayReferences,
  selectFilesBySha,
  selectMigrationRecord,
  upsertMigrationApplied,
  upsertMigrationFailed,
  upsertMigrationSkipped,
  type MediaWebpMigrationCandidate,
} from './webp-migration-repository.js';

/** 迁移失败的稳定原因码与可安全记录的错误摘要。 */
export interface MediaWebpMigrationFailure {
  /** 稳定原因码。 */
  readonly reason: string;
  /** 受控错误摘要（不含路径、字节或密钥）。 */
  readonly message: string;
}

/** 历史迁移 dry-run 分类报告。 */
export interface MediaWebpMigrationPlan {
  /** 展示类已提交原图总数。 */
  readonly total: number;
  /** 已应用映射记录数。 */
  readonly applied: number;
  /** 失败记录数（下一轮可重试）。 */
  readonly failed: number;
  /** 跳过记录数。 */
  readonly skipped: number;
  /** 待转换候选数。 */
  readonly pending: number;
  /** 待转换候选中尺寸缺失、需读取字节后才能判断的数量。 */
  readonly pendingNeedsProbe: number;
  /** 条码来源（新标记或固定导入文件名）排除数。 */
  readonly excludedBarcode: number;
  /** 已是合规 WebP（长边 ≤2560）排除数。 */
  readonly excludedCompliant: number;
  /** 无当前展示引用而排除数。 */
  readonly excludedNoReference: number;
  /** 仅剩非展示类 `file_refs`（如模型）而排除的数量。 */
  readonly excludedModelReferenceOnly: number;
  /** 归属家庭为空、无法安全迁移的异常数。 */
  readonly anomalyMissingFamily: number;
  /** MIME 不在白名单、无法迁移的异常数。 */
  readonly anomalyUnsupportedMime: number;
  /** 宽高缺失（需探测）的展示类文件数（可与其它分类重叠）。 */
  readonly anomalyMissingDimensions: number;
  /** 按 kind 的候选总数。 */
  readonly byKind: Readonly<Record<string, number>>;
}

/** 单批 apply 结果。 */
export interface MediaWebpMigrationBatchResult {
  /** 本批读取并处理的候选数。 */
  readonly processed: number;
  /** 本批成功写入 applied 的数量。 */
  readonly applied: number;
  /** 本批失败并写入 failed 的数量。 */
  readonly failed: number;
  /** 本批跳过（含重试时已无需迁移）的数量。 */
  readonly skipped: number;
}

/** 迁移服务构造选项。 */
export interface MediaWebpMigrationServiceOptions {
  /** 事务边界。 */
  readonly uow: UnitOfWork;
  /** 媒体存储。 */
  readonly store: MediaStore;
  /** 图片编解码（sharp）。 */
  readonly codec: ImageCodec;
  /** 缩略图任务入队端口；缺省不排队派生（测试可注入）。 */
  readonly jobs?: MediaJobPort;
  /** 日志器。 */
  readonly logger?: AppLogger;
}

/** 迁移领域错误（稳定原因码；不携带存储路径）。 */
export class MediaWebpMigrationError extends Error {
  /** 稳定原因码。 */
  public readonly reason: string;

  /**
   * @param reason 稳定原因码。
   * @param message 受控摘要。
   */
  public constructor(reason: string, message: string) {
    super(message);
    this.name = 'MediaWebpMigrationError';
    this.reason = reason;
  }
}

/** 允许迁移的源 MIME 白名单。 */
const SOURCE_MIMES: ReadonlySet<string> = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/avif']);

/** 同家庭复用时允许的公开展示类文件用途（公开能力 URL 必须可读）。 */
const REUSABLE_PUBLIC_KINDS: ReadonlySet<string> = new Set([
  'item_photo',
  'item_photo_display',
  'item_photo_thumb',
  'cabinet_photo',
  'room_cover',
  'avatar',
]);

/** 跨家庭摘要冲突时依次尝试的 WebP effort（质量/尺寸不变，只改变压缩字节）。 */
const CONFLICT_EFFORTS: readonly number[] = [5, 3, 2, 1, 0];

/** 固定历史条码导入文件名（与 catalog/image-importer.ts 保持一致）。 */
const BARCODE_FILE_NAME = /^product-image\.(jpg|jpeg|png|webp|avif)$/;

/** 判断文件是否带条码导入证据。 */
function hasBarcodeEvidence(file: FileRow): boolean {
  return (
    file.source === 'catalog_barcode' ||
    file.meta['barcodeSource'] === true ||
    (file.original_name !== null && BARCODE_FILE_NAME.test(file.original_name))
  );
}

/** 选同家庭可公开复用的既有展示文件。 */
function findReusableDisplayFile(rows: readonly FileRow[], familyId: string): FileRow | null {
  return (
    rows.find(
      (row) =>
        row.family_id === familyId &&
        row.state === 'committed' &&
        row.deleted_at === null &&
        REUSABLE_PUBLIC_KINDS.has(row.kind),
    ) ?? null
  );
}

/** 把异常归一为稳定失败原因与受控摘要。 */
export function describeMigrationFailure(error: unknown): MediaWebpMigrationFailure {
  if (error instanceof MediaWebpMigrationError) {
    return { reason: error.reason, message: error.message.slice(0, 200) };
  }
  if (isMediaError(error)) {
    return {
      reason: error.code.toLowerCase(),
      message: `${error.code}: ${error.detail}`.slice(0, 200),
    };
  }
  return { reason: 'unexpected', message: '迁移处理失败' };
}

/** 历史展示图片 WebP 迁移服务。 */
export class MediaWebpMigrationService {
  private readonly uow: UnitOfWork;
  private readonly store: MediaStore;
  private readonly codec: ImageCodec;
  private readonly jobs: MediaJobPort | undefined;
  private readonly logger: AppLogger | undefined;

  /**
   * @param options 事务、存储、编解码与任务端口。
   */
  public constructor(options: MediaWebpMigrationServiceOptions) {
    this.uow = options.uow;
    this.store = options.store;
    this.codec = options.codec;
    this.jobs = options.jobs;
    this.logger = options.logger;
  }

  /**
   * 只读分类当前展示类原图。
   *
   * @param requestId 请求标识（系统事务）。
   * @returns 分类计数报告；不写数据库、不读对象字节。
   */
  public async plan(requestId: string): Promise<MediaWebpMigrationPlan> {
    const candidates = await this.uow.runSystem(
      { requestId: `${requestId}:plan`, timeoutMs: 10_000 },
      async (tx) => listMigrationCandidates(tx, { eligibleOnly: false }),
    );
    let applied = 0;
    let failed = 0;
    let skipped = 0;
    let pending = 0;
    let pendingNeedsProbe = 0;
    let excludedBarcode = 0;
    let excludedCompliant = 0;
    let excludedNoReference = 0;
    let excludedModelReferenceOnly = 0;
    let anomalyMissingFamily = 0;
    let anomalyUnsupportedMime = 0;
    let anomalyMissingDimensions = 0;
    const byKind: Record<string, number> = {};
    for (const candidate of candidates) {
      const { file } = candidate;
      byKind[file.kind] = (byKind[file.kind] ?? 0) + 1;
      if (file.width === null || file.height === null) anomalyMissingDimensions += 1;
      if (candidate.migrationStatus === 'applied') {
        applied += 1;
      } else if (candidate.migrationStatus === 'failed') {
        failed += 1;
      } else if (candidate.migrationStatus === 'skipped') {
        skipped += 1;
      } else if (candidate.barcodeEvidence) {
        excludedBarcode += 1;
      } else if (isCompliantWebpFile(file)) {
        excludedCompliant += 1;
      } else if (file.family_id === null) {
        anomalyMissingFamily += 1;
      } else if (!SOURCE_MIMES.has(file.mime)) {
        anomalyUnsupportedMime += 1;
      } else if (!candidate.hasDisplayReference) {
        excludedNoReference += 1;
        if (candidate.hasAnyFileRef) excludedModelReferenceOnly += 1;
      } else {
        pending += 1;
        if (file.width === null || file.height === null) pendingNeedsProbe += 1;
      }
    }
    return {
      total: candidates.length,
      applied,
      failed,
      skipped,
      pending,
      pendingNeedsProbe,
      excludedBarcode,
      excludedCompliant,
      excludedNoReference,
      excludedModelReferenceOnly,
      anomalyMissingFamily,
      anomalyUnsupportedMime,
      anomalyMissingDimensions,
      byKind,
    };
  }

  /**
   * 执行一批迁移。
   *
   * @param input 单批上限、本轮开始时间与请求标识。
   * @returns 本批处理/成功/失败/跳过计数；失败记录在下一轮可重试。
   */
  public async applyBatch(input: {
    readonly limit: number;
    readonly runStartedAt: Date;
    readonly requestId: string;
  }): Promise<MediaWebpMigrationBatchResult> {
    const limit = Math.max(1, Math.trunc(input.limit));
    const candidates = await this.uow.runSystem(
      { requestId: `${input.requestId}:list`, timeoutMs: 10_000 },
      async (tx) =>
        listMigrationCandidates(tx, {
          eligibleOnly: true,
          runStartedAt: input.runStartedAt,
          limit,
        }),
    );
    let applied = 0;
    let failed = 0;
    let skipped = 0;
    for (const candidate of candidates) {
      try {
        const outcome = await this.migrateCandidate(candidate, input.requestId);
        if (outcome === 'applied') applied += 1;
        else skipped += 1;
      } catch (error: unknown) {
        failed += 1;
        await this.recordFailure(candidate.file, error, input.requestId);
      }
    }
    return { processed: candidates.length, applied, failed, skipped };
  }

  /** 跳过候选并写入 skipped 记录。 */
  private async recordSkipped(
    candidate: MediaWebpMigrationCandidate,
    reason: string,
    requestId: string,
  ): Promise<'skipped'> {
    try {
      await this.uow.runSystem(
        { requestId: `${requestId}:skip:${candidate.file.id}`, timeoutMs: 5_000 },
        async (tx) => {
          const old = await lockMigrationFile(tx, candidate.file.id);
          if (old === null) return;
          const record = await selectMigrationRecord(tx, old.id);
          if (record !== null && (record.status === 'applied' || record.status === 'skipped')) {
            return;
          }
          await upsertMigrationSkipped(tx, { oldFile: old, reason });
        },
      );
    } catch (error: unknown) {
      this.logger?.warn({ err: error, fileId: candidate.file.id, reason }, '写入迁移跳过记录失败');
    }
    return 'skipped';
  }

  /** 记录失败（不覆盖 applied）。 */
  private async recordFailure(
    file: FileRow,
    error: unknown,
    requestId: string,
  ): Promise<void> {
    const failure = describeMigrationFailure(error);
    try {
      await this.uow.runSystem(
        { requestId: `${requestId}:fail:${file.id}`, timeoutMs: 5_000 },
        async (tx) => {
          await upsertMigrationFailed(tx, {
            oldFile: file,
            reason: failure.reason,
            lastError: failure.message,
          });
        },
      );
    } catch (recordError: unknown) {
      this.logger?.warn(
        { err: recordError, fileId: file.id, reason: failure.reason },
        '写入迁移失败记录失败',
      );
    }
  }

  /** 预分类：无需转换时返回原因；可转换返回 null。 */
  private async precheck(candidate: MediaWebpMigrationCandidate): Promise<string | null> {
    const { file } = candidate;
    if (hasBarcodeEvidence(file)) return 'barcode_source';
    if (isCompliantWebpFile(file)) return 'already_webp_compliant';
    if (file.family_id === null) return 'missing_family';
    if (!SOURCE_MIMES.has(file.mime)) return 'unsupported_mime';
    const referenced = await this.uow.runSystem(
      { requestId: `media.webp.precheck:${file.id}`, timeoutMs: 5_000 },
      async (tx) => hasDisplayReference(tx, file.id),
    );
    return referenced ? null : 'no_display_reference';
  }

  /** 迁移单个候选；返回 applied/skipped。 */
  private async migrateCandidate(
    candidate: MediaWebpMigrationCandidate,
    requestId: string,
  ): Promise<'applied' | 'skipped'> {
    if (candidate.migrationStatus === 'skipped') return 'skipped';
    if (candidate.migrationStatus === 'applied') return 'skipped';
    const skipReason = await this.precheck(candidate);
    if (skipReason !== null) return this.recordSkipped(candidate, skipReason, requestId);
    const { file } = candidate;
    const familyId = file.family_id;
    if (familyId === null) return this.recordSkipped(candidate, 'missing_family', requestId);
    let buffer: Buffer | null;
    try {
      buffer = await readObjectBuffer(this.store, file.storage_key);
    } catch {
      throw new MediaWebpMigrationError('storage_error', '读取旧文件字节失败');
    }
    if (buffer === null) {
      throw new MediaWebpMigrationError('missing_storage_object', '旧文件字节缺失');
    }
    const encoded = await this.encodeForFamily(file, familyId, buffer);
    if (encoded === null) {
      return this.recordSkipped(candidate, 'already_webp_compliant', requestId);
    }
    let stored;
    try {
      stored = await this.store.putBuffer(encoded.data);
    } catch {
      throw new MediaWebpMigrationError('storage_error', '写入新 WebP 字节失败');
    }
    const originalName =
      file.original_name === null || file.original_name.length === 0
        ? null
        : toWebpFileName(file.original_name);
    const outcome = await this.uow.runSystem(
      { requestId: `${requestId}:commit:${file.id}`, timeoutMs: 30_000 },
      async (tx) => {
        const old = await lockMigrationFile(tx, file.id);
        if (old === null) return 'skipped';
        const record = await selectMigrationRecord(tx, old.id);
        if (record !== null && (record.status === 'applied' || record.status === 'skipped')) {
          return 'skipped';
        }
        const oldSkip = old.state !== 'committed' || old.deleted_at !== null
          ? 'source_unavailable'
          : hasBarcodeEvidence(old)
          ? 'barcode_source'
          : isCompliantWebpFile(old)
            ? 'already_webp_compliant'
            : old.family_id === null
              ? 'missing_family'
              : !SOURCE_MIMES.has(old.mime)
                ? 'unsupported_mime'
                : (await hasDisplayReference(tx, old.id))
                  ? null
                  : 'no_display_reference';
        if (oldSkip !== null) {
          await upsertMigrationSkipped(tx, { oldFile: old, reason: oldSkip });
          return 'skipped';
        }
        const familyId = old.family_id;
        if (familyId === null) {
          await upsertMigrationSkipped(tx, { oldFile: old, reason: 'missing_family' });
          return 'skipped';
        }
        const rows = await selectFilesBySha(tx, encoded.sha256Hex);
        let newFile = findReusableDisplayFile(rows, familyId);
        if (newFile === null && rows.length > 0) {
          throw new MediaWebpMigrationError('cross_family_conflict', '新内容摘要已被不可复用的文件占用');
        }
        if (newFile === null) {
          const inserted = await insertCommittedFile(tx, {
            familyId,
            storageKey: stored.storageKey,
            sha256Hex: encoded.sha256Hex,
            mime: 'image/webp',
            originalName,
            sizeBytes: encoded.sizeBytes,
            kind: old.kind,
            source: 'media_webp_migration',
            width: encoded.width,
            height: encoded.height,
            meta: { derivatives: { status: 'queued', displayFileId: null, thumbFileId: null } },
          });
          if (inserted === null) {
            const raced = await selectFilesBySha(tx, encoded.sha256Hex);
            newFile = findReusableDisplayFile(raced, familyId);
            if (newFile === null) {
              throw new MediaWebpMigrationError('cross_family_conflict', '新内容摘要在提交时被占用');
            }
          } else {
            newFile = inserted;
          }
        }
        if (await findItemPhotoMigrationConflict(tx, old.id, newFile.id)) {
          throw new MediaWebpMigrationError('item_photo_conflict', '同一物品已同时引用旧文件与新文件');
        }
        const references = await migrateDisplayReferences(tx, old.id, newFile.id);
        if (await hasDisplayReference(tx, old.id)) {
          throw new MediaWebpMigrationError('references_remaining', '迁移后旧文件仍有展示引用');
        }
        await upsertMigrationApplied(tx, {
          oldFile: old,
          newFileId: newFile.id,
          newSha256Hex: encoded.sha256Hex,
          newSizeBytes: encoded.sizeBytes,
          newWidth: encoded.width,
          newHeight: encoded.height,
          newStorageKey: newFile.storage_key,
        });
        await insertMigrationAudit(tx, {
          familyId,
          oldFile: old,
          newFileId: newFile.id,
          newWidth: encoded.width,
          newHeight: encoded.height,
          newSizeBytes: encoded.sizeBytes,
          references,
          requestId,
        });
        if (this.jobs !== undefined) {
          await this.jobs.enqueueThumbnail(tx, { fileId: newFile.id, familyId });
        }
        this.logger?.info(
          { oldFileId: old.id, newFileId: newFile.id, references },
          '历史展示图片已迁移为 WebP',
        );
        return 'applied';
      },
    );
    return outcome;
  }

  /**
   * 按家庭冲突情况选择 WebP 编码。
   *
   * @returns 选中编码；源本已是合规 WebP 时返回 null。
   */
  private async encodeForFamily(
    file: FileRow,
    familyId: string,
    buffer: Buffer,
  ): Promise<NormalizedUploadImage | null> {
    const efforts: Array<number | undefined> = [undefined, ...CONFLICT_EFFORTS];
    for (const effort of efforts) {
      const normalized = await this.codec.normalizeUpload(
        buffer,
        file.mime,
        effort === undefined ? {} : { effort },
      );
      if (!normalized.converted) {
        return null;
      }
      const rows = await this.uow.runSystem(
        { requestId: `media.webp.conflict:${normalized.sha256Hex.slice(0, 16)}`, timeoutMs: 5_000 },
        async (tx) => selectFilesBySha(tx, normalized.sha256Hex),
      );
      if (findReusableDisplayFile(rows, familyId) !== null || rows.length === 0) {
        return normalized;
      }
    }
    throw new MediaWebpMigrationError('cross_family_conflict', '所有 WebP 编码均与其他家庭内容冲突');
  }
}

/**
 * 创建历史图片 WebP 迁移服务。
 *
 * @param options 事务、存储、编解码与任务端口。
 * @returns 迁移服务实例。
 */
export function createMediaWebpMigrationService(
  options: MediaWebpMigrationServiceOptions,
): MediaWebpMigrationService {
  return new MediaWebpMigrationService(options);
}
