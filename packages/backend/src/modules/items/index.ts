/**
 * 物品域（items）后端模块：物品/位置移动/集合拆分/状态/历史/照片/收藏/回收站。
 *
 * 职责：对外暴露 `ItemService`、分类/标签目录服务（`TaxonomyService`）、位置解析端口与 DTO 工具；库存/批次写入由 inventory 模块负责，
 * 媒体文件存在性由 media 模块负责。API 组合根把位置端口接到 spaces、搜索入队接到 jobs。
 *
 * 权威文档：`docs/architecture/implementation/data-and-api.md` §7.6；
 * `docs/architecture/backend/domain-model.md`、`inventory-and-catalog.md`；backend.md §4.3。
 */
export {
  ItemService,
  ItemDomainError,
  itemNotFound,
  itemVersionConflict,
  photoLimitExceeded,
  splitNotAllowed,
  decodeItemCursor,
  type ItemScope,
  type ItemMeta,
  type ItemServiceOptions,
  type ItemInventoryReadPort,
  type PlacementPort,
  type SearchIndexPort,
} from './service.js';
export {
  createFamilyInventorySettingsReader,
  createItemExpiryReader,
  type FamilyInventorySettingsReader,
  type ItemExpiryReader,
} from './readers.js';
export type { ItemsFilter, PlacementState } from './repository.js';
export {
  TRASH_RETENTION_DAYS,
  trashCutoff,
  trashPurgeAt,
} from './trash-policy.js';
export {
  ItemTrashCleanup,
  TRASH_CLEANUP_BATCH_LIMIT,
  TRASH_PURGE_AUDIT_ACTION,
  type ItemTrashCleanupOptions,
  type TrashCleanupBatchResult,
  type TrashPhotoReleasePort,
} from './trash-cleanup.js';
export {
  TaxonomyService,
  createTaxonomyService,
  listCategoryRows,
  assertCategoryAssignable,
  assertTagsAssignable,
  type TaxonomyServiceOptions,
} from './taxonomy.js';
export { insertItemAudit, type ItemAuditInput } from './item-audit.js';
export {
  getActiveBorrow,
  getFamilyMemberDisplayName,
  listBorrowRecords,
  type ActiveBorrowRow,
  type BorrowListRow,
  type BorrowListStatus,
} from './repository.js';
export {
  createFavoriteItemReader,
  createItemProjectionReader,
  loadFavoritedItemIds,
  loadItemSearchProjections,
  itemDeepLink,
  type FavoriteItemReader,
  type FavoriteItemReaderOptions,
  type ItemLocationReader,
  type ItemLocationSnapshot,
  type ItemProjectionReader,
  type ItemProjectionReaderOptions,
  type ItemSearchProjection,
} from './projection.js';
export { createLabelItemReader } from './label-reader.js';
export {
  resolveItemModel,
  resolveItemModelForRow,
  type ItemModelBinding,
  type ItemModelResolution,
  type ItemModelResolveStatus,
  type ItemModelStatsView,
  type ItemModelDisplayDims,
  type ResolveItemModelOptions,
} from './item-model-resolution.js';
export { bindItemModel, clearItemModelBinding } from './item-model-binding.js';
export {
  createItemModelBindingPort,
  ItemBindingError,
  type ItemModelBindingPort,
} from './model-binding-port.js';
