/**
 * 媒体与上传域后端模块（files / file_refs / upload_sessions + 本地内容寻址存储）。
 *
 * 职责：对外暴露上传服务（begin→content→complete/abort）、文件访问与引用登记、配额/磁盘水位、
 * 缩略图派生服务与 GC 服务；API 路由与 Worker handler 只经本入口装配，不直接写 SQL。
 *
 * 权威文档：`docs/architecture/implementation/data-and-api.md` §4.6、§6.8、§6.10、§7.11；
 * `docs/architecture/backend/media-and-models.md` §4–§5；ADR-148/158。
 */
export {
  createLocalMediaStore,
  storageKeyForSha,
  LocalMediaStore,
  DISK_REJECT_RATIO,
  DISK_WARN_RATIO,
  type MediaStore,
  type MediaStoreHealth,
  type LocalMediaStoreOptions,
  type PromotedObject,
  type UploadTempResult,
} from './media-store.js';
export {
  createSharpImageCodec,
  DISPLAY_QUALITY,
  DISPLAY_WIDTH,
  MAX_IMAGE_EDGE,
  MAX_IMAGE_PIXELS,
  THUMB_QUALITY,
  THUMB_WIDTH,
  UPLOAD_MAX_EDGE,
  UPLOAD_WEBP_QUALITY,
  type DerivedImage,
  type ImageCodec,
  type ImageProbe,
  type NormalizeUploadImageOptions,
  type NormalizedUploadImage,
} from './image-codec.js';
export { assertBytesMatchMime, sniffImageFormat, UPLOAD_IMAGE_MIMES, isUploadImageMime } from './image-sniff.js';
export {
  MediaError,
  isMediaError,
  mediaConflict,
  mediaForbidden,
  notFound,
  payloadTooLarge,
  quotaExceeded,
  storageFull,
  unsupportedFormat,
  uploadStateInvalid,
} from './errors.js';
export {
  createQuotaService,
  MAX_CONCURRENT_UPLOADS,
  QuotaService,
  type QuotaServiceOptions,
  type QuotaSnapshot,
} from './quota-service.js';
export {
  createUploadService,
  UploadService,
  UPLOAD_KINDS,
  UPLOAD_SESSION_TTL_MS,
  type ImportImageInput,
  type ImportedImage,
  type MediaJobPort,
  type CompleteUploadOptions,
  type UploadFileSource,
  type UploadServiceOptions,
} from './upload-service.js';
export {
  sanitizeUploadFileName,
  UPLOAD_FILE_NAME_MAX_LENGTH,
} from './upload-filename.js';
export { createFileAccessService, FileAccessService, type FileAccessServiceOptions } from './file-access-service.js';
export {
  createMediaModelAssetPort,
  type MediaModelAssetPort,
  type ModelAssetSqlExecutor,
  type ModelAssetStat,
} from './model-asset-port.js';

export {
  createMediaArchivePort,
  MediaArchiveService,
  type ArchiveInput,
  type ArchivePutResult,
  type MediaArchivePort,
} from './archive-port.js';
export {
  createMediaDerivativeService,
  MediaDerivativeService,
  type PersistDerivativeInput,
  type StagedDerivative,
} from './derivative-assets.js';
export {
  createMediaService,
  MediaService,
  type MediaServiceOptions,
} from './media-service.js';
export {
  createThumbnailService,
  ThumbnailService,
  type ThumbnailResult,
  type ThumbnailServiceOptions,
  type ThumbnailWritePort,
} from './thumbnail-service.js';
export {
  createMediaGcService,
  MediaGcService,
  MAX_PURGE_PER_RUN,
  ORPHAN_GRACE_MS,
  PURGE_GRACE_MS,
  TEMP_RETENTION_MS,
  type GcReport,
  type MediaGcServiceOptions,
} from './gc-service.js';
export {
  createMediaWebpMigrationService,
  describeMigrationFailure,
  MediaWebpMigrationError,
  MediaWebpMigrationService,
  type MediaWebpMigrationBatchResult,
  type MediaWebpMigrationFailure,
  type MediaWebpMigrationPlan,
  type MediaWebpMigrationServiceOptions,
} from './webp-migration-service.js';
export {
  createMediaJobPort,
  createMediaServices,
  type CreateMediaServicesOptions,
  type MediaServices,
} from './services.js';
export {
  attachFileRef,
  countFileRefs,
  insertMediaAudit,
  listAllStorageKeys,
  listPurgeableFiles,
  mapFileRow,
  selectAccessibleFile,
  selectCommittedFileBySha,
  selectDerivedFiles,
  selectFileById,
  sumFamilyCommittedBytes,
  updateFileMeta,
  type ReconcileUnreferencedFilesResult,
} from './repository.js';
export {
  readDerivativeState,
  toUploadStatusDto,
  type CompleteUploadInput,
  type CompleteUploadResult,
  type CreateUploadInput,
  type DerivativeState,
  type FileContentHandle,
  type FileOwnerType,
  type FileRow,
  type UploadSessionRow,
  type UploadStatusResult,
} from './types.js';
