/**
 * 上传服务：begin → content → complete 状态机、幂等、秒传/去重、配额与审计。
 *
 * 职责：实现 data-and-api §6.8 上传协议的服务端流程：
 * 1. `createUpload`：声明校验（MIME 白名单/大小/kind/referenceContext）+ 配额/并发/磁盘水位预检 + 写 `upload_sessions`；
 * 2. `writeContent`：流式写临时文件（边写边算 sha256，超声明立即中止）+ 魔数嗅探；
 * 3. `complete`：哈希/魔数/解码/尺寸校验 → 用户上传规范化 WebP（条码服务端导入显式跳过）→
 *    内容寻址归档 → 单事务写 `files` + 会话完成 + 审计 + 入队 `media.thumbnail`；
 *    同家庭相同最终内容 sha256 秒传复用 `files` 行；跨家庭相同内容 409 `CONFLICT`（不泄露 fileId，ADR-158）；
 * 4. `abort`/`getStatus`：取消与状态查询（仅创建者可见，跨用户统一 404）。
 *
 * 权威文档：`docs/architecture/implementation/data-and-api.md` §6.8、§6.10、§7.11；
 * `docs/architecture/backend/media-and-models.md` §4–§6；ADR-158（HEIC/去重口径）。
 *
 * 约束：
 * - 文件流写入不在数据库事务内（backend.md §5.2：事务内禁止文件流与大 IO）；
 * - 完成事务加 `upload_sessions` 行锁；配额与去重在同一事务复核；
 * - 审计与 `media.thumbnail` 任务与文件行同事务写入（§6.1 上传完成事务）。
 *
 * 维护归属：平台域后端（backend-platform）。
 */
import { createHash } from 'node:crypto';

import {
  toWebpFileName,
  type CreateUploadRequest,
  type CreateUploadResponse,
  type UploadContentResponse,
  type UploadStatusResponse,
} from '@guiwei/shared';

import type { FamilyScope } from '../../db/scope.js';
import type { SqlExecutor } from '../../db/query.js';
import type { UnitOfWork } from '../../db/uow.js';
import type { AppLogger } from '../../observability/logger.js';

import { MediaError, notFound, payloadTooLarge, unsupportedFormat, uploadStateInvalid } from './errors.js';
import type { ImageCodec } from './image-codec.js';
import { isUploadImageMime, UPLOAD_IMAGE_MIMES, type UploadImageMime } from './image-sniff.js';
import { type MediaStore } from './media-store.js';
import type { QuotaService } from './quota-service.js';
import { auditUploadRejection } from './upload-audit.js';
import { bufferChunks } from './upload-buffer.js';
import {
  findCompletedFile,
  isCompliantWebpFile,
  readUploadSource as readUploadSourceBytes,
} from './upload-completion.js';
import { sanitizeUploadFileName } from './upload-filename.js';
import {
  countOpenUploadSessions,
  insertCommittedFile,
  insertMediaAudit,
  insertUploadSession,
  markUploadSessionAborted,
  markFileBarcodeSource,
  markUploadSessionCompleted,
  mapUploadSessionRow,
  selectAccessibleFile,
  selectCommittedFileBySha,
  selectUploadSession,
  selectUploadSessionForUpdate,
  updateReceivedBytes,
} from './repository.js';
import { isUuid } from './support.js';
import { readDerivativeState, toUploadStatusDto } from './types.js';
import type {
  CompleteUploadResult,
  DerivativeState,
  FileRow,
  UploadSessionRow,
} from './types.js';

/** 上传会话有效期（毫秒）：1 小时；过期由 GC 标记，期间不可继续写入。 */
export const UPLOAD_SESSION_TTL_MS = 60 * 60 * 1_000;

/** 上传会话允许的文件类型。 */
export const UPLOAD_KINDS = ['item_photo', 'avatar', 'cabinet_photo', 'room_cover', 'reference_source'] as const;

/** `media.thumbnail` 任务入队端口（由组合根注入 jobs 基础设施）。 */
export interface MediaJobPort {
  /**
   * 同事务入队缩略图任务（幂等键 `media.thumbnail:<fileId>`）。
   *
   * @param tx 当前事务执行器（家庭事务或系统事务，由调用方决定）。
   * @param input 文件 ID 与家庭 ID。
   * @returns 任务 ID（重复入队返回既有活跃任务 ID）。
   */
  enqueueThumbnail(
    tx: SqlExecutor & { readonly scope: FamilyScope | null },
    input: { readonly fileId: string; readonly familyId: string },
  ): Promise<string>;
}

/** 服务端导入图片的归档入参（已通过来源侧校验的字节）。 */
export interface ImportImageInput {
  /** 完整图片字节；调用方负责来源侧大小上限。 */
  readonly bytes: Buffer;
  /** 由文件头归一出的 MIME；必须在上传白名单内。 */
  readonly mime: UploadImageMime;
  /** 归档后的原始文件名（仅展示/审计）。 */
  readonly fileName: string;
  /**
   * 文件来源标记；`catalog_barcode` 表示条码查询下载的商品图。
   *
   * @remarks 条码来源必须原样归档：服务端跳过 WebP 规范化并在 `files.source` /
   * `meta.barcodeSource` 留下排除证据。
   */
  readonly source: 'upload' | 'catalog_barcode';
  /** 关联请求 ID（上传审计使用）。 */
  readonly requestId: string;
}

/** 服务端导入图片的归档结果。 */
export interface ImportedImage {
  /** 已提交文件 ID（同家庭内容寻址复用）。 */
  readonly fileId: string;
  /** 图片像素宽度。 */
  readonly width: number;
  /** 图片像素高度。 */
  readonly height: number;
}

/** 上传内容来源（服务端登记，不由客户端声明）。 */
export type UploadFileSource = 'upload' | 'catalog_barcode';

/** 完成上传的可选服务端语义。 */
export interface CompleteUploadOptions {
  /**
   * 文件来源；缺省 `upload`。
   *
   * @remarks 只有服务端条码商品图导入传 `catalog_barcode`，此时强制跳过 WebP 规范化。
   */
  readonly source?: UploadFileSource;
}

/** 上传服务构造选项。 */
export interface UploadServiceOptions {
  /** 事务边界。 */
  readonly uow: UnitOfWork;
  /** 存储端口。 */
  readonly store: MediaStore;
  /** 图片编解码端口（完成校验）。 */
  readonly codec: ImageCodec;
  /** 配额服务。 */
  readonly quota: QuotaService;
  /** 任务入队端口。 */
  readonly jobs: MediaJobPort;
  /** 单文件上限（部署配置 `UPLOAD_MAX_BYTES`）。 */
  readonly uploadMaxBytes: number;
  /** 会话有效期（毫秒）；默认 {@link UPLOAD_SESSION_TTL_MS}。 */
  readonly sessionTtlMs?: number;
  /** 时钟注入（测试确定性）。 */
  readonly now?: () => Date;
  /** 日志器。 */
  readonly logger?: AppLogger;
}

/** 上传服务。 */
export class UploadService {
  private readonly uow: UnitOfWork;
  private readonly store: MediaStore;
  private readonly codec: ImageCodec;
  private readonly quota: QuotaService;
  private readonly jobs: MediaJobPort;
  private readonly uploadMaxBytes: number;
  private readonly sessionTtlMs: number;
  private readonly now: () => Date;
  private readonly logger: AppLogger | undefined;

  /**
   * @param options 事务/存储/编解码/配额/任务端口与配置。
   */
  public constructor(options: UploadServiceOptions) {
    this.uow = options.uow;
    this.store = options.store;
    this.codec = options.codec;
    this.quota = options.quota;
    this.jobs = options.jobs;
    this.uploadMaxBytes = options.uploadMaxBytes;
    this.sessionTtlMs = options.sessionTtlMs ?? UPLOAD_SESSION_TTL_MS;
    this.now = options.now ?? (() => new Date());
    this.logger = options.logger;
  }

  /**
   * 创建上传会话。
   *
   * @param scope 家庭作用域（创建者）。
   * @param request 共享请求体。
   * @param requestId 关联请求 ID（拒绝审计使用；缺省按创建者生成）。
   * @returns 创建响应（201）。
   * @throws {@link MediaError} 参数/配额/并发/磁盘水位失败。
   */
  public async createUpload(
    scope: FamilyScope,
    request: CreateUploadRequest,
    requestId?: string,
  ): Promise<CreateUploadResponse> {
    try {
      return await this.createUploadInternal(scope, request);
    } catch (error) {
      await auditUploadRejection({
        uow: this.uow,
        scope,
        stage: 'create',
        error,
        requestId: requestId ?? `media.upload.create:${scope.userId}`,
        summary: {
          kind: typeof request.kind === 'string' ? request.kind.slice(0, 32) : null,
          mime: typeof request.mime === 'string' ? request.mime.slice(0, 64) : null,
          sizeBytes: Number.isInteger(request.sizeBytes) ? request.sizeBytes : null,
          nameLength: typeof request.fileName === 'string' ? request.fileName.length : 0,
        },
        ...(this.logger === undefined ? {} : { logger: this.logger }),
      });
      throw error;
    }
  }

  /** 创建上传会话的内部实现（由 {@link createUpload} 统一补拒绝审计）。 */
  private async createUploadInternal(
    scope: FamilyScope,
    request: CreateUploadRequest,
  ): Promise<CreateUploadResponse> {
    if (!(UPLOAD_KINDS as readonly string[]).includes(request.kind)) {
      throw new MediaError('VALIDATION_FAILED', `不支持的文件类型：${request.kind}`);
    }
    if (!isUploadImageMime(request.mime)) {
      if (request.mime === 'image/heic' || request.mime === ('image/heif' as string)) {
        throw unsupportedFormat('HEIC/HEIF 暂不支持，请转换为 JPEG、PNG、WebP 或 AVIF 后重试');
      }
      throw new MediaError(
        'VALIDATION_FAILED',
        `不支持的图片类型：${request.mime}；仅支持 ${UPLOAD_IMAGE_MIMES.join('、')}`,
      );
    }
    if (request.sizeBytes > this.uploadMaxBytes) {
      throw payloadTooLarge(`文件超过单文件上限 ${this.uploadMaxBytes} 字节`);
    }
    if (request.kind === 'reference_source' && request.referenceContext !== 'model_generation') {
      throw new MediaError('VALIDATION_FAILED', '模型参考照片必须携带 referenceContext=model_generation');
    }
    const fileName = sanitizeUploadFileName(request.fileName);
    const now = this.now();
    const expiresAt = new Date(now.getTime() + this.sessionTtlMs);
    const created = await this.uow.run(
      scope,
      { requestId: `media.upload.create:${scope.userId}`, timeoutMs: 5_000 },
      async (tx) => {
        await this.quota.assertCreateAllowed(tx, scope.familyId, request.sizeBytes, now);
        return this.insertSession(tx, scope, request, fileName, expiresAt);
      },
    );
    return {
      uploadId: created.id,
      mode: 'api_stream',
      maxBytes: created.declared_size,
      expiresAt: created.expires_at.toISOString(),
      contentUrl: `/api/v1/media/uploads/${created.id}/content`,
    };
  }

  /** 事务内插入会话（拆出便于单测/读代码）。 */
  private async insertSession(
    tx: SqlExecutor,
    scope: FamilyScope,
    request: CreateUploadRequest,
    fileName: string,
    expiresAt: Date,
  ): Promise<UploadSessionRow> {
    return insertUploadSession(tx, {
      familyId: scope.familyId,
      userId: scope.userId,
      kind: request.kind as UploadSessionRow['kind'],
      declaredName: fileName.length === 0 ? null : fileName,
      declaredMime: request.mime,
      declaredSize: request.sizeBytes,
      sha256ExpectedHex: request.sha256 ?? null,
      expiresAt,
    });
  }

  /**
   * 写入上传内容（幂等覆盖；重试同一会话安全）。
   *
   * @param scope 家庭作用域（必须为创建者）。
   * @param uploadId 上传会话 ID。
   * @param source 请求体字节流。
   * @param requestId 关联请求 ID（拒绝审计使用）。
   * @returns 已接收字节数。
   * @throws {@link MediaError} 会话不可用/超声明/魔数与声明不符。
   */
  public async writeContent(
    scope: FamilyScope,
    uploadId: string,
    source: AsyncIterable<Uint8Array>,
    requestId?: string,
  ): Promise<UploadContentResponse> {
    try {
      return await this.writeContentInternal(scope, uploadId, source);
    } catch (error) {
      await auditUploadRejection({
        uow: this.uow,
        scope,
        stage: 'content',
        error,
        requestId: requestId ?? `media.upload.content:${uploadId}`,
        summary: {},
        entityId: uploadId,
        ...(this.logger === undefined ? {} : { logger: this.logger }),
      });
      throw error;
    }
  }

  /** 写入上传内容的内部实现（由 {@link writeContent} 统一补拒绝审计）。 */
  private async writeContentInternal(
    scope: FamilyScope,
    uploadId: string,
    source: AsyncIterable<Uint8Array>,
  ): Promise<UploadContentResponse> {
    const session = await this.loadOwnSession(scope, uploadId);
    this.assertSessionOpen(session);
    if (!isUploadImageMime(session.declared_mime)) {
      throw unsupportedFormat('该上传会话只接受图片格式');
    }
    if (session.declared_size > this.uploadMaxBytes) {
      throw payloadTooLarge('声明大小超过单文件上限');
    }
    let written;
    try {
      written = await this.store.writeUploadTemp(uploadId, source, session.declared_size);
    } catch (error: unknown) {
      if (error instanceof MediaError) {
        throw error;
      }
      throw new MediaError('INTERNAL', '上传写入失败，请重试');
    }
    if (written.sizeBytes !== session.declared_size) {
      await this.store.cleanupUploadTemp(uploadId);
      throw new MediaError(
        'VALIDATION_FAILED',
        `上传字节数与声明不一致（声明 ${session.declared_size}，实际 ${written.sizeBytes}）`,
      );
    }
    await this.uow.run(
      scope,
      { requestId: `media.upload.content:${uploadId}`, timeoutMs: 5_000 },
      async (tx) => {
        const current = await selectUploadSessionForUpdate(tx, uploadId);
        if (current === null || current.status !== 'open' || current.user_id !== scope.userId) {
          throw uploadStateInvalid('上传会话已不可写入');
        }
        await updateReceivedBytes(tx, uploadId, written.sizeBytes);
      },
    );
    return { uploadId, receivedBytes: written.sizeBytes };
  }

  /**
   * 完成上传：校验 → 归档 → 同事务写 files/审计/缩略图任务。
   *
   * @param scope 家庭作用域（必须为创建者）。
   * @param uploadId 上传会话 ID。
   * @param sha256Hex 请求体声明的整体 sha256。
   * @param requestId 请求标识（审计）。
   * @param options 服务端来源语义；条码商品图导入必须传 `catalog_barcode` 以跳过 WebP 规范化。
   * @returns 完成响应（201）；同家庭秒传返回既有 fileId 与派生状态。
   * @throws {@link MediaError} 会话状态/哈希/格式/配额/跨家庭冲突等失败。
   */
  public async complete(
    scope: FamilyScope,
    uploadId: string,
    sha256Hex: string,
    requestId: string,
    options: CompleteUploadOptions = {},
  ): Promise<CompleteUploadResult> {
    const source = options.source ?? 'upload';
    try {
      return await this.completeInternal(scope, uploadId, sha256Hex, requestId, source);
    } catch (error) {
      await auditUploadRejection({
        uow: this.uow,
        scope,
        stage: 'complete',
        error,
        requestId,
        summary: { source },
        entityId: uploadId,
        ...(this.logger === undefined ? {} : { logger: this.logger }),
      });
      throw error;
    }
  }

  /** 完成上传的内部实现（由 {@link complete} 统一补拒绝审计）。 */
  private async completeInternal(
    scope: FamilyScope,
    uploadId: string,
    sha256Hex: string,
    requestId: string,
    source: UploadFileSource,
  ): Promise<CompleteUploadResult> {
    const session = await this.loadOwnSession(scope, uploadId);
    if (session.status === 'completed') {
      const existing = await this.uow.run(
        scope,
        { requestId: `media.upload.completed:${uploadId}`, timeoutMs: 5_000 },
        async (tx) => findCompletedFile(tx, session, scope, sha256Hex),
      );
      if (existing !== null) {
        return this.toCompleteResult(existing, null);
      }
      throw uploadStateInvalid('上传会话已完成');
    }
    this.assertSessionOpen(session);
    const normalize = source !== 'catalog_barcode';
    // 秒传仅用于内容不会被服务端改写的场景：条码导入，或声明且实际已是合规 WebP。
    // JPEG/PNG/AVIF 与超长边 WebP 必须读取字节后才能判断最终内容，不能按源摘要复用旧原图。
    if (!normalize || session.declared_mime === 'image/webp') {
      const deduped = await this.loadCommittedBySha(scope, sha256Hex);
      if (deduped !== null && (!normalize || isCompliantWebpFile(deduped))) {
        return this.reuseExisting(scope, session, deduped, requestId, source, sha256Hex);
      }
    }
    const uploadSource = await readUploadSourceBytes(this.store, uploadId, session, sha256Hex);
    if (session.sha256_expected !== null && session.sha256_expected.toString('hex') !== uploadSource.actualSha) {
      throw new MediaError('VALIDATION_FAILED', '上传内容哈希与会话声明不一致，请重新上传');
    }
    const normalized = normalize
      ? await this.codec.normalizeUpload(uploadSource.buffer, session.declared_mime)
      : null;
    const probe =
      normalized === null
        ? await this.codec.probe(uploadSource.buffer, session.declared_mime)
        : null;
    const final = normalized === null
      ? {
          mime: session.declared_mime,
          width: probe!.width,
          height: probe!.height,
          sha256Hex: uploadSource.actualSha,
          sizeBytes: uploadSource.promoted.sizeBytes,
          converted: false,
        }
      : {
          mime: normalized.mime,
          width: normalized.width,
          height: normalized.height,
          sha256Hex: normalized.sha256Hex,
          sizeBytes: normalized.sizeBytes,
          converted: normalized.converted,
        };
    const stored =
      normalized !== null && normalized.converted
        ? await this.store.putBuffer(normalized.data)
        : uploadSource.promoted;
    const originalName =
      normalize && session.declared_name !== null && session.declared_name.length > 0
        ? toWebpFileName(session.declared_name)
        : session.declared_name;
    const now = this.now();
    const finalized = await this.uow.run(
      scope,
      { requestId: `media.upload.complete:${uploadId}`, timeoutMs: 10_000 },
      async (tx) => {
        const current = await selectUploadSessionForUpdate(tx, uploadId);
        if (current === null || current.user_id !== scope.userId) {
          throw notFound('上传会话不存在');
        }
        if (current.status === 'completed') {
          const existing = await findCompletedFile(tx, current, scope, sha256Hex);
          if (existing !== null) {
            return { file: existing, jobId: null as string | null, deduped: true };
          }
        }
        this.assertSessionOpen(current);
        const sameFamily = await selectCommittedFileBySha(tx, final.sha256Hex, scope.familyId);
        if (sameFamily !== null) {
          await markUploadSessionCompleted(tx, uploadId, current.declared_size, final.sha256Hex);
          if (source === 'catalog_barcode') {
            await markFileBarcodeSource(tx, sameFamily.id);
          }
          await insertMediaAudit(tx, {
            familyId: scope.familyId,
            actorUserId: scope.userId,
            action: 'media.upload.dedupe',
            entityType: 'file',
            entityId: sameFamily.id,
            summary: {
              kind: sameFamily.kind,
              sizeBytes: sameFamily.size_bytes,
              sha256: final.sha256Hex.slice(0, 16),
              mime: final.mime,
              source,
              converted: final.converted,
            },
            requestId,
          });
          return { file: sameFamily, jobId: null as string | null, deduped: true };
        }
        await this.quota.assertCompleteAllowed(
          tx,
          scope.familyId,
          final.sizeBytes,
          current.declared_size,
          now,
        );
        let file: FileRow;
        const meta: Record<string, unknown> = {
          derivatives: { status: 'queued', displayFileId: null, thumbFileId: null },
          ...(source === 'catalog_barcode' ? { barcodeSource: true } : {}),
        };
        const inserted = await insertCommittedFile(tx, {
          familyId: scope.familyId,
          storageKey: stored.storageKey,
          sha256Hex: final.sha256Hex,
          mime: final.mime,
          originalName,
          sizeBytes: final.sizeBytes,
          kind: current.kind,
          source,
          width: final.width,
          height: final.height,
          meta,
        });
        let deduped = false;
        if (inserted !== null) {
          file = inserted;
        } else {
          // 唯一约束命中：同家庭内容并发完成 → 复用；其他家庭 → 409（不泄露 fileId）。
          const race = await selectCommittedFileBySha(tx, final.sha256Hex, null);
          if (race === null) {
            throw new MediaError('INTERNAL', '文件内容冲突但未找到既有记录，请稍后重试');
          }
          if (race.family_id !== scope.familyId) {
            throw new MediaError('CONFLICT', '相同内容已存在于其他家庭，暂不支持跨家庭去重');
          }
          file = race;
          deduped = true;
          if (source === 'catalog_barcode') {
            await markFileBarcodeSource(tx, race.id);
          }
        }
        await markUploadSessionCompleted(tx, uploadId, current.declared_size, final.sha256Hex);
        await insertMediaAudit(tx, {
          familyId: scope.familyId,
          actorUserId: scope.userId,
          action: 'media.upload.complete',
          entityType: 'file',
          entityId: file.id,
          summary: {
            kind: file.kind,
            sizeBytes: file.size_bytes,
            sha256: final.sha256Hex.slice(0, 16),
            mime: file.mime,
            source,
            converted: final.converted,
          },
          requestId,
        });
        const jobId = deduped
          ? null
          : await this.jobs.enqueueThumbnail(tx, { fileId: file.id, familyId: scope.familyId });
        return { file, jobId, deduped };
      },
    );
    await this.store.cleanupUploadTemp(uploadId).catch(() => undefined);
    this.logger?.info(
      { uploadId, fileId: finalized.file.id, deduped: finalized.deduped },
      '媒体上传完成',
    );
    const derivative = readDerivativeState(finalized.file.meta);
    return this.toCompleteResult(finalized.file, finalized.jobId, derivative);
  }

  /** 秒传：复用既有 files 行并标记会话完成（同事务 + 审计）。 */
  private async reuseExisting(
    scope: FamilyScope,
    session: UploadSessionRow,
    existing: FileRow,
    requestId: string,
    source: UploadFileSource,
    finalSha256Hex: string,
  ): Promise<CompleteUploadResult> {
    await this.uow.run(
      scope,
      { requestId: `media.upload.dedupe:${session.id}`, timeoutMs: 5_000 },
      async (tx) => {
        const current = await selectUploadSessionForUpdate(tx, session.id);
        if (current === null || current.user_id !== scope.userId) {
          throw notFound('上传会话不存在');
        }
        if (current.status === 'open') {
          await markUploadSessionCompleted(tx, session.id, current.declared_size, finalSha256Hex);
          if (source === 'catalog_barcode') {
            await markFileBarcodeSource(tx, existing.id);
          }
          await insertMediaAudit(tx, {
            familyId: scope.familyId,
            actorUserId: scope.userId,
            action: 'media.upload.dedupe',
            entityType: 'file',
            entityId: existing.id,
            summary: {
              kind: existing.kind,
              sizeBytes: existing.size_bytes,
              sha256: existing.sha256.toString('hex').slice(0, 16),
              source,
            },
            requestId,
          });
        }
      },
    );
    await this.store.cleanupUploadTemp(session.id).catch(() => undefined);
    return this.toCompleteResult(existing, null);
  }

  /**
   * 中止上传会话。
   *
   * @param scope 家庭作用域（必须为创建者）。
   * @param uploadId 上传会话 ID。
   * @param requestId 请求标识（审计）。
   * @throws {@link MediaError} 会话不存在/已完成/非本人时失败。
   */
  public async abort(scope: FamilyScope, uploadId: string, requestId: string): Promise<void> {
    await this.uow.run(
      scope,
      { requestId: `media.upload.abort:${uploadId}`, timeoutMs: 5_000 },
      async (tx) => {
        const session = await selectUploadSessionForUpdate(tx, uploadId);
        if (session === null || session.user_id !== scope.userId || session.family_id !== scope.familyId) {
          throw notFound('上传会话不存在');
        }
        if (session.status === 'aborted') {
          return;
        }
        if (session.status !== 'open') {
          throw uploadStateInvalid('上传会话已完成或已过期，不能中止');
        }
        await markUploadSessionAborted(tx, uploadId);
        await insertMediaAudit(tx, {
          familyId: scope.familyId,
          actorUserId: scope.userId,
          action: 'media.upload.abort',
          entityType: 'upload_session',
          entityId: session.id,
          summary: { kind: session.kind, receivedBytes: session.received_bytes },
          requestId,
        });
      },
    );
    await this.store.cleanupUploadTemp(uploadId).catch(() => undefined);
  }

  /**
   * 读取上传状态（仅创建者）。
   *
   * @param scope 家庭作用域。
   * @param uploadId 上传会话 ID。
   * @returns 共享状态 DTO；过期未标记的 open 会话按 expired 展示。
   */
  public async getStatus(scope: FamilyScope, uploadId: string): Promise<UploadStatusResponse> {
    const session = await this.loadOwnSession(scope, uploadId);
    return toUploadStatusDto(session, this.now());
  }

  /**
   * 服务端导入图片：复用上传三段式归档为 `item_photo`，返回文件 ID 与像素尺寸。
   *
   * @param scope 家庭作用域（文件归属与内容寻址去重范围）。
   * @param input 已校验的字节、MIME、文件名、来源标记与请求 ID。
   * @returns 已提交文件 ID 与像素宽高；同家庭相同内容复用既有文件。
   * @throws {@link MediaError} 配额/格式/大小/存储失败；失败时尽力中止上传会话释放临时文件。
   *
   * @remarks 供商品图准备等「服务端来源」复用上传协议，不经过 HTTP 上传端点；
   * 文件流与解码仍在数据库事务外执行，完成事务只写 `files`、审计与缩略图任务。
   * `source='catalog_barcode'` 时强制跳过 WebP 规范化，原样归档并写入条码来源标记。
   */
  public async importImage(scope: FamilyScope, input: ImportImageInput): Promise<ImportedImage> {
    const sha256Hex = createHash('sha256').update(input.bytes).digest('hex');
    let uploadId: string | null = null;
    try {
      const created = await this.createUpload(
        scope,
        {
          fileName: input.fileName,
          mime: input.mime,
          sizeBytes: input.bytes.length,
          sha256: sha256Hex,
          kind: 'item_photo',
        },
        input.requestId,
      );
      uploadId = created.uploadId;
      await this.writeContent(scope, uploadId, bufferChunks(input.bytes), input.requestId);
      const completed = await this.complete(scope, uploadId, sha256Hex, input.requestId, {
        source: input.source,
      });
      const file = await this.uow.run(
        scope,
        { requestId: `media.import.committed:${completed.fileId}`, timeoutMs: 5_000 },
        async (tx) => selectAccessibleFile(tx, completed.fileId, scope.familyId),
      );
      if (file === null || file.width === null || file.height === null) {
        throw new MediaError('INTERNAL', '导入图片归档后缺少尺寸信息');
      }
      return { fileId: file.id, width: file.width, height: file.height };
    } catch (error: unknown) {
      if (uploadId !== null) {
        await this.abort(scope, uploadId, `${input.requestId}:import-abort`).catch(() => undefined);
      }
      throw error;
    }
  }

  /** 读取并校验归属（创建者 + 家庭）；不存在/跨用户统一 404。 */
  private async loadOwnSession(scope: FamilyScope, uploadId: string): Promise<UploadSessionRow> {
    if (!isUuid(uploadId)) {
      throw notFound('上传会话不存在');
    }
    const session = await this.uow.run(
      scope,
      { requestId: `media.upload.status:${uploadId}`, timeoutMs: 5_000 },
      async (tx) => selectUploadSession(tx, uploadId),
    );
    if (session === null || session.family_id !== scope.familyId || session.user_id !== scope.userId) {
      throw notFound('上传会话不存在');
    }
    return session;
  }

  /** 断言会话处于 open 且未过期。 */
  private assertSessionOpen(session: UploadSessionRow): void {
    if (session.status !== 'open') {
      throw uploadStateInvalid(`上传会话状态为 ${session.status}，不能继续操作`);
    }
    if (session.expires_at.getTime() <= this.now().getTime()) {
      throw uploadStateInvalid('上传会话已过期，请重新创建上传');
    }
  }

  /** 家庭内按内容哈希读取已提交文件。 */
  private async loadCommittedBySha(scope: FamilyScope, sha256Hex: string): Promise<FileRow | null> {
    return this.uow.run(
      scope,
      { requestId: `media.upload.dedupe-check:${sha256Hex.slice(0, 16)}`, timeoutMs: 5_000 },
      async (tx) => selectCommittedFileBySha(tx, sha256Hex, scope.familyId),
    );
  }

  /** 映射完成响应；派生状态优先使用文件 meta（缩略图任务完成会回写）。 */
  private toCompleteResult(file: FileRow, jobId: string | null, derivative?: DerivativeState): CompleteUploadResult {
    const state = derivative ?? readDerivativeState(file.meta);
    return {
      fileId: file.id,
      kind: file.kind,
      state: 'committed',
      derivativeJobId: jobId,
      derivatives: {
        displayFileId: state.displayFileId,
        thumbFileId: state.thumbFileId,
        status: state.displayFileId !== null && state.thumbFileId !== null ? 'ready' : state.status,
      },
    };
  }
}

/** 上传服务依赖装配函数（组合根使用）。 */
export function createUploadService(options: UploadServiceOptions): UploadService {
  return new UploadService(options);
}

/** 供测试/诊断：当前家庭 open 会话数。 */
export async function countOpenSessions(
  executor: SqlExecutor,
  familyId: string,
  now: Date,
): Promise<number> {
  return countOpenUploadSessions(executor, familyId, now);
}

/** 再导出映射函数，便于测试断言。 */
export { mapUploadSessionRow };
