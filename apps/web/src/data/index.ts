/**
 * 数据层公共出口。
 *
 * 分层约定（frontend §3.2）：页面/feature 从本出口消费 DataSource、查询键、失效矩阵、
 * 上传与 SSE 客户端；不直接使用 `fetch`，也不从本层之外导入内部实现文件。
 */
export { AppError, appErrorFromNetwork, appErrorFromProblem, errorCopyKey, isAppError } from "./http/app-error";
export type { AppErrorInit, FieldIssue } from "./http/app-error";
export { createHttpClient, DEFAULT_READ_RETRIES, DEFAULT_TIMEOUT_MS, HttpClient, isAbortError } from "./http/client";
export type { HttpClientOptions, ReadCallOptions, WriteCallOptions } from "./http/client";
export { createIdempotencyKey, createRequestId, createUlid } from "./http/request-id";
export type {
  FetchLike,
  QueryParams,
  QueryValue,
  ReadOptions,
  ReadResult,
  WriteMethod,
  WriteOptions,
  WriteResult,
} from "./http/types";

export { DataSourceProvider, useDataSource } from "./datasource/context";
export { createHttpDataSource, HttpDataSource } from "./datasource/http/http-datasource";
// 内存测试实现不经公共入口导出：它引用共享 schema 的运行时构造，只允许测试与 DEV 预览按需
// 直接 import（`data/datasource/memory-datasource`），避免生产首屏拉入 zod 与夹具数据。

export { createAppQueryClient, clearQueryCache, STALE_TIMES, staleTimeFor } from "./query/query-client";
export type { AppQueryClientOptions, StaleTimeResource } from "./query/query-client";
export { useReadQuery } from "./query/use-read-query";
export type { DataSourceRead, ReadQueryOptions } from "./query/use-read-query";
export { isBrowserOnline, useOnlineStatus } from "./query/use-online-status";
export { QK, matchesKeyPrefix } from "./query/query-keys";
export type { QueryKey } from "./query/query-keys";
export {
  invalidateCabinetWrite,
  invalidateCatalogWrite,
  invalidateContainerWrite,
  invalidateFamilyWrite,
  invalidateFavoriteWrite,
  invalidateInventoryWrite,
  invalidateItemWrite,
  invalidateJobWrite,
  invalidateLotWrite,
  invalidateModelWrite,
  invalidateNotifyWrite,
  invalidateReleaseWrite,
  invalidatePhotoWrite,
  invalidateRoomWrite,
  invalidateSecurityWrite,
} from "./query/invalidation";
export type { CabinetScope, ItemWriteScope } from "./query/invalidation";
export {
  createLocalStorageSnapshotStore,
  createMemorySnapshotStore,
  readWithSnapshot,
  SNAPSHOT_MAX_AGE_MS,
  SNAPSHOT_MAX_BYTES,
  SNAPSHOT_MAX_ENTRIES,
  SNAPSHOT_STORAGE_KEY,
  SNAPSHOT_STORAGE_VERSION,
  serializeQueryKey,
} from "./query/offline-cache";
export type {
  CachedReadResult,
  LocalStorageSnapshotStoreOptions,
  ReadSnapshot,
  ReadSnapshotStore,
  SnapshotStorage,
} from "./query/offline-cache";
export {
  createBrowserQueryCachePersistence,
  createQueryCachePersistence,
  isPersistableQueryKey,
  QUERY_CACHE_MAX_AGE_MS,
  QUERY_CACHE_MAX_BYTES,
  QUERY_CACHE_MAX_ENTRIES,
  QUERY_CACHE_STORAGE_KEY,
  QUERY_CACHE_VERSION,
  readPersistedQueryEntries,
} from "./query/persist-query-cache";
export type {
  PersistedQueryEntry,
  QueryCachePersistence,
  QueryCachePersistenceOptions,
  QueryCacheStorage,
} from "./query/persist-query-cache";

export { precheckUploadFile } from "./upload/precheck";
export { canTransition, createUploadTask, reduceUploadTask, UPLOAD_TRANSITIONS } from "./upload/upload-machine";
export type { UploadEvent, UploadStatus, UploadTask } from "./upload/upload-machine";
export { UploadClient } from "./upload/upload-client";
export type {
  UploadContentWriter,
  UploadImageNormalizer,
  UploadMediaApi,
  UploadRequestOptions,
  UploadSource,
} from "./upload/upload-client";
export { createXhrContentWriter } from "./upload/xhr-content-writer";
export { sha256Hex } from "./upload/hash";
export {
  normalizeUploadImage,
  type DecodedUploadImage,
  type NormalizeUploadImageOptions,
  type PreparedUploadImage,
  type UploadCanvasLike,
} from "./upload/image-webp";

export { JobEventsClient } from "./sse/job-events-client";
export type { JobEvent, JobEventsClientOptions, JobEventsHandlers, JobPoller } from "./sse/job-events-client";
export { SseParser } from "./sse/event-parser";
export type { SseFrame } from "./sse/event-parser";

export type {
  AdminApi,
  AiApi,
  AuthApi,
  CabinetsApi,
  CatalogApi,
  CellsApi,
  ContainersApi,
  DataSource,
  ExportApi,
  FamilyApi,
  HomeApi,
  InventoryApi,
  ItemsApi,
  JobsApi,
  LotsApi,
  MediaApi,
  ModelLibraryApi,
  NotifyApi,
  RoomsApi,
  SearchApi,
} from "./datasource/types";
