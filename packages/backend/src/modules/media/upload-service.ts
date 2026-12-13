/**
 * 上传服务：begin → content → complete 状态机、幂等、秒传/去重、配额与审计。
 *
 * 职责：实现 data-and-api §6.8 上传协议的服务端流程：
 * 1. `createUpload`：声明校验（MIME 白名单/大小/kind/referenceContext）+ 配额/并发/磁盘水位预检 + 写 `upload_sessions`；
 * 2. `writeContent`：流式写临时文件（边写边算 sha256，超声明立即中止）+ 魔数嗅探；
 * 3. `complete`：哈希/魔数/解码/尺寸校验 → 内容寻址归档 → 单事务写 `files` + 会话完成 + 审计 + 入队 `media.thumbnail`；
 *    同家庭相同 sha256 秒传复用 `files` 行；跨家庭相同内容 409 `CONFLICT`（不泄露 fileId，ADR-158）；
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

import type { CreateUploadRequest, CreateUploadResponse, UploadContentResponse, UploadStatusResponse } from '@guiwei/shared';

import type { FamilyScope } from '../../db/scope.js';
import type { SqlExecutor } from '../../db/query.js';
import type { UnitOfWork } from '../../db/uow.js';
import type { AppLogger } from '../../observability/logger.js';

import { MediaError, isMediaError, notFound, payloadTooLarge, unsupportedFormat, uploadStateInvalid } from './errors.js';
import type { ImageCodec } from './image-codec.js';
import { isUploadImageMime, UPLOAD_IMAGE_MIMES, type UploadImageMime } from './image-sniff.js';
import { storageKeyForSha, type MediaStore } from './media-store.js';
import type { QuotaService } from './quota-service.js';
import {
  countOpenUploadSessions,
  insertCommittedFile,
  insertMediaAudit,
  insertUploadSession,
  markUploadSessionAborted,
  insertMediaRejectionAudit,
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

/** 文件名最大长度（字符）；与共享 `CreateUploadRequest.fileName` 约束一致。 */
export const UPLOAD_FILE_NAME_MAX_LENGTH = 255;

/**
 * 清洗并校验客户端声明的原始文件名。
 *
 * 文件名只用于展示与审计关联，不参与磁盘路径（存储使用内容寻址键）；仍显式拒绝路径分隔符、
 * `.`/`..`、NUL 与控制字符，避免把路径穿越语义或日志注入带入下游。空文件名按「未提供」处理。
 *
 * @param raw 客户端声明的文件名。
 * @returns 清洗后的文件名；空字符串表示未提供。
 * @throws {@link MediaError} `VALIDATION_FAILED`：含路径分隔符、`.`/`..`、控制字符或超长。
 */
export function sanitizeUploadFileName(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return '';
  }
  if (trimmed === '.' || trimmed === '..') {
    throw new MediaError('VALIDATION_FAILED', '文件名非法');
  }
  if (trimmed.includes('/') || trimmed.includes('\\')) {
    throw new MediaError('VALIDATION_FAILED', '文件名不能包含路径分隔符');
  }
  for (const character of trimmed) {
    const code = character.codePointAt(0) ?? 0;
    if (code < 0x20 || code === 0x7f) {
      throw new MediaError('VALIDATION_FAILED', '文件名包含不可见控制字符');
    }
  }
  if (trimmed.length > UPLOAD_FILE_NAME_MAX_LENGTH) {
    throw new MediaError('VALIDATION_FAILED', `文件名超过 ${UPLOAD_FILE_NAME_MAX_LENGTH} 字符上限`);
  }
  return trimmed;
}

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
      await this.auditRejection(
        scope,
        'create',
        error,
        requestId ?? `media.upload.create:${scope.userId}`,
        {
          kind: typeof request.kind === 'string' ? request.kind.slice(0, 32) : null,
          mime: typeof request.mime === 'string' ? request.mime.slice(0, 64) : null,
          sizeBytes: Number.isInteger(request.sizeBytes) ? request.sizeBytes : null,
          nameLength: typeof request.fileName === 'string' ? request.fileName.length : 0,
        },
      );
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
      await this.auditRejection(
        scope,
        'content',
        error,
        requestId ?? `media.upload.content:${uploadId}`,
        {},
        uploadId,
      );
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
   * @returns 完成响应（201）；同家庭秒传返回既有 fileId 与派生状态。
   * @throws {@link MediaError} 会话状态/哈希/格式/配额/跨家庭冲突等失败。
   */
  public async complete(
    scope: FamilyScope,
    uploadId: string,
    sha256Hex: string,
    requestId: string,
  ): Promise<CompleteUploadResult> {
    try {
      return await this.completeInternal(scope, uploadId, sha256Hex, requestId);
    } catch (error) {
      await this.auditRejection(scope, 'complete', error, requestId, {}, uploadId);
      throw error;
    }
  }

  /** 完成上传的内部实现（由 {@link complete} 统一补拒绝审计）。 */
  private async completeInternal(
    scope: FamilyScope,
    uploadId: string,
    sha256Hex: string,
    requestId: string,
  ): Promise<CompleteUploadResult> {
    const session = await this.loadOwnSession(scope, uploadId);
    if (session.status === 'completed') {
      const existing = await this.loadCommittedBySha(scope, sha256Hex);
      if (existing !== null) {
        return this.toCompleteResult(existing, null);
      }
      throw uploadStateInvalid('上传会话已完成');
    }
    this.assertSessionOpen(session);
    // 秒传：同家庭已存在相同内容时直接复用，不要求临时文件。
    const deduped = await this.loadCommittedBySha(scope, sha256Hex);
    if (deduped !== null) {
      return this.reuseExisting(scope, session, deduped, requestId);
    }
    const tempStat = await this.store.statUploadTemp(uploadId);
    let actualSha: string;
    let buffer: Buffer;
    let promoted: { storageKey: string; sha256Hex: string; sizeBytes: number };
    if (tempStat === null) {
      // 重试路径：上一次 complete 已把对象归档但事务未提交（或临时文件被 GC 清理）。
      const retryStorageKey = storageKeyForSha(sha256Hex);
      const objectStat = await this.store.statObject(retryStorageKey);
      if (objectStat === null || objectStat.sizeBytes !== session.declared_size) {
        throw uploadStateInvalid('尚未写入上传内容，请先上传文件字节');
      }
      actualSha = sha256Hex;
      promoted = { storageKey: retryStorageKey, sha256Hex, sizeBytes: objectStat.sizeBytes };
      const objectBuffer = await readObjectBuffer(this.store, retryStorageKey);
      if (objectBuffer === null) {
        throw uploadStateInvalid('上传内容不存在，请重新上传');
      }
      buffer = objectBuffer;
    } else {
      if (tempStat.sizeBytes !== session.declared_size) {
        throw new MediaError(
          'VALIDATION_FAILED',
          `上传字节数与声明不一致（声明 ${session.declared_size}，实际 ${tempStat.sizeBytes}）`,
        );
      }
      const computedSha = await this.store.hashUploadTemp(uploadId);
      if (computedSha === null) {
        throw uploadStateInvalid('上传内容不存在，请重新上传');
      }
      if (computedSha !== sha256Hex) {
        throw new MediaError('VALIDATION_FAILED', '上传内容哈希与请求声明不一致，请重新上传');
      }
      const tempBuffer = await this.store.readUploadTemp(uploadId);
      if (tempBuffer === null) {
        throw uploadStateInvalid('上传内容不存在，请重新上传');
      }
      actualSha = computedSha;
      buffer = tempBuffer;
      promoted = await this.store.promoteUpload(uploadId, actualSha);
    }
    if (session.sha256_expected !== null && session.sha256_expected.toString('hex') !== actualSha) {
      throw new MediaError('VALIDATION_FAILED', '上传内容哈希与会话声明不一致，请重新上传');
    }
    const probe = await this.codec.probe(buffer, session.declared_mime);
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
          const existing = await selectCommittedFileBySha(tx, actualSha, scope.familyId);
          if (existing !== null) {
            return { file: existing, jobId: null as string | null, deduped: true };
          }
        }
        this.assertSessionOpen(current);
        await this.quota.assertCompleteAllowed(
          tx,
          scope.familyId,
          current.declared_size,
          current.declared_size,
          now,
        );
        let file: FileRow;
        const inserted = await insertCommittedFile(tx, {
          familyId: scope.familyId,
          storageKey: promoted.storageKey,
          sha256Hex: actualSha,
          mime: current.declared_mime,
          originalName: current.declared_name,
          sizeBytes: promoted.sizeBytes,
          kind: current.kind,
          source: 'upload',
          width: probe.width,
          height: probe.height,
          meta: { derivatives: { status: 'queued', displayFileId: null, thumbFileId: null } },
        });
        if (inserted !== null) {
          file = inserted;
        } else {
          // 唯一约束命中：同家庭内容并发完成 → 复用；其他家庭 → 409（不泄露 fileId）。
          const race = await selectCommittedFileBySha(tx, actualSha, null);
          if (race === null) {
            throw new MediaError('INTERNAL', '文件内容冲突但未找到既有记录，请稍后重试');
          }
          if (race.family_id !== scope.familyId) {
            throw new MediaError('CONFLICT', '相同内容已存在于其他家庭，暂不支持跨家庭去重');
          }
          file = race;
        }
        await markUploadSessionCompleted(tx, uploadId, current.declared_size);
        await insertMediaAudit(tx, {
          familyId: scope.familyId,
          actorUserId: scope.userId,
          action: 'media.upload.complete',
          entityType: 'file',
          entityId: file.id,
          summary: {
            kind: file.kind,
            sizeBytes: file.size_bytes,
            sha256: actualSha.slice(0, 16),
            mime: file.mime,
          },
          requestId,
        });
        const jobId = await this.jobs.enqueueThumbnail(tx, { fileId: file.id, familyId: scope.familyId });
        return { file, jobId, deduped: false };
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
          await markUploadSessionCompleted(tx, session.id, current.declared_size);
          await insertMediaAudit(tx, {
            familyId: scope.familyId,
            actorUserId: scope.userId,
            action: 'media.upload.dedupe',
            entityType: 'file',
            entityId: existing.id,
            summary: { kind: existing.kind, sizeBytes: existing.size_bytes, sha256: existing.sha256.toString('hex').slice(0, 16) },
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
   * @param input 已校验的字节、MIME、文件名与请求 ID。
   * @returns 已提交文件 ID 与像素宽高；同家庭相同内容复用既有文件。
   * @throws {@link MediaError} 配额/格式/大小/存储失败；失败时尽力中止上传会话释放临时文件。
   *
   * @remarks 供商品图准备等「服务端来源」复用上传协议，不经过 HTTP 上传端点；
   * 文件流与解码仍在数据库事务外执行，完成事务只写 `files`、审计与缩略图任务。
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
      const completed = await this.complete(scope, uploadId, sha256Hex, input.requestId);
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

  /**
   * 记录一次上传拒绝审计。
   *
   * 审计在业务事务之外以系统事务追加：业务事务失败会回滚，但仍需留下拒绝证据。
   * 摘要只包含阶段、错误码、声明类型/大小与文件名字符数；不记录文件名原文、字节内容或磁盘路径。
   *
   * @param scope 家庭作用域（操作者）。
   * @param stage 拒绝发生的阶段。
   * @param error 原始错误（用于提取稳定错误码）。
   * @param requestId 关联请求 ID。
   * @param summary 阶段相关摘要字段。
   * @param entityId 上传会话 ID（创建阶段没有）。
   */
  private async auditRejection(
    scope: FamilyScope,
    stage: 'create' | 'content' | 'complete',
    error: unknown,
    requestId: string,
    summary: Readonly<Record<string, unknown>>,
    entityId?: string,
  ): Promise<void> {
    const failureCode = isMediaError(error) ? error.code : 'INTERNAL';
    try {
      await this.uow.runSystem({ requestId: `media.upload.rejected:${requestId}`, timeoutMs: 2_000 }, async (tx) => {
        await insertMediaRejectionAudit(tx, {
          familyId: scope.familyId,
          actorUserId: scope.userId,
          action: 'upload.rejected',
          entityType: 'upload_session',
          entityId: entityId !== undefined && isUuid(entityId) ? entityId : null,
          failureCode,
          summary: { stage, ...summary },
          requestId,
        });
      });
    } catch (auditError) {
      this.logger?.warn(
        { err: auditError, requestId, familyId: scope.familyId, stage },
        '上传拒绝审计写入失败',
      );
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

/** 把已完整读入内存的图片切成上传服务可消费的字节流。 */
async function* bufferChunks(bytes: Buffer): AsyncGenerator<Uint8Array> {
  const chunkSize = 64 * 1024;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    yield bytes.subarray(offset, Math.min(offset + chunkSize, bytes.length));
  }
}

/** 读取对象完整字节（≤ 单文件上限，内存安全）。 */
async function readObjectBuffer(store: MediaStore, storageKey: string): Promise<Buffer | null> {
  const info = await store.statObject(storageKey);
  if (info === null) {
    return null;
  }
  const chunks: Buffer[] = [];
  for await (const chunk of store.getStream(storageKey) as AsyncIterable<unknown>) {
    chunks.push(
      Buffer.isBuffer(chunk) ? chunk : typeof chunk === 'string' ? Buffer.from(chunk) : Buffer.from(chunk as Uint8Array),
    );
  }
  return Buffer.concat(chunks);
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
