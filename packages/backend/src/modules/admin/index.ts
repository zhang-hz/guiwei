/**
 * 管理与运维域（admin）模块入口。
 *
 * 职责：对外暴露管理台统计/审计/存储、物品管理（列表/批量/导入）、任务管理（列表/详情/重试/取消）、
 * 导出任务与组合根；API 路由与 Worker handler 只经本入口装配，不直接写跨域 SQL。
 *
 * 权威文档：`docs/architecture/implementation/data-and-api.md` §7.16、§7.2、§7.14；
 * ADR-143/151。
 *
 * 维护归属：管理与运维。
 */
export {
  AdminDomainError,
  adminNotFound,
  adminStateConflict,
  adminValidationFailed,
  invalidAdminCursor,
  isAdminDomainError,
} from './errors.js';
export {
  AdminService,
  createAdminService,
  type AdminAuditQueryInput,
  type AdminServiceOptions,
} from './admin-service.js';
export {
  OpsService,
  createOpsService,
  type OpsActionMeta,
  type OpsServiceOptions,
} from './ops-service.js';
export {
  OPS_ACTION_OPERATIONS,
  OPS_ACTIONS,
  OPS_OPERATION_ACTIONS,
  OPS_REQUEST_ID_PREFIX,
  OPS_REQUEST_TTL_SECONDS,
  OpsHostConflictError,
  OpsHostNotFoundError,
  OpsHostUnavailableError,
  isOpsActionKind,
  isOpsHostConflictError,
  isOpsHostNotFoundError,
  isOpsHostUnavailableError,
  isOpsOperation,
  toInternalRequestId,
  toPublicRequestId,
  type OpsActionKind,
  type OpsHostLookup,
  type OpsHostPort,
  type OpsHostRequest,
  type OpsHostStatusSnapshot,
  type OpsHostSubmitResult,
  type OpsOperation,
} from './ops-host.js';
export {
  createProxyOpsHost,
  DEFAULT_OPS_CONTROL_SOCKET,
  type ProxyOpsHostOptions,
} from './ops-proxy-host.js';
export {
  AdminItemsService,
  createAdminItemsService,
  type AdminImportFilePort,
  type AdminImportOwnerPort,
  type AdminItemsListQuery,
  type AdminItemsServiceOptions,
} from './admin-items-service.js';
export {
  JobsAdminService,
  createJobsAdminService,
  toAdminJobDto,
  type AdminJobsQueryInput,
  type JobsAdminServiceOptions,
} from './jobs-admin-service.js';
export {
  ExportService,
  createExportService,
  MAX_EXPORT_ROWS,
  type CreateAdminItemsExportInput,
  type CreateFamilyExportInput,
  type ExportJobPayload,
  type ExportRunContext,
  type ExportServiceOptions,
} from './export-service.js';
export {
  createAdminExportService,
  createAdminOpsServices,
  createAdminServices,
  type AdminOpsServices,
  type AdminServices,
  type CreateAdminExportServiceOptions,
  type CreateAdminOpsServicesOptions,
  type CreateAdminServicesOptions,
} from './services.js';
export {
  createZip,
  parseCsv,
  sha256HexOf,
  toCsv,
  type ParsedCsv,
  type ZipEntry,
} from './archive.js';
export {
  IMPORT_UPLOAD_MAX_OPEN_PER_FAMILY,
  IMPORT_UPLOAD_TTL_MS,
  ImportUploadService,
  createImportUploadService,
  type ImportUploadMeta,
  type ImportUploadServiceOptions,
} from './import-upload-service.js';
export {
  ADMIN_OWNER_LIFECYCLE_BATCH_LIMIT,
  AdminOwnerLifecycleCleanup,
  createAdminOwnerLifecycleCleanup,
  expireExportArchiveBatchInTransaction,
  expireImportUploadBatchInTransaction,
  EXPORT_ARCHIVE_EXPIRY_GRACE_MS,
  EXPORT_ARCHIVE_EXPIRE_AUDIT_ACTION,
  EXPORT_JOB_RETENTION_DAYS,
  EXPORT_JOB_RETENTION_MS,
  EXPORT_STALE_PROCESSING_MS,
  IMPORT_UPLOAD_EXPIRY_GRACE_MS,
  IMPORT_UPLOAD_EXPIRE_AUDIT_ACTION,
  IMPORT_UPLOAD_OWNER_GRACE_MS,
  type AdminOwnerLifecycleCleanupOptions,
  type ExportArchiveCleanupBatchResult,
  type ImportUploadCleanupBatchResult,
} from './owner-lifecycle.js';
export {
  createAdminInventorySummaryPort,
  toItemSummary,
  type AdminInventoryOverview,
  type AdminInventoryRiskFilter,
  type AdminInventoryRiskPage,
  type AdminInventorySummaryPort,
} from './inventory-risk.js';
export type {
  AdminCursor,
  AdminJobRow,
  AdminJobsFilter,
  AuditRow,
  CatalogMetrics,
  ModelLibraryMetrics,
  ExportJobRow,
  FamilyExportData,
  StorageMetrics,
} from './types.js';
