/**
 * 媒体域门面服务：按 backend.md §4.5 的 `MediaService` 契约暴露统一入口。
 *
 * 职责：把上传（`UploadService`）与文件访问/引用（`FileAccessService`）组合为单一服务对象，
 * 供 items/models 等模块以「一个依赖」注入；方法语义与 backend.md §4.5 表一致。
 *
 * 权威文档：`docs/architecture/implementation/backend.md` §4.5（MediaService 接口）；
 * `docs/architecture/implementation/data-and-api.md` §6.8、§6.10、§7.11。
 *
 * 边界：门面只做委托，不复制业务规则；鉴权仍要求调用方传入已认证的家庭作用域，
 * 跨家庭/非创建者由底层 service 统一 404。
 *
 * 维护归属：平台域后端（backend-platform）。
 */
import type { FamilyScope } from '../../db/scope.js';
import type { SqlExecutor } from '../../db/query.js';
import type { CreateUploadRequest, UploadContentResponse } from '@guiwei/shared';

import type { FileAccessService } from './file-access-service.js';
import type { UploadService } from './upload-service.js';
import type {
  CompleteUploadResult,
  FileContentHandle,
  FileOwnerType,
  UploadStatusResult,
} from './types.js';

/** 门面构造选项。 */
export interface MediaServiceOptions {
  /** 上传服务。 */
  readonly upload: UploadService;
  /** 文件访问与引用服务。 */
  readonly access: FileAccessService;
}

/**
 * 媒体域门面服务。
 *
 * @remarks 每个方法直接委托到负责的 service；不在门面层扩展状态或缓存，避免语义分叉。
 */
export class MediaService {
  private readonly upload: UploadService;
  private readonly access: FileAccessService;

  /**
   * @param options 上传与访问服务。
   */
  public constructor(options: MediaServiceOptions) {
    this.upload = options.upload;
    this.access = options.access;
  }

  /** 创建上传会话（begin）。 */
  public createUpload(scope: FamilyScope, request: CreateUploadRequest): ReturnType<UploadService['createUpload']> {
    return this.upload.createUpload(scope, request);
  }

  /** 写入上传内容（content）。 */
  public writeContent(
    scope: FamilyScope,
    uploadId: string,
    source: AsyncIterable<Uint8Array>,
  ): Promise<UploadContentResponse> {
    return this.upload.writeContent(scope, uploadId, source);
  }

  /** 完成上传（complete）并排队缩略图任务。 */
  public complete(
    scope: FamilyScope,
    uploadId: string,
    sha256: string,
    requestId: string,
  ): Promise<CompleteUploadResult> {
    return this.upload.complete(scope, uploadId, sha256, requestId);
  }

  /** 中止上传（abort）。 */
  public abort(scope: FamilyScope, uploadId: string, requestId: string): Promise<void> {
    return this.upload.abort(scope, uploadId, requestId);
  }

  /** 读取上传状态。 */
  public getStatus(scope: FamilyScope, uploadId: string): Promise<UploadStatusResult> {
    return this.upload.getStatus(scope, uploadId);
  }

  /** 鉴权读取文件内容（openContent）。 */
  public openContent(scope: FamilyScope, fileId: string): Promise<FileContentHandle> {
    return this.access.openContent(scope, fileId);
  }

  /** 在调用方事务内登记文件引用（attach）。 */
  public attach(
    tx: SqlExecutor,
    fileId: string,
    ownerType: FileOwnerType,
    ownerId: string,
  ): Promise<void> {
    return this.access.attachRef(tx, fileId, ownerType, ownerId);
  }

  /** 在调用方事务内解除文件引用（release）。 */
  public release(
    tx: SqlExecutor,
    fileId: string,
    ownerType: FileOwnerType,
    ownerId: string,
  ): Promise<boolean> {
    return this.access.releaseRef(tx, fileId, ownerType, ownerId);
  }

  /**
   * 对账：软删超宽限期仍无引用的文件（历史脏数据兜底；非终态 Run 资产受保护）。
   *
   * @param executor 事务执行器。
   * @param olderThanMs 宽限期（毫秒）；缺省 24h。
   * @returns 软删文件数与被 Run 资产保护的文件数。
   */
  public reconcileReferences(
    executor: SqlExecutor,
    olderThanMs?: number,
  ): ReturnType<FileAccessService['reconcileReferences']> {
    return this.access.reconcileReferences(executor, olderThanMs);
  }
}

/**
 * 创建媒体域门面服务。
 *
 * @param options 上传与访问服务。
 * @returns 符合 backend.md §4.5 契约的门面实例。
 */
export function createMediaService(options: MediaServiceOptions): MediaService {
  return new MediaService(options);
}
