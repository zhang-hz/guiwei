/**
 * 媒体派生资产服务：把 Worker 生成的图片缓冲写成 `files` 行（内容寻址 + 去重 + 引用登记）。
 *
 * 职责：为 models 模块的 `model.render` 管线提供「stage（落盘）→ persist（事务内建行/复用）」
 * 两步能力；files 表归 media 模块所有，其他模块不得直接写 SQL。
 *
 * 权威文档：`docs/architecture/backend/media-and-models.md` §4–§5、§6.2（派生资产复用与引用登记）；
 * `docs/architecture/implementation/model-and-ai.md` §6（视图集/渲染/幂等）。
 *
 * 约束：
 * - stage 在事务外执行（backend.md §5.2：事务内禁止文件 IO）；persist 在调用方事务内完成行写入，
 *   同事务可继续更新业务表（如 Clay revision 派生列）并登记 `file_refs`；
 * - 派生键写入 `meta.derivativeKey`，同键资产复用（不重复渲染/落盘）；
 * - 归属家庭允许 NULL（系统目录模型），按 `family_id IS NOT DISTINCT FROM` 精确匹配；
 * - 全局唯一 sha/storage_key 下跨归属相同内容返回 409 CONFLICT（不泄露其他家庭 fileId）。
 *
 * 维护归属：平台域后端（backend-platform）。
 */
import type { FileKind } from '@guiwei/shared';

import type { SqlExecutor } from '../../db/query.js';
import { mediaConflict } from './errors.js';
import type { MediaStore, PromotedObject } from './media-store.js';
import {
  insertCommittedFile,
  selectCommittedFileBySha,
  selectCommittedFileByShaExactFamily,
  selectFilesByDerivativeKey,
} from './repository.js';
import type { FileRow } from './types.js';

/** 已落盘的派生资产（事务外 stage 的结果）。 */
export interface StagedDerivative extends PromotedObject {
  /** 输出宽（像素）。 */
  readonly width: number;
  /** 输出高（像素）。 */
  readonly height: number;
}

/** 派生资产建行入参。 */
export interface PersistDerivativeInput {
  /** 归属家庭；null 表示系统目录资产。 */
  readonly familyId: string | null;
  /** 文件用途（本管线只允许模型派生 kind）。 */
  readonly kind: Extract<FileKind, 'model_thumb' | 'model_preview'>;
  /** MIME（固定 `image/webp`）。 */
  readonly mime: string;
  /** 结构化元数据（derivativeKey/modelId/revision/view 等）。 */
  readonly meta: Readonly<Record<string, unknown>>;
  /** 来源（固定 `worker`）。 */
  readonly source: string;
}

/** 媒体派生资产服务。 */
export class MediaDerivativeService {
  private readonly store: MediaStore;

  /**
   * @param store 存储端口（内容寻址写入）。
   */
  public constructor(store: MediaStore) {
    this.store = store;
  }

  /**
   * 事务外落盘一张派生图片。
   *
   * @param buffer 编码后的图片字节（WebP）。
   * @param dimensions 输出尺寸。
   * @returns 内容寻址归档结果。
   */
  public async stage(
    buffer: Buffer,
    dimensions: { readonly width: number; readonly height: number },
  ): Promise<StagedDerivative> {
    const promoted = await this.store.putBuffer(buffer);
    return { ...promoted, width: dimensions.width, height: dimensions.height };
  }

  /**
   * 事务内写入文件行（同内容/同归属复用既有行）。
   *
   * @param tx 调用方事务。
   * @param staged stage 结果。
   * @param input 归属、用途与元数据。
   * @returns 文件行（新建或既有）。
   * @throws {@link MediaError} 跨归属相同内容 409 `CONFLICT`（不含 fileId）。
   */
  public async persist(
    tx: SqlExecutor,
    staged: StagedDerivative,
    input: PersistDerivativeInput,
  ): Promise<FileRow> {
    const existing = await selectCommittedFileByShaExactFamily(tx, staged.sha256Hex, input.familyId);
    if (existing !== null) {
      return existing;
    }
    const inserted = await insertCommittedFile(tx, {
      familyId: input.familyId,
      storageKey: staged.storageKey,
      sha256Hex: staged.sha256Hex,
      mime: input.mime,
      originalName: null,
      sizeBytes: staged.sizeBytes,
      kind: input.kind,
      source: input.source,
      width: staged.width,
      height: staged.height,
      meta: input.meta,
    });
    if (inserted !== null) {
      return inserted;
    }
    const race = await selectCommittedFileBySha(tx, staged.sha256Hex, null);
    if (race !== null && race.family_id === input.familyId) {
      return race;
    }
    throw mediaConflict('派生资产内容与其他归属冲突，暂不支持跨归属复用');
  }

  /**
   * 按派生键查找已生成资产（同归属）。
   *
   * @param executor 事务/池执行器。
   * @param familyId 归属家庭；null 表示系统资产。
   * @param derivativeKey 派生键（sha256 十六进制）。
   * @returns 命中文件行（可能为空数组）。
   */
  public async findByDerivativeKey(
    executor: SqlExecutor,
    familyId: string | null,
    derivativeKey: string,
  ): Promise<readonly FileRow[]> {
    return selectFilesByDerivativeKey(executor, familyId, derivativeKey);
  }
}

/**
 * 创建媒体派生资产服务。
 *
 * @param store 存储端口。
 * @returns 派生资产服务实例。
 */
export function createMediaDerivativeService(store: MediaStore): MediaDerivativeService {
  return new MediaDerivativeService(store);
}
