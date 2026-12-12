/**
 * 文件访问与引用服务：鉴权读取、内容寻址 URL、file_refs 生命周期。
 *
 * 职责：
 * - `openContent`：按 fileId 读取同家庭（或系统）已提交文件，返回流与响应头所需元数据；
 *   跨家庭/不存在统一 404，不泄露存在性；不暴露磁盘路径。
 * - `fileUrl`：生成对外的同源内容寻址地址（`/api/v1/media/:fileId/content`，不透明 ID）。
 * - `attachRef` / `releaseRef`：供 items/models 等其他模块在**自己的事务内**登记/解除文件引用
 *   （只登记引用，不复制、不删除文件本体）。
 *
 * 权威文档：`docs/architecture/implementation/data-and-api.md` §6.10（图片与缩略图访问）、§7.11；
 * `docs/architecture/backend/media-and-models.md` §4（引用与 GC）。
 *
 * 约束：URL 不包含 storage_key/磁盘路径；未授权/跨家庭一律 404；物理删除只由 GC 在无引用时执行。
 *
 * 维护归属：平台域后端（backend-platform）。
 */
import type { FamilyScope } from '../../db/scope.js';
import type { SqlExecutor } from '../../db/query.js';
import type { UnitOfWork } from '../../db/uow.js';
import { API_BASE_PATH } from '@guiwei/shared';

import { notFound } from './errors.js';
import type { MediaStore } from './media-store.js';
import {
  attachFileRef,
  countFileRefs,
  lockFileRow,
  reconcileUnreferencedFiles,
  releaseFileRef,
  reviveSoftDeletedFile,
  selectAccessibleFile,
  selectCommittedSystemFile,
  softDeleteFileIfUnreferenced,
  type ReconcileUnreferencedFilesResult,
} from './repository.js';
import { isUuid } from './support.js';
import type { FileContentHandle, FileOwnerType } from './types.js';

/** 文件访问服务构造选项。 */
export interface FileAccessServiceOptions {
  /** 事务边界。 */
  readonly uow: UnitOfWork;
  /** 存储端口。 */
  readonly store: MediaStore;
}

/** 文件访问与引用服务。 */
export class FileAccessService {
  private readonly uow: UnitOfWork;
  private readonly store: MediaStore;

  /**
   * @param options 事务与存储。
   */
  public constructor(options: FileAccessServiceOptions) {
    this.uow = options.uow;
    this.store = options.store;
  }

  /**
   * 生成内容访问地址（不透明 fileId；同源鉴权 Cookie）。
   *
   * @param fileId 文件 ID。
   * @returns 形如 `/api/v1/media/<id>/content` 的相对地址。
   */
  public fileUrl(fileId: string): string {
    return `${API_BASE_PATH}/media/${fileId}/content`;
  }

  /**
   * 打开已鉴权文件内容。
   *
   * @param scope 家庭作用域。
   * @param fileId 文件 ID。
   * @returns 文件行 + 内容流 + 弱 ETag。
   * @throws {@link import('./errors.js').MediaError} 文件不存在/跨家庭/物理对象缺失时 404。
   */
  public async openContent(scope: FamilyScope, fileId: string): Promise<FileContentHandle> {
    if (!isUuid(fileId)) {
      throw notFound('文件不存在');
    }
    const file = await this.uow.run(
      scope,
      { requestId: `media.file.open:${fileId}`, timeoutMs: 5_000 },
      async (tx) => selectAccessibleFile(tx, fileId, scope.familyId),
    );
    if (file === null) {
      throw notFound('文件不存在');
    }
    const stat = await this.store.statObject(file.storage_key);
    if (stat === null) {
      throw notFound('文件不存在');
    }
    const shaHex = file.sha256.toString('hex');
    return {
      file,
      stream: this.store.getStream(file.storage_key),
      etag: `W/"${shaHex.slice(0, 16)}"`,
    };
  }

  /**
   * 打开系统资产内容（`files.family_id IS NULL`；系统库生成/评价使用）。
   *
   * @param fileId 文件 ID。
   * @returns 文件行 + 内容流 + 弱 ETag。
   * @throws {MediaError} 文件不存在/非系统资产/物理对象缺失时 404。
   */
  public async openSystemContent(fileId: string): Promise<FileContentHandle> {
    if (!isUuid(fileId)) {
      throw notFound('文件不存在');
    }
    const file = await this.uow.runSystem(
      { requestId: `media.file.open-system:${fileId}`, timeoutMs: 5_000 },
      async (tx) => selectCommittedSystemFile(tx, fileId),
    );
    if (file === null) {
      throw notFound('文件不存在');
    }
    const stat = await this.store.statObject(file.storage_key);
    if (stat === null) {
      throw notFound('文件不存在');
    }
    const shaHex = file.sha256.toString('hex');
    return {
      file,
      stream: this.store.getStream(file.storage_key),
      etag: `W/"${shaHex.slice(0, 16)}"`,
    };
  }

  /**
   * 在调用方事务内登记文件引用。
   *
   * @param tx 调用方事务（通常为 items/models 的家庭事务）。
   * @param fileId 文件 ID。
   * @param ownerType 引用方类型。
   * @param ownerId 引用方 ID。
   * @remarks 幂等；若文件此前因无引用被软删（GC 宽限期内），登记引用时恢复为 committed，
   * 避免「恢复物品/重新引用」得到 404。
   */
  public async attachRef(
    tx: SqlExecutor,
    fileId: string,
    ownerType: FileOwnerType,
    ownerId: string,
  ): Promise<void> {
    await lockFileRow(tx, fileId);
    await reviveSoftDeletedFile(tx, fileId);
    await attachFileRef(tx, fileId, ownerType, ownerId);
  }

  /**
   * 在调用方事务内解除文件引用；**若已无任何引用，立即软删文件**。
   *
   * @param tx 调用方事务。
   * @param fileId 文件 ID。
   * @param ownerType 引用方类型。
   * @param ownerId 引用方 ID。
   * @returns 是否因无剩余引用而软删（内容路由随即 404；物理字节由 GC 宽限回收）。
   */
  public async releaseRef(
    tx: SqlExecutor,
    fileId: string,
    ownerType: FileOwnerType,
    ownerId: string,
  ): Promise<boolean> {
    await lockFileRow(tx, fileId);
    await releaseFileRef(tx, fileId, ownerType, ownerId);
    return softDeleteFileIfUnreferenced(tx, fileId);
  }

  /**
   * 对账修复：软删超过宽限期仍无引用的 committed 文件（历史脏数据兜底）。
   *
   * @remarks 非终态 Run 的媒体资产（`files.meta.runId` 或检查点五视图）即使暂未登记
   * `file_refs` 也不软删，见 {@link reconcileUnreferencedFiles}。
   *
   * @param executor 事务执行器。
   * @param olderThanMs 宽限期（毫秒）；默认 24h。
   * @returns 软删文件数与被非终态 Run 资产保护而保留的文件数。
   */
  public async reconcileReferences(
    executor: SqlExecutor,
    olderThanMs?: number,
  ): Promise<ReconcileUnreferencedFilesResult> {
    return reconcileUnreferencedFiles(executor, olderThanMs);
  }

  /**
   * 读取文件引用数（GC/诊断用）。
   *
   * @param executor 事务/连接执行器。
   * @param fileId 文件 ID。
   * @returns 引用行数。
   */
  public async refCount(executor: SqlExecutor, fileId: string): Promise<number> {
    return countFileRefs(executor, fileId);
  }
}

/**
 * 创建文件访问服务。
 *
 * @param options 事务与存储。
 * @returns 文件访问服务实例。
 */
export function createFileAccessService(options: FileAccessServiceOptions): FileAccessService {
  return new FileAccessService(options);
}
