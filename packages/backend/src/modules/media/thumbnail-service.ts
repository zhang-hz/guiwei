/**
 * 缩略图派生服务：`media.thumbnail` 任务的核心实现。
 *
 * 职责：读取源图 → 解码（EXIF 自动方向、去元数据、不放大）→ 生成 1600w 展示图与 400w 缩略图
 * → 内容寻址落盘 → 家庭作用域事务内写派生 `files` 行、回写源文件 `meta.derivatives` 并审计。
 *
 * 权威文档：`docs/architecture/implementation/data-and-api.md` §6.8（服务端重编码去 EXIF/GPS）、§6.10；
 * `docs/architecture/backend/media-and-models.md` §5（缩略图档位）；ADR-158（显式 quality/尺寸）。
 *
 * 约束：
 * - 幂等：源文件 meta 已标记 ready 时直接返回；派生文件按内容寻址 + 全局 sha 唯一索引复用既有行；
 * - 家庭作用域写入通过 {@link ThumbnailWritePort} 注入（生产为 `withFamilyTransaction`，测试用内存端口）；
 * - 显式 quality/宽度，不静默降质；失败由 Worker 任务重试策略处理。
 *
 * 维护归属：平台域后端（backend-platform）。
 */
import type { FamilyScope } from '../../db/scope.js';
import type { SqlExecutor } from '../../db/query.js';
import type { AppLogger } from '../../observability/logger.js';

import { MediaError, notFound, unsupportedFormat } from './errors.js';
import type { ImageCodec } from './image-codec.js';
import { isUploadImageMime } from './image-sniff.js';
import type { MediaStore } from './media-store.js';
import {
  insertCommittedFile,
  insertMediaAudit,
  selectCommittedFileBySha,
  selectFileById,
  updateFileMeta,
} from './repository.js';
import { readDerivativeState } from './types.js';
import type { FileRow } from './types.js';

/** 家庭事务写入端口：生产实现包装 `JobHandlerContext.withFamilyTransaction`。 */
export interface ThumbnailWritePort {
  /**
   * 在家庭作用域短事务内执行写操作。
   *
   * @typeParam T 返回值。
   * @param work 事务体；`tx.scope` 提供家庭/操作者快照。
   * @returns 事务提交后的返回值。
   */
  run<T>(work: (tx: SqlExecutor & { readonly scope: FamilyScope }) => Promise<T>): Promise<T>;
}

/** 缩略图任务结果。 */
export interface ThumbnailResult {
  /** 源文件 ID。 */
  readonly sourceFileId: string;
  /** 1600w 展示图文件 ID。 */
  readonly displayFileId: string;
  /** 400w 缩略图文件 ID。 */
  readonly thumbFileId: string;
  /** 是否因已完成而跳过（幂等重放）。 */
  readonly skipped: boolean;
}

/** 缩略图服务构造选项。 */
export interface ThumbnailServiceOptions {
  /** 存储端口。 */
  readonly store: MediaStore;
  /** 图片编解码端口。 */
  readonly codec: ImageCodec;
  /** 日志器。 */
  readonly logger?: AppLogger;
}

/** 缩略图服务。 */
export class ThumbnailService {
  private readonly store: MediaStore;
  private readonly codec: ImageCodec;
  private readonly logger: AppLogger | undefined;

  /**
   * @param options 存储与编解码端口。
   */
  public constructor(options: ThumbnailServiceOptions) {
    this.store = options.store;
    this.codec = options.codec;
    this.logger = options.logger;
  }

  /**
   * 为源文件生成派生资产（幂等）。
   *
   * @param sourceFileId 源文件 ID（`item_photo`/`avatar`/`cabinet_photo`/`room_cover`/`reference_source`）。
   * @param port 家庭作用域写入端口。
   * @param progress 可选进度回调（阶段名）。
   * @returns 派生结果。
   * @throws {@link MediaError} 源文件不存在/非图片/解码失败等（由 Worker 按任务语义结算）。
   */
  public async process(
    sourceFileId: string,
    port: ThumbnailWritePort,
    progress?: (stage: string) => Promise<void>,
  ): Promise<ThumbnailResult> {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(sourceFileId)) {
      throw notFound('源文件不存在');
    }
    await progress?.('loading');
    const source = await port.run(async (tx) => selectFileById(tx, sourceFileId));
    if (source === null || source.state !== 'committed' || source.deleted_at !== null) {
      throw notFound('源文件不存在或已删除');
    }
    if (!isUploadImageMime(source.mime)) {
      throw unsupportedFormat('该文件类型不生成图片派生资产');
    }
    const existing = readDerivativeState(source.meta);
    if (existing.status === 'ready' && existing.displayFileId !== null && existing.thumbFileId !== null) {
      return {
        sourceFileId,
        displayFileId: existing.displayFileId,
        thumbFileId: existing.thumbFileId,
        skipped: true,
      };
    }
    await progress?.('decoding');
    const buffer = await this.readObjectBuffer(source.storage_key);
    if (buffer === null) {
      throw notFound('源文件内容缺失，需重新上传');
    }
    const variants = await this.codec.derive(buffer, source.mime);
    await progress?.('encoding');
    const created: Partial<Record<'display' | 'thumb', string>> = {};
    for (const variant of variants) {
      const stored = await this.store.putBuffer(variant.data);
      const fileId = await port.run(async (tx) => {
        const familyId = tx.scope.familyId;
        const sameFamily = await selectCommittedFileBySha(tx, stored.sha256Hex, familyId);
        if (sameFamily !== null) {
          return sameFamily.id;
        }
        const inserted = await insertCommittedFile(tx, {
          familyId,
          storageKey: stored.storageKey,
          sha256Hex: stored.sha256Hex,
          mime: 'image/webp',
          originalName: null,
          sizeBytes: stored.sizeBytes,
          kind: variant.variant === 'display' ? 'item_photo_display' : 'item_photo_thumb',
          source: 'worker',
          width: variant.width,
          height: variant.height,
          meta: { sourceFileId, variant: variant.variant },
        });
        if (inserted !== null) {
          return inserted.id;
        }
        const race = await selectCommittedFileBySha(tx, stored.sha256Hex, null);
        if (race === null) {
          throw new MediaError('INTERNAL', '派生文件内容冲突但未找到既有记录');
        }
        if (race.family_id !== familyId) {
          throw new MediaError('CONFLICT', '派生内容与其他家庭冲突，需运维排查');
        }
        return race.id;
      });
      if (variant.variant === 'display') {
        created.display = fileId;
      } else {
        created.thumb = fileId;
      }
    }
    const displayFileId = created.display;
    const thumbFileId = created.thumb;
    if (displayFileId === undefined || thumbFileId === undefined) {
      throw new MediaError('INTERNAL', '派生资产生成不完整');
    }
    await progress?.('finalizing');
    await port.run(async (tx) => {
      const fresh = await selectFileById(tx, sourceFileId);
      if (fresh === null) {
        throw notFound('源文件不存在');
      }
      const merged = {
        ...fresh.meta,
        derivatives: {
          status: 'ready' as const,
          displayFileId,
          thumbFileId,
          width: fresh.width,
          height: fresh.height,
          variantSummary: variants.map((variant) => ({
            variant: variant.variant,
            width: variant.width,
            height: variant.height,
          })),
        },
      };
      await updateFileMeta(tx, sourceFileId, merged);
      await insertMediaAudit(tx, {
        familyId: tx.scope.familyId,
        actorUserId: tx.scope.userId,
        action: 'media.thumbnail.ready',
        entityType: 'file',
        entityId: sourceFileId,
        summary: { displayFileId, thumbFileId },
        requestId: null,
      });
    });
    this.logger?.info({ sourceFileId, displayFileId, thumbFileId }, '缩略图派生完成');
    return { sourceFileId, displayFileId, thumbFileId, skipped: false };
  }

  /** 读取对象完整字节（≤100MB 上传上限）。 */
  private async readObjectBuffer(storageKey: string): Promise<Buffer | null> {
    const info = await this.store.statObject(storageKey);
    if (info === null) {
      return null;
    }
    const chunks: Buffer[] = [];
    for await (const chunk of this.store.getStream(storageKey) as AsyncIterable<unknown>) {
      chunks.push(
        Buffer.isBuffer(chunk) ? chunk : typeof chunk === 'string' ? Buffer.from(chunk) : Buffer.from(chunk as Uint8Array),
      );
    }
    return Buffer.concat(chunks);
  }
}

/**
 * 创建缩略图派生服务。
 *
 * @param options 存储与编解码端口。
 * @returns 缩略图服务实例。
 */
export function createThumbnailService(options: ThumbnailServiceOptions): ThumbnailService {
  return new ThumbnailService(options);
}

/** 再导出源文件行类型，便于 worker handler 测试构造。 */
export type { FileRow };
