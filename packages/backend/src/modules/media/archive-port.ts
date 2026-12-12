/**
 * 媒体归档端口：导出产物（CSV/JSON ZIP）等归档文件的正式登记入口。
 *
 * 职责：把归档字节写入内容寻址 MediaStore（`MediaStore.putBuffer`），在同事务内登记
 * `files(kind='export_archive')` 与 `file_refs(owner_type='export_job')`；同内容同家庭幂等复用，
 * 解引用/GC 沿用 media 模块既有生命周期（`FileAccessService.releaseRef`/`media.gc`）。
 *
 * 权威文档：`data-and-api.md` §7.2/§7.16（导出）、§6.9（后台任务）；`media-and-models.md` §4；
 * ADR-151（导出为后台任务）。TSDoc 迁移背景见 task-77。
 *
 * 约束：只注册 export_archive 用途（其它 owner/kind 走各自端口）；跨家庭相同内容在全局唯一
 * sha 约束下返回 409 CONFLICT（不泄露他家庭 fileId）；归档字节不进入日志。
 *
 * 维护归属：平台域后端（backend-platform）。
 */
import { createHash } from 'node:crypto';

import type { SqlExecutor } from '../../db/query.js';
import type { FileOwnerType } from './types.js';
import { mediaConflict } from './errors.js';
import type { MediaStore } from './media-store.js';
import {
  attachFileRef,
  insertCommittedFile,
  selectCommittedFileBySha,
  selectCommittedFileByShaExactFamily,
} from './repository.js';

/** 归档写入入参。 */
export interface ArchiveInput {
  /** 归属家庭。 */
  readonly familyId: string;
  /** 归档字节（CSV/ZIP）。 */
  readonly bytes: Buffer;
  /** MIME（导出格式）。 */
  readonly mime: string;
  /** 下载展示名（只展示，不参与路径）。 */
  readonly originalName: string;
  /** 引用方类型（当前仅导出：`export_job`）。 */
  readonly ownerType: Extract<FileOwnerType, 'export_job'>;
  /** 引用方 id（`export_jobs.id`）。 */
  readonly ownerId: string;
  /** 业务元信息（format/rows 等，不含敏感内容）。 */
  readonly meta: Readonly<Record<string, unknown>>;
}

/** 归档写入结果。 */
export interface ArchivePutResult {
  /** 文件 id。 */
  readonly fileId: string;
  /** 内容 sha256（小写十六进制）。 */
  readonly sha256Hex: string;
  /** 字节数。 */
  readonly sizeBytes: number;
  /** 是否复用了同家庭既有归档（同内容）。 */
  readonly reused: boolean;
}

/** 媒体归档端口。 */
export interface MediaArchivePort {
  /**
   * 在调用方事务内登记归档文件（内容寻址 + 引用）。
   *
   * @param tx 家庭作用域事务执行器。
   * @param input 归属、字节、MIME、引用方与元信息。
   * @returns 文件 id 与复用标记。
   * @throws {@link import('./errors.js').MediaError} 跨家庭相同内容 409 `CONFLICT`。
   */
  putArchive(tx: SqlExecutor, input: ArchiveInput): Promise<ArchivePutResult>;
}

/** 媒体归档端口实现。 */
export class MediaArchiveService implements MediaArchivePort {
  private readonly store: MediaStore;

  public constructor(store: MediaStore) {
    this.store = store;
  }

  public async putArchive(tx: SqlExecutor, input: ArchiveInput): Promise<ArchivePutResult> {
    const sha256Hex = createHash('sha256').update(input.bytes).digest('hex');
    const promoted = await this.store.putBuffer(input.bytes);
    const existing = await selectCommittedFileByShaExactFamily(tx, sha256Hex, input.familyId);
    if (existing !== null) {
      if (existing.kind !== 'export_archive') {
        throw mediaConflict('相同内容已登记为其他用途，不能复用为导出归档');
      }
      await attachFileRef(tx, existing.id, input.ownerType, input.ownerId);
      return { fileId: existing.id, sha256Hex, sizeBytes: existing.size_bytes, reused: true };
    }
    const inserted = await insertCommittedFile(tx, {
      familyId: input.familyId,
      storageKey: promoted.storageKey,
      sha256Hex,
      mime: input.mime,
      originalName: input.originalName,
      sizeBytes: input.bytes.byteLength,
      kind: 'export_archive',
      source: 'worker',
      width: null,
      height: null,
      meta: input.meta,
    });
    if (inserted === null) {
      // 唯一约束命中：同内容已被并发登记（同家庭复用；跨家庭拒绝，不泄露）。
      const race = await selectCommittedFileBySha(tx, sha256Hex, null);
      if (race === null) {
        throw mediaConflict('归档内容冲突但未找到既有记录，请重试');
      }
      if (race.family_id !== input.familyId) {
        throw mediaConflict('相同内容已存在于其他家庭，暂不支持跨家庭复用');
      }
      await attachFileRef(tx, race.id, input.ownerType, input.ownerId);
      return { fileId: race.id, sha256Hex, sizeBytes: race.size_bytes, reused: true };
    }
    await attachFileRef(tx, inserted.id, input.ownerType, input.ownerId);
    return { fileId: inserted.id, sha256Hex, sizeBytes: inserted.size_bytes, reused: false };
  }
}

/**
 * 创建媒体归档端口。
 *
 * @param store 存储端口。
 * @returns `MediaArchivePort` 实现。
 */
export function createMediaArchivePort(store: MediaStore): MediaArchivePort {
  return new MediaArchiveService(store);
}
