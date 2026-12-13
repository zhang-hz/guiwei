/**
 * 文件访问与引用服务：鉴权读取、内容寻址 URL、file_refs 生命周期。
 *
 * 职责：
 * - `openContent`：按 fileId 读取同家庭（或系统）已提交文件，返回流与响应头所需元数据；
 *   跨家庭/不存在统一 404，不泄露存在性；不暴露磁盘路径。
 * - `openPublicContent` / `openPublicModelAsset`：公开能力 URL 的读取端口——URL 本身即读取权限，
 *   仅返回图片类文件或（按内容摘要的）模型资产，导出归档等敏感文件一律 404。
 * - `fileUrl`：生成对外内容地址；部署配置 CDN 基址时指向公开能力 URL，否则保持同源私有路径。
 *   `privateFileUrl` 始终返回同源私有路径，供导出归档等必须鉴权的下载使用。
 * - `attachRef` / `releaseRef`：供 items/models 等其他模块在**自己的事务内**登记/解除文件引用
 *   （只登记引用，不复制、不删除文件本体）。
 *
 * 权威文档：`docs/architecture/implementation/data-and-api.md` §6.10（图片与缩略图访问）、§7.11；
 * `docs/architecture/backend/media-and-models.md` §4（引用与 GC）。
 *
 * 约束：URL 不包含 storage_key/磁盘路径；未授权/跨家庭一律 404；公开能力 URL 不提供签名/过期，
 * 只允许不可猜测的 UUID/sha256；物理删除只由 GC 在无引用时执行。
 *
 * 维护归属：平台域后端（backend-platform）。
 */
import { API_BASE_PATH, type FileKind } from '@guiwei/shared';

import type { FamilyScope } from '../../db/scope.js';
import type { SqlExecutor } from '../../db/query.js';
import type { UnitOfWork } from '../../db/uow.js';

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
  selectCommittedFileBySha,
  selectCommittedSystemFile,
  selectFileById,
  softDeleteFileIfUnreferenced,
  type ReconcileUnreferencedFilesResult,
} from './repository.js';
import { isUuid } from './support.js';
import type { FileContentHandle, FileOwnerType, FileRow } from './types.js';

/**
 * 公开媒体能力 URL 允许的文件用途：只含家庭图片类资产。
 *
 * @remarks 导出归档、导入暂存、参考源与模型预览/缩略图不在公开媒体路由中暴露；模型资产走
 * `/api/v1/cdn/model-assets/:sha256` 的独立能力 URL。
 */
const PUBLIC_MEDIA_FILE_KINDS: ReadonlySet<FileKind> = new Set([
  'item_photo',
  'item_photo_display',
  'item_photo_thumb',
  'cabinet_photo',
  'room_cover',
  'avatar',
]);

/**
 * 公开模型资产能力 URL 拒绝的文件用途。
 *
 * @remarks 模型资产按 `sha256` 内容摘要解析；内容寻址存储可能因相同字节被非模型用途先登记而
 * 复用同一文件行，因此这里采用拒绝清单而不是模型 kind 白名单，避免合法模型资产因去重失效。
 * 导出归档、导入暂存与参考源属于业务敏感下载，必须继续经鉴权私有路由。
 */
const PRIVATE_MODEL_ASSET_FILE_KINDS: ReadonlySet<FileKind> = new Set([
  'export_archive',
  'import_csv',
  'reference_source',
]);

/** 文件访问服务构造选项。 */
export interface FileAccessServiceOptions {
  /** 事务边界。 */
  readonly uow: UnitOfWork;
  /** 存储端口。 */
  readonly store: MediaStore;
  /**
   * 公开 CDN 基址（部署配置 `CDN_BASE_URL`）；未配置时 `fileUrl` 保持同源相对路径。
   *
   * @remarks 基址尾部斜杠会被归一化；服务只负责 URL 生成，不改变鉴权与文件可见性。
   */
  readonly cdnBaseUrl?: string;
}

/** 文件访问与引用服务。 */
export class FileAccessService {
  private readonly uow: UnitOfWork;
  private readonly store: MediaStore;
  private readonly cdnBaseUrl: string | undefined;

  /**
   * @param options 事务、存储与可选 CDN 基址。
   */
  public constructor(options: FileAccessServiceOptions) {
    this.uow = options.uow;
    this.store = options.store;
    const cdnBaseUrl = options.cdnBaseUrl?.trim().replace(/\/+$/u, '');
    this.cdnBaseUrl =
      cdnBaseUrl === undefined || cdnBaseUrl === '' ? undefined : cdnBaseUrl;
  }

  /**
   * 生成对外内容访问地址。
   *
   * @param fileId 文件 ID（UUID）。
   * @returns 配置 CDN 基址时为公开能力 URL
   * `https://cdn.example/api/v1/cdn/media/<id>/content`；未配置时为同源私有路径
   * `/api/v1/media/<id>/content`。
   * @remarks 公开能力 URL 不携带 Cookie 要求；导出归档等私有下载必须使用 {@link privateFileUrl}。
   */
  public fileUrl(fileId: string): string {
    return this.cdnBaseUrl === undefined
      ? `${API_BASE_PATH}/media/${fileId}/content`
      : `${this.cdnBaseUrl}${API_BASE_PATH}/cdn/media/${fileId}/content`;
  }

  /**
   * 生成同源私有内容访问地址（始终要求鉴权）。
   *
   * @param fileId 文件 ID（UUID）。
   * @returns `/api/v1/media/<id>/content`。
   */
  public privateFileUrl(fileId: string): string {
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
    return this.contentHandleOf(file);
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
    return this.contentHandleOf(file);
  }

  /**
   * 打开公开媒体能力 URL 的文件内容（无会话；URL 本身即读取权限）。
   *
   * @param fileId 文件 ID（UUID；不可枚举）。
   * @returns 文件行 + 内容流 + 弱 ETag。
   * @throws {MediaError} 文件不存在/未提交/已删除/类型不在公开图片白名单/物理对象缺失时 404。
   * @remarks 使用系统事务读取 `files` 行，不复用家庭作用域；导出归档等敏感 kind 显式拒绝。
   */
  public async openPublicContent(fileId: string): Promise<FileContentHandle> {
    if (!isUuid(fileId)) {
      throw notFound('文件不存在');
    }
    const file = await this.uow.runSystem(
      { requestId: `media.file.open-public:${fileId}`, timeoutMs: 5_000 },
      async (tx) => selectFileById(tx, fileId),
    );
    if (file === null || file.state !== 'committed' || file.deleted_at !== null) {
      throw notFound('文件不存在');
    }
    if (!PUBLIC_MEDIA_FILE_KINDS.has(file.kind)) {
      throw notFound('文件不存在');
    }
    return this.contentHandleOf(file);
  }

  /**
   * 打开公开模型资产能力 URL 的内容（按 64 位 sha256 内容摘要；无会话）。
   *
   * @param sha256Hex 内容 sha256（64 位小写十六进制；URL 中不带 `sha256:` 前缀）。
   * @returns 文件行 + 内容流 + 弱 ETag。
   * @throws {MediaError} 摘要非法/文件不存在/未提交/为导出归档或导入暂存/物理对象缺失时 404。
   * @remarks 系统事务不按家庭过滤：系统模型与家庭模型资产都可由内容摘要解析；能力 URL 的
   * 不可猜测性来自 sha256，而不是家庭会话；导出归档等敏感下载显式拒绝。
   */
  public async openPublicModelAsset(sha256Hex: string): Promise<FileContentHandle> {
    if (!/^[0-9a-f]{64}$/u.test(sha256Hex)) {
      throw notFound('资产不存在');
    }
    const file = await this.uow.runSystem(
      { requestId: `media.model-asset.open-public:${sha256Hex}`, timeoutMs: 5_000 },
      async (tx) => selectCommittedFileBySha(tx, sha256Hex, null),
    );
    if (file === null || PRIVATE_MODEL_ASSET_FILE_KINDS.has(file.kind)) {
      throw notFound('资产不存在');
    }
    return this.contentHandleOf(file);
  }

  /**
   * 校验物理对象存在并构造内容句柄。
   *
   * @param file 已通过可见性/类型校验的文件行。
   * @returns 文件行 + 内容流 + 弱 ETag。
   * @throws {MediaError} 存储对象缺失时 404（数据库行与磁盘不一致按不存在处理）。
   */
  private async contentHandleOf(file: FileRow): Promise<FileContentHandle> {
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
